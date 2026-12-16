import {
  AuditLog,
  Notification,
  Order,
  OrderFulfillment,
  OrderRefund,
  Payment,
  Product,
  SupplierApiLog,
  SupplierOrder,
  TelegramAccount,
  Transaction,
  User,
  type OrderDoc,
  type UserDoc,
} from '../models/index.js';
import {
  isOrderCompletedStatus,
  type DeliveryType,
  type ManualDeliveryMethod,
  type OrderStatus,
  type PaymentMethod,
  type Role,
} from '../utils/domain.js';
import { AppError } from '../utils/errors.js';
import { fromMinor } from '../utils/money.js';
import {
  encryptSensitivePayload,
  generateOrderCode,
  randomId,
} from '../utils/security.js';
import { ggSoma } from '../integrations/gg-soma/client.js';
import { logger } from '../utils/logger.js';
import { recordAudit } from './auditService.js';
import { sendOrderLifecycleEmail } from './notificationService.js';
import {
  RETRYABLE_PAID_ORDER_STATUSES,
  fulfillPaidOrder,
  getAdminOrderDetail,
  lookupExistingUpstreamSupplierOrder,
  toCustomerOrderSummary,
  verifyOriginalOrderPayment,
} from './orderService.js';
import { refundOrderToWallet, runWithWalletTransaction } from './walletService.js';

export interface OrderOpsActor {
  clerkUserId: string;
  role: Role;
  user: UserDoc;
}

export type OrderOpsCapability = 'MANUAL_FULFILL' | 'RETRY_SUPPLIER' | 'REFUND' | 'VIEW';

/**
 * Enforces strict backend authorization for manual fulfillment, supplier retry, and refunds.
 * Checks role + account active status + per-admin permission flags so unauthorized staff or
 * customers are always rejected server-side with 403 Forbidden and audited.
 */
export async function assertOrderOpsPermission(
  actor: OrderOpsActor,
  capability: OrderOpsCapability,
  orderCode?: string,
): Promise<void> {
  if (actor.role === 'SUPER_ADMIN') {
    return;
  }

  if (actor.role !== 'ADMIN' || actor.user.isActive === false) {
    await recordAudit({
      actor: actor.clerkUserId,
      actorRole: actor.role,
      action: 'security.unauthorized_order_operation',
      entityType: 'Order',
      entityId: orderCode ?? 'unknown',
      meta: { capability, reason: actor.user.isActive === false ? 'INACTIVE_ADMIN' : 'NON_ADMIN_ROLE' },
    }).catch(() => undefined);
    throw AppError.forbidden(
      'You are not authorized to perform administrative order fulfillment operations.',
      'ORDER_OPS_FORBIDDEN',
    );
  }

  if (
    (capability === 'MANUAL_FULFILL' || capability === 'RETRY_SUPPLIER') &&
    actor.user.canManualFulfillOrders === false
  ) {
    await recordAudit({
      actor: actor.clerkUserId,
      actorRole: actor.role,
      action: 'security.unauthorized_manual_fulfillment',
      entityType: 'Order',
      entityId: orderCode ?? 'unknown',
      meta: { capability, reason: 'MANUAL_FULFILL_PERMISSION_REVOKED' },
    }).catch(() => undefined);
    throw AppError.forbidden(
      'Your administrator account does not have permission to fulfill orders manually.',
      'MANUAL_FULFILLMENT_FORBIDDEN',
    );
  }

  if (capability === 'REFUND' && actor.user.canRefundOrders === false) {
    await recordAudit({
      actor: actor.clerkUserId,
      actorRole: actor.role,
      action: 'security.unauthorized_order_refund',
      entityType: 'Order',
      entityId: orderCode ?? 'unknown',
      meta: { capability, reason: 'REFUND_PERMISSION_REVOKED' },
    }).catch(() => undefined);
    throw AppError.forbidden(
      'Your administrator account does not have permission to issue customer refunds.',
      'ORDER_REFUND_FORBIDDEN',
    );
  }
}

export interface ManualFulfillPayloadInput {
  code?: string;
  activationLink?: string;
  username?: string;
  email?: string;
  password?: string;
  pin?: string;
  twoFactorCode?: string;
  region?: string;
  extraNotes?: string;
  customText?: string;
}

export interface AdminManualFulfillInput {
  actor: OrderOpsActor;
  orderCode: string;
  deliveryMethod: ManualDeliveryMethod;
  payload: ManualFulfillPayloadInput;
  deliveryInstructions?: string;
  adminInternalNotes?: string;
  confirm?: boolean;
}

function buildValidatedManualDeliveryPayload(
  deliveryMethod: ManualDeliveryMethod,
  raw: ManualFulfillPayloadInput,
  instructions?: string,
): {
  mappedDeliveryType: DeliveryType;
  innerPayload: unknown;
  emailSummary: string;
  normalizedInstructions: string;
} {
  const cleanInstructions =
    instructions?.trim() ||
    'Open your SSOM My Orders vault to access your delivery details.';

  if (deliveryMethod === 'REDEEM_CODE') {
    const code = String(raw.code ?? '').trim();
    if (!code) {
      throw AppError.badRequest(
        'Redemption code / license key is required for REDEEM_CODE delivery.',
        'INVALID_MANUAL_DELIVERY',
      );
    }
    return {
      mappedDeliveryType: 'COUPON',
      innerPayload: code,
      emailSummary: 'Redemption code delivered (stored securely in your encrypted SSOM Order Vault).',
      normalizedInstructions: cleanInstructions,
    };
  }

  if (deliveryMethod === 'ACTIVATION_LINK') {
    const rawUrl = String(raw.activationLink ?? '').trim();
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw AppError.badRequest(
        'A valid http:// or https:// activation link URL is required.',
        'INVALID_MANUAL_DELIVERY',
      );
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw AppError.badRequest(
        'Activation link must use http:// or https:// protocol.',
        'INVALID_MANUAL_DELIVERY',
      );
    }
    return {
      mappedDeliveryType: 'LINK',
      innerPayload: { inviteUrl: parsed.toString() },
      emailSummary: `Activation link ready inside your SSOM Order Vault.`,
      normalizedInstructions: cleanInstructions,
    };
  }

  if (deliveryMethod === 'ACCOUNT_DETAILS') {
    const username = String(raw.username ?? '').trim();
    const email = String(raw.email ?? '').trim();
    const password = String(raw.password ?? '').trim();
    if ((!username && !email) || !password) {
      throw AppError.badRequest(
        'Account username or email AND password are required for ACCOUNT_DETAILS delivery.',
        'INVALID_MANUAL_DELIVERY',
      );
    }
    const accountObject: Record<string, string> = {
      ...(username ? { username } : {}),
      ...(email ? { email } : {}),
      password,
      ...(raw.pin?.trim() ? { pin: raw.pin.trim() } : {}),
      ...(raw.twoFactorCode?.trim() ? { twoFactorCode: raw.twoFactorCode.trim() } : {}),
      ...(raw.region?.trim() ? { region: raw.region.trim() } : {}),
      ...(raw.extraNotes?.trim() ? { notes: raw.extraNotes.trim() } : {}),
    };
    const safeIdentifier = email || username;
    return {
      mappedDeliveryType: 'READY_ACCOUNT',
      innerPayload: accountObject,
      emailSummary: `Account credentials (${safeIdentifier}) are stored encrypted in your SSOM Order Vault.`,
      normalizedInstructions: cleanInstructions,
    };
  }

  // CUSTOM_INSTRUCTIONS
  const customText = String(raw.customText ?? raw.extraNotes ?? '').trim();
  if (!customText) {
    throw AppError.badRequest(
      'Custom delivery details/instructions are required for CUSTOM_INSTRUCTIONS delivery.',
      'INVALID_MANUAL_DELIVERY',
    );
  }
  return {
    mappedDeliveryType: 'COUPON',
    innerPayload: { message: customText },
    emailSummary: 'Custom delivery instructions are ready in your SSOM Order Vault.',
    normalizedInstructions: instructions?.trim() || customText,
  };
}

/**
 * Places a paid, supplier-failed order into MANUAL_REVIEW state with audit trail
 * and optional customer "Manual fulfillment started" notification.
 */
export async function adminMarkOrderManualReview(params: {
  actor: OrderOpsActor;
  orderCode: string;
  reason?: string;
  adminInternalNotes?: string;
  notifyCustomer?: boolean;
}) {
  const cleanCode = params.orderCode.trim();
  await assertOrderOpsPermission(params.actor, 'MANUAL_FULFILL', cleanCode);

  const order = await Order.findOne({ orderCode: cleanCode });
  if (!order) throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');

  if (isOrderCompletedStatus(order.status) || order.delivery) {
    throw AppError.conflict('Order has already been fulfilled.', 'ORDER_ALREADY_FULFILLED');
  }
  if (['REFUNDED', 'REFUND_PENDING', 'CANCELLED'].includes(order.status)) {
    throw AppError.conflict(`Cannot review order in state ${order.status}.`, 'INVALID_ORDER_STATE');
  }

  const paymentEvidence = await verifyOriginalOrderPayment(order);
  if (!paymentEvidence.verified) {
    throw AppError.unprocessable(
      'Cannot mark order for manual review: original customer payment has not been verified.',
      'PAYMENT_NOT_VERIFIED',
    );
  }

  const prevStatus = order.status;
  const note = params.reason?.trim() || 'Escalated to manual fulfillment review by administrator';
  const updated = await Order.findOneAndUpdate(
    {
      orderCode: cleanCode,
      status: { $in: ['PAID', 'FAILED', 'SUPPLIER_FAILED', 'PROCESSING', 'MANUAL_REVIEW'] },
    },
    {
      $set: {
        status: 'MANUAL_REVIEW',
        fulfillmentStatus: 'MANUAL_REVIEW',
        ...(params.adminInternalNotes?.trim()
          ? { adminInternalNotes: params.adminInternalNotes.trim() }
          : {}),
      },
      $push: {
        history: {
          status: 'MANUAL_REVIEW',
          at: new Date(),
          note,
          actor: params.actor.clerkUserId,
        },
      },
    },
    { returnDocument: 'after' },
  );

  if (!updated) {
    throw AppError.conflict('Order state changed concurrently; refresh and try again.', 'ORDER_STATE_CONFLICT');
  }

  await recordAudit({
    actor: params.actor.clerkUserId,
    actorRole: params.actor.role,
    action: 'order.manual_fulfillment_started',
    entityType: 'Order',
    entityId: cleanCode,
    meta: {
      previousStatus: prevStatus,
      newStatus: 'MANUAL_REVIEW',
      reason: note,
    },
  });

  if (params.notifyCustomer !== false) {
    const customer = await User.findOne({ clerkUserId: updated.userClerkId })
      .select('email fullName')
      .lean();
    await sendOrderLifecycleEmail({
      orderCode: updated.orderCode,
      userClerkId: updated.userClerkId,
      customerEmail: updated.customerEmail ?? customer?.email ?? null,
      customerName: customer?.fullName ?? null,
      productName: updated.productName,
      orderStatus: 'MANUAL_REVIEW',
      templateKey: 'MANUAL_FULFILLMENT_STARTED',
    });
  }

  return getAdminOrderDetail(cleanCode);
}

/**
 * Atomic, race-safe Manual Order Fulfillment workflow:
 * 1. Validates admin permissions & verified original customer payment (never charges again).
 * 2. Atomically claims order into MANUAL_FULFILLING via compare-and-swap (prevents double fulfillment).
 * 3. Encrypts delivery credentials/codes with AES-256-GCM.
 * 4. Persists OrderFulfillment + marks Order COMPLETED inside atomic transaction/CAS.
 *    If persistence fails, rolls back from MANUAL_FULFILLING so order is NEVER marked COMPLETED without delivery.
 * 5. Records structured audit logs (without exposing secrets) and dispatches customer completion email
 *    with safe retry queueing if SMTP fails.
 */
export async function adminManualFulfillOrder(input: AdminManualFulfillInput) {
  const cleanCode = input.orderCode.trim();
  await assertOrderOpsPermission(input.actor, 'MANUAL_FULFILL', cleanCode);

  if (input.confirm === false) {
    throw AppError.badRequest(
      'Confirmation is required before completing manual fulfillment.',
      'CONFIRMATION_REQUIRED',
    );
  }

  const validated = buildValidatedManualDeliveryPayload(
    input.deliveryMethod,
    input.payload,
    input.deliveryInstructions,
  );

  const existing = await Order.findOne({ orderCode: cleanCode });
  if (!existing) {
    throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');
  }

  if (isOrderCompletedStatus(existing.status) || Boolean(existing.delivery)) {
    throw AppError.conflict(
      'This order has already been fulfilled and delivered.',
      'ORDER_ALREADY_FULFILLED',
    );
  }

  if (existing.status === 'MANUAL_FULFILLING') {
    throw AppError.conflict(
      'Another administrator is already fulfilling this order.',
      'MANUAL_FULFILLMENT_IN_PROGRESS',
    );
  }

  if (['REFUNDED', 'REFUND_PENDING', 'CANCELLED'].includes(existing.status)) {
    throw AppError.conflict(
      `Cannot manually fulfill an order in ${existing.status} state.`,
      'INVALID_FULFILLMENT_STATE',
    );
  }

  const paymentEvidence = await verifyOriginalOrderPayment(existing);
  if (!paymentEvidence.verified) {
    throw AppError.unprocessable(
      paymentEvidence.alreadyRefunded
        ? 'Cannot manually fulfill order: customer payment was already refunded.'
        : 'Cannot manually fulfill order: customer payment has not been verified.',
      'PAYMENT_NOT_VERIFIED',
    );
  }

  const existingCompletedFulfillment = await OrderFulfillment.findOne({
    orderCode: cleanCode,
    status: 'COMPLETED',
  }).lean();
  if (existingCompletedFulfillment) {
    throw AppError.conflict(
      'A completed fulfillment record already exists for this order.',
      'ORDER_ALREADY_FULFILLED',
    );
  }

  // Step 2: Atomic compare-and-swap claim to MANUAL_FULFILLING
  const claimStartedAt = new Date();
  const claimedBefore = await Order.findOneAndUpdate(
    {
      orderCode: cleanCode,
      status: {
        $in: ['PAID', 'FAILED', 'SUPPLIER_FAILED', 'MANUAL_REVIEW', 'PROCESSING'],
      },
      $or: [{ delivery: null }, { delivery: { $exists: false } }],
    },
    {
      $set: {
        status: 'MANUAL_FULFILLING',
        fulfillmentStatus: 'MANUAL_FULFILLING',
      },
      $push: {
        history: {
          status: 'MANUAL_FULFILLING',
          at: claimStartedAt,
          note: `Administrator ${input.actor.clerkUserId} initiated manual fulfillment (${input.deliveryMethod})`,
          actor: input.actor.clerkUserId,
        },
      },
    },
    { returnDocument: 'before' },
  );

  if (!claimedBefore) {
    throw AppError.conflict(
      'Order is already fulfilled or currently being fulfilled by another administrator.',
      'ORDER_ALREADY_FULFILLED_OR_IN_PROGRESS',
    );
  }

  await recordAudit({
    actor: input.actor.clerkUserId,
    actorRole: input.actor.role,
    action: 'order.manual_fulfillment_started',
    entityType: 'Order',
    entityId: cleanCode,
    meta: {
      previousStatus: claimedBefore.status,
      newStatus: 'MANUAL_FULFILLING',
      deliveryMethod: input.deliveryMethod,
      paymentCode: paymentEvidence.paymentCode,
    },
  });

  const fulfillmentCode = `FUL-${randomId(5).toUpperCase()}`;
  const cleanInternalNotes = input.adminInternalNotes?.trim() || undefined;
  let committedOrder: OrderDoc | null = null;

  try {
    const encryptedDelivery = encryptSensitivePayload({
      deliveryType: validated.mappedDeliveryType,
      manualDeliveryMethod: input.deliveryMethod,
      items: validated.innerPayload,
      instructions: validated.normalizedInstructions,
      fulfilledManually: true,
    });

    const completedAt = new Date();

    committedOrder = await runWithWalletTransaction(async (session) => {
      const [fulfillmentCreated] = await OrderFulfillment.create(
        [
          {
            fulfillmentCode,
            orderCode: cleanCode,
            userClerkId: claimedBefore.userClerkId,
            method: 'ADMIN_MANUAL',
            manualDeliveryMethod: input.deliveryMethod,
            status: 'COMPLETED',
            encryptedDelivery,
            deliveryInstructions: validated.normalizedInstructions,
            adminInternalNotes: cleanInternalNotes,
            performedBy: input.actor.clerkUserId,
            performedByRole: input.actor.role,
            completedAt,
          },
        ],
        session ? { session } : undefined,
      );

      if (!fulfillmentCreated) {
        throw new AppError(
          'Failed to persist fulfillment delivery record.',
          500,
          'FULFILLMENT_PERSIST_FAILED',
        );
      }

      const updatedOrder = await Order.findOneAndUpdate(
        {
          orderCode: cleanCode,
          status: 'MANUAL_FULFILLING',
          $or: [{ delivery: null }, { delivery: { $exists: false } }],
        },
        {
          $set: {
            status: 'COMPLETED',
            fulfillmentStatus: 'COMPLETED',
            fulfillmentMethod: 'ADMIN_MANUAL',
            manualDeliveryMethod: input.deliveryMethod,
            fulfilledBy: input.actor.clerkUserId,
            fulfilledAt: completedAt,
            deliveredAt: completedAt,
            delivery: encryptedDelivery,
            deliveryType: validated.mappedDeliveryType,
            failureReason: '',
            ...(cleanInternalNotes ? { adminInternalNotes: cleanInternalNotes } : {}),
          },
          $push: {
            history: {
              status: 'COMPLETED',
              at: completedAt,
              note: `Manually fulfilled via ${input.deliveryMethod} by ${input.actor.clerkUserId}`,
              actor: input.actor.clerkUserId,
            },
          },
        },
        { returnDocument: 'after', ...(session ? { session } : {}) },
      );

      if (!updatedOrder) {
        throw AppError.conflict(
          'Order could not be finalized because state changed concurrently.',
          'ORDER_ALREADY_FULFILLED_OR_IN_PROGRESS',
        );
      }

      return updatedOrder;
    });
  } catch (err) {
    // Revert lock cleanly from MANUAL_FULFILLING back to prior recoverable status
    await Order.findOneAndUpdate(
      { orderCode: cleanCode, status: 'MANUAL_FULFILLING' },
      {
        $set: {
          status: claimedBefore.status,
          fulfillmentStatus: claimedBefore.fulfillmentStatus || 'MANUAL_REVIEW',
        },
        $push: {
          history: {
            status: claimedBefore.status as OrderStatus,
            at: new Date(),
            note: 'Manual fulfillment rolled back after error before delivery commit',
            actor: input.actor.clerkUserId,
          },
        },
      },
    ).catch(() => undefined);

    if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
      throw AppError.conflict(
        'A completed fulfillment already exists for this order.',
        'ORDER_ALREADY_FULFILLED',
      );
    }
    throw err;
  }

  // Update product sales count safely outside critical lock if product exists
  await Product.updateOne(
    { _id: committedOrder.product },
    { $inc: { salesCount: committedOrder.quantity } },
  ).catch(() => undefined);

  await recordAudit({
    actor: input.actor.clerkUserId,
    actorRole: input.actor.role,
    action: 'order.manual_fulfillment_completed',
    entityType: 'Order',
    entityId: cleanCode,
    meta: {
      fulfillmentCode,
      previousStatus: claimedBefore.status,
      newStatus: 'COMPLETED',
      fulfillmentMethod: 'ADMIN_MANUAL',
      deliveryMethod: input.deliveryMethod,
      paymentCode: paymentEvidence.paymentCode,
      supplierBalanceModified: false,
      customerChargedAgain: false,
    },
  });

  // Step 9: Post-commit notification & email (failure queues retry and NEVER rolls back order)
  const customerUser = await User.findOne({ clerkUserId: committedOrder.userClerkId })
    .select('email fullName')
    .lean();

  const emailResult = await sendOrderLifecycleEmail({
    orderCode: committedOrder.orderCode,
    userClerkId: committedOrder.userClerkId,
    customerEmail: committedOrder.customerEmail ?? customerUser?.email ?? null,
    customerName: customerUser?.fullName ?? null,
    productName: committedOrder.productName,
    orderStatus: 'COMPLETED',
    templateKey: 'ORDER_COMPLETED',
    deliverySummary: validated.emailSummary,
    deliveryInstructions: validated.normalizedInstructions,
  });

  if (emailResult.notification) {
    await OrderFulfillment.updateOne(
      { fulfillmentCode },
      { $set: { emailNotificationId: String(emailResult.notification._id) } },
    ).catch(() => undefined);
  }

  return {
    ...(await getAdminOrderDetail(cleanCode)),
    fulfillmentCode,
    emailStatus: emailResult.emailStatus,
  };
}

/**
 * Updates delivery instructions or internal notes for a manually fulfilled order and logs audit trail.
 */
export async function adminUpdateManualFulfillmentNotes(params: {
  actor: OrderOpsActor;
  orderCode: string;
  deliveryInstructions?: string;
  adminInternalNotes?: string;
}) {
  const cleanCode = params.orderCode.trim();
  await assertOrderOpsPermission(params.actor, 'MANUAL_FULFILL', cleanCode);

  const order = await Order.findOne({ orderCode: cleanCode });
  if (!order) throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');

  const updateFields: Record<string, unknown> = {};
  if (params.adminInternalNotes !== undefined) {
    updateFields.adminInternalNotes = params.adminInternalNotes.trim();
  }
  if (Object.keys(updateFields).length > 0) {
    await Order.updateOne({ orderCode: cleanCode }, { $set: updateFields });
  }

  if (params.deliveryInstructions !== undefined || params.adminInternalNotes !== undefined) {
    await OrderFulfillment.create({
      fulfillmentCode: `FUL-${randomId(5).toUpperCase()}`,
      orderCode: cleanCode,
      userClerkId: order.userClerkId,
      method: 'ADMIN_MANUAL',
      manualDeliveryMethod: order.manualDeliveryMethod ?? null,
      status: 'UPDATED',
      deliveryInstructions: params.deliveryInstructions?.trim(),
      adminInternalNotes: params.adminInternalNotes?.trim(),
      performedBy: params.actor.clerkUserId,
      performedByRole: params.actor.role,
    });

    await recordAudit({
      actor: params.actor.clerkUserId,
      actorRole: params.actor.role,
      action: 'order.delivery_updated',
      entityType: 'Order',
      entityId: cleanCode,
      meta: {
        updatedInstructions: params.deliveryInstructions !== undefined,
        updatedAdminNotes: params.adminInternalNotes !== undefined,
      },
    });
  }

  return getAdminOrderDetail(cleanCode);
}

/**
 * Safe Supplier Retry (Section 5 & Scenario B):
 * - Validates permissions & verified original customer payment (never charges customer again).
 * - Checks SupplierOrder state and queries GGSoma upstream first.
 * - If previous request status is UNKNOWN/uncertain and upstream reconciliation check fails,
 *   blocks blind retry with 409 SUPPLIER_RECONCILIATION_REQUIRED instead of risking a duplicate order.
 */
export async function adminRetrySupplierOrder(params: {
  actor: OrderOpsActor;
  orderCode: string;
  note?: string;
}) {
  const cleanCode = params.orderCode.trim();
  await assertOrderOpsPermission(params.actor, 'RETRY_SUPPLIER', cleanCode);

  const order = await Order.findOne({ orderCode: cleanCode });
  if (!order) throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');

  if (isOrderCompletedStatus(order.status) && order.delivery) {
    throw AppError.conflict('Order is already fulfilled and delivered.', 'ORDER_ALREADY_FULFILLED');
  }
  if (['REFUNDED', 'REFUND_PENDING', 'CANCELLED'].includes(order.status)) {
    throw AppError.unprocessable(
      `Cannot retry supplier fulfillment for order in ${order.status} state.`,
      'INVALID_RETRY_STATE',
    );
  }

  let paymentEvidence = await verifyOriginalOrderPayment(order);
  if (
    !paymentEvidence.verified &&
    !paymentEvidence.alreadyRefunded &&
    paymentEvidence.latestPaymentMethod === 'SIFALO_PAY' &&
    paymentEvidence.paymentCode
  ) {
    const { verifySifaloPayment } = await import('./paymentService.js');
    await verifySifaloPayment({
      isAdmin: true,
      orderCode: order.orderCode,
      paymentCode: paymentEvidence.paymentCode,
      sid: paymentEvidence.latestPaymentSid ?? undefined,
    }).catch(() => null);
    paymentEvidence = await verifyOriginalOrderPayment(order);
  }

  if (!paymentEvidence.verified) {
    throw AppError.unprocessable(
      paymentEvidence.alreadyRefunded
        ? 'Cannot retry supplier order: payment has already been refunded.'
        : 'Cannot retry supplier order: customer payment is not verified.',
      'PAYMENT_NOT_VERIFIED',
    );
  }

  const supplierOrder = await SupplierOrder.findOne({ orderCode: cleanCode });
  await recordAudit({
    actor: params.actor.clerkUserId,
    actorRole: params.actor.role,
    action: 'order.supplier_retry_requested',
    entityType: 'Order',
    entityId: cleanCode,
    meta: {
      previousStatus: order.status,
      supplierStatusBefore: supplierOrder?.status ?? null,
      supplierOrderCodeBefore: supplierOrder?.supplierOrderCode ?? null,
      externalOrderId: order.externalOrderId,
      note: params.note?.trim() || null,
    },
  });

  // Scenario B guard: if prior supplier outcome is UNKNOWN/uncertain, strictly reconcile upstream before retrying
  if (supplierOrder && supplierOrder.status === 'UNKNOWN') {
    let upstream: Awaited<ReturnType<typeof lookupExistingUpstreamSupplierOrder>> = null;
    try {
      upstream = await lookupExistingUpstreamSupplierOrder({
        orderCode: cleanCode,
        stableExternalOrderId: supplierOrder.externalOrderId || order.externalOrderId,
        supplierOrder,
        throwOnError: true,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Upstream supplier reconciliation request failed or timed out';

      supplierOrder.retryHistory.push({
        attemptNumber: (supplierOrder.attempts ?? 0) + 1,
        requestedBy: params.actor.clerkUserId,
        requestedAt: new Date(),
        externalOrderId: supplierOrder.externalOrderId,
        supplierProductId: supplierOrder.productId ?? '',
        outcome: 'UNCERTAIN_BLOCKED',
        responseSummary: 'Upstream reconciliation unreachable while supplier status is UNKNOWN',
        errorMessage: msg,
      });
      await supplierOrder.save();

      await Order.updateOne(
        { orderCode: cleanCode },
        {
          $set: {
            status: 'MANUAL_REVIEW',
            fulfillmentStatus: 'MANUAL_REVIEW',
            failureReason: `Upstream reconciliation blocked uncertain retry: ${msg}`,
          },
          $push: {
            history: {
              status: 'MANUAL_REVIEW',
              at: new Date(),
              note: 'Supplier retry blocked pending upstream reconciliation (UNKNOWN outcome)',
              actor: params.actor.clerkUserId,
            },
          },
        },
      );

      await recordAudit({
        actor: params.actor.clerkUserId,
        actorRole: params.actor.role,
        action: 'order.supplier_retry_failed',
        entityType: 'Order',
        entityId: cleanCode,
        meta: {
          reason: 'UNCERTAIN_RECONCILIATION_REQUIRED',
          error: msg,
        },
      });

      throw AppError.conflict(
        'Previous supplier request result is uncertain and upstream reconciliation could not verify its status. Reconcile before retrying or complete manually.',
        'SUPPLIER_RECONCILIATION_REQUIRED',
      );
    }

    if (!upstream) {
      // Upstream reachable and confirmed NO order exists -> safe to reset UNKNOWN -> FAILED before fulfillPaidOrder
      supplierOrder.status = 'FAILED';
      await supplierOrder.save();
    }
  }

  const resultOrder = await fulfillPaidOrder(cleanCode, {
    allowRetryFromFailed: true,
    actor: params.actor.clerkUserId,
    note: params.note,
  });

  const supAfter = await SupplierOrder.findOne({ orderCode: cleanCode }).lean();
  const succeeded = isOrderCompletedStatus(resultOrder.status) || resultOrder.status === 'PROCESSING';

  await recordAudit({
    actor: params.actor.clerkUserId,
    actorRole: params.actor.role,
    action: succeeded ? 'order.supplier_retry_succeeded' : 'order.supplier_retry_failed',
    entityType: 'Order',
    entityId: cleanCode,
    meta: {
      previousStatus: order.status,
      newStatus: resultOrder.status,
      supplierOrderCode: supAfter?.supplierOrderCode ?? null,
      supplierStatus: supAfter?.status ?? null,
      supplierAttempts: supAfter?.attempts ?? 0,
      failureReason: resultOrder.failureReason ?? null,
    },
  });

  if (isOrderCompletedStatus(resultOrder.status)) {
    const customerUser = await User.findOne({ clerkUserId: resultOrder.userClerkId })
      .select('email fullName')
      .lean();
    await sendOrderLifecycleEmail({
      orderCode: resultOrder.orderCode,
      userClerkId: resultOrder.userClerkId,
      customerEmail: resultOrder.customerEmail ?? customerUser?.email ?? null,
      customerName: customerUser?.fullName ?? null,
      productName: resultOrder.productName,
      orderStatus: resultOrder.status,
      templateKey: 'ORDER_COMPLETED',
      deliverySummary: 'Delivered automatically after supplier retry.',
    }).catch(() => undefined);
  }

  return getAdminOrderDetail(cleanCode);
}

/**
 * Safe Customer Refund Workflow (Section 6 & Scenario C):
 * - Validates REFUND permission & mandatory refund reason.
 * - Verifies original paid amount and prevents refunding > paid amount or duplicating refunds.
 * - Guards against active/delivered upstream GG Soma orders.
 * - Credits customer's internal SSOM Wallet inside atomic transaction / idempotent ledger
 *   without touching GG Soma supplier wallet balance.
 */
export async function adminRefundCustomerOrder(params: {
  actor: OrderOpsActor;
  orderCode: string;
  reason: string;
  amountMinor?: number;
  destination?: 'WALLET' | 'ORIGINAL_METHOD';
}) {
  const cleanCode = params.orderCode.trim();
  await assertOrderOpsPermission(params.actor, 'REFUND', cleanCode);

  const cleanReason = params.reason.trim();
  if (cleanReason.length < 5) {
    throw AppError.badRequest(
      'A clear refund reason (at least 5 characters) is required.',
      'REFUND_REASON_REQUIRED',
    );
  }

  const order = await Order.findOne({ orderCode: cleanCode });
  if (!order) throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');

  if (order.status === 'REFUNDED') {
    throw AppError.conflict('This order has already been refunded.', 'ORDER_ALREADY_REFUNDED');
  }
  if (order.status === 'CANCELLED') {
    throw AppError.unprocessable('Cancelled orders cannot be refunded.', 'INVALID_REFUND_STATE');
  }

  const existingRefund = await OrderRefund.findOne({ orderCode: cleanCode }).lean();
  if (existingRefund?.status === 'REFUNDED') {
    throw AppError.conflict('This order has already been refunded.', 'ORDER_ALREADY_REFUNDED');
  }

  const paymentEvidence = await verifyOriginalOrderPayment(order);
  if (paymentEvidence.alreadyRefunded) {
    throw AppError.conflict('This order payment has already been refunded.', 'ORDER_ALREADY_REFUNDED');
  }
  if (!paymentEvidence.verified) {
    throw AppError.unprocessable(
      'Cannot refund order: original customer payment has not been verified.',
      'PAYMENT_NOT_VERIFIED',
    );
  }

  const verifiedPaidMinor = Math.max(
    Number(paymentEvidence.amount ?? 0),
    Number(order.amount ?? 0),
  );
  const refundMinor =
    params.amountMinor !== undefined ? Math.round(params.amountMinor) : order.amount;

  if (!Number.isFinite(refundMinor) || refundMinor < 1) {
    throw AppError.badRequest('Refund amount must be positive.', 'INVALID_REFUND_AMOUNT');
  }
  if (refundMinor > verifiedPaidMinor) {
    throw AppError.unprocessable(
      `Refund amount ($${fromMinor(refundMinor)}) exceeds verified paid amount ($${fromMinor(verifiedPaidMinor)}).`,
      'REFUND_EXCEEDS_PAID_AMOUNT',
    );
  }

  // Upstream supplier check before refunding
  const existingSup = await SupplierOrder.findOne({ orderCode: cleanCode });
  if (
    existingSup
      ? existingSup.status === 'UNKNOWN' || existingSup.status === 'SUBMITTED'
      : Boolean(order.externalOrderId && ggSoma.configured)
  ) {
    const upstream = await lookupExistingUpstreamSupplierOrder({
      orderCode: cleanCode,
      stableExternalOrderId: existingSup?.externalOrderId || order.externalOrderId,
      supplierOrder: existingSup,
    });
    if (upstream && upstream.orderCode) {
      const upSt = String(upstream.status ?? '').toUpperCase();
      if (upstream.delivery !== undefined && upstream.delivery !== null) {
        throw AppError.conflict(
          `Supplier order ${upstream.orderCode} already delivered upstream; run Retry Supplier to restore delivery instead of refunding.`,
          'SUPPLIER_ALREADY_DELIVERED',
        );
      }
      if (upSt !== 'FAILED' && upSt !== 'CANCELLED' && upSt !== 'REFUNDED') {
        throw AppError.conflict(
          `Supplier order ${upstream.orderCode} is still active (${upSt || 'PENDING'}) upstream; reconcile before refunding.`,
          'SUPPLIER_STATUS_UNCERTAIN',
        );
      }
    }
  }

  const prevStatus = order.status;
  const refundPendingOrder = await Order.findOneAndUpdate(
    {
      orderCode: cleanCode,
      status: { $nin: ['REFUNDED', 'REFUND_PENDING', 'CANCELLED'] },
    },
    {
      $set: {
        status: 'REFUND_PENDING',
        fulfillmentStatus: 'REFUND_PENDING',
        refundStatus: 'REFUND_PENDING',
      },
      $push: {
        history: {
          status: 'REFUND_PENDING',
          at: new Date(),
          note: `Refund initiated: ${cleanReason}`,
          actor: params.actor.clerkUserId,
        },
      },
    },
    { returnDocument: 'after' },
  );

  if (!refundPendingOrder) {
    throw AppError.conflict('Order refund is already in progress or completed.', 'ORDER_ALREADY_REFUNDED');
  }

  await recordAudit({
    actor: params.actor.clerkUserId,
    actorRole: params.actor.role,
    action: 'order.refund_initiated',
    entityType: 'Order',
    entityId: cleanCode,
    meta: {
      previousStatus: prevStatus,
      newStatus: 'REFUND_PENDING',
      refundAmountMinor: refundMinor,
      destination: params.destination ?? 'WALLET',
      reason: cleanReason,
    },
  });

  const refundCode = `RFD-${randomId(5).toUpperCase()}`;
  const destination = params.destination ?? 'WALLET';
  let walletTxCode: string | null = null;

  try {
    if (destination === 'WALLET' || order.paymentMethod === 'WALLET') {
      const walletRes = await refundOrderToWallet({
        orderCode: cleanCode,
        userClerkId: order.userClerkId,
        amountMinor: refundMinor,
        actor: params.actor.clerkUserId,
        reason: cleanReason,
        paymentCode: paymentEvidence.paymentCode ?? order.paymentCode,
      });
      walletTxCode = walletRes.transaction.transactionCode;
    } else {
      await Transaction.create({
        orderCode: cleanCode,
        paymentCode: paymentEvidence.paymentCode ?? order.paymentCode,
        userClerkId: order.userClerkId,
        type: 'REFUND',
        method: order.paymentMethod as PaymentMethod | undefined,
        amount: refundMinor,
        currency: order.currency ?? 'USD',
        dedupeKey: `refund:${cleanCode}`,
        note: `Refund to original payment method (${order.paymentMethod || 'N/A'}): ${cleanReason}`,
      }).catch((e: unknown) => {
        if (typeof e === 'object' && e !== null && (e as { code?: number }).code === 11000) return;
        throw e;
      });
    }

    const completedAt = new Date();

    await runWithWalletTransaction(async (session) => {
      await OrderRefund.create(
        [
          {
            refundCode,
            orderCode: cleanCode,
            userClerkId: order.userClerkId,
            paymentCode: paymentEvidence.paymentCode ?? order.paymentCode ?? undefined,
            originalPaidAmountMinor: verifiedPaidMinor,
            refundAmountMinor: refundMinor,
            currency: order.currency ?? 'USD',
            destination,
            walletTransactionCode: walletTxCode ?? undefined,
            status: 'REFUNDED',
            idempotencyKey: `order_refund:${cleanCode}`,
            reason: cleanReason,
            performedBy: params.actor.clerkUserId,
            performedByRole: params.actor.role,
            supplierBalanceAffected: false,
            completedAt,
          },
        ],
        session ? { session } : undefined,
      );

      await Payment.updateMany(
        {
          $or: [
            { orderCode: cleanCode },
            ...(order.paymentCode ? [{ paymentCode: order.paymentCode }] : []),
          ],
          status: 'COMPLETED',
        },
        { $set: { status: 'REFUNDED' } },
        session ? { session } : undefined,
      );

      await Order.updateOne(
        { orderCode: cleanCode },
        {
          $set: {
            status: 'REFUNDED',
            fulfillmentStatus: 'REFUNDED',
            refundStatus: 'REFUNDED',
            refundedAt: completedAt,
            refundReason: cleanReason,
          },
          $push: {
            history: {
              status: 'REFUNDED',
              at: completedAt,
              note: cleanReason,
              actor: params.actor.clerkUserId,
            },
          },
        },
        session ? { session } : undefined,
      );
    });
  } catch (err) {
    logger.error({ err, orderCode: cleanCode }, 'Refund finalization failed');
    throw err;
  }

  await recordAudit({
    actor: params.actor.clerkUserId,
    actorRole: params.actor.role,
    action: 'order.refund_completed',
    entityType: 'Order',
    entityId: cleanCode,
    meta: {
      refundCode,
      previousStatus: prevStatus,
      newStatus: 'REFUNDED',
      refundAmountMinor: refundMinor,
      destination,
      walletTransactionCode: walletTxCode,
      supplierBalanceAffected: false,
      reason: cleanReason,
    },
  });

  const customerUser = await User.findOne({ clerkUserId: order.userClerkId })
    .select('email fullName')
    .lean();

  await sendOrderLifecycleEmail({
    orderCode: cleanCode,
    userClerkId: order.userClerkId,
    customerEmail: order.customerEmail ?? customerUser?.email ?? null,
    customerName: customerUser?.fullName ?? null,
    productName: order.productName,
    orderStatus: 'REFUNDED',
    templateKey: 'REFUND_PROCESSED',
    refundAmountMinor: refundMinor,
    currency: order.currency ?? 'USD',
    refundReason: cleanReason,
  });

  return {
    ...(await getAdminOrderDetail(cleanCode)),
    refundCode,
    walletTransactionCode: walletTxCode,
  };
}

/**
 * Returns full unified fulfillment, supplier retry, refund, notification & audit history for an order.
 */
export async function getAdminOrderFulfillmentHistory(orderCode: string) {
  const cleanCode = orderCode.trim();
  const detail = await getAdminOrderDetail(cleanCode);

  const timeline: Array<{
    source: 'ORDER' | 'FULFILLMENT' | 'SUPPLIER_RETRY' | 'REFUND' | 'EMAIL' | 'AUDIT';
    title: string;
    detail?: string | null;
    actor?: string | null;
    status?: string | null;
    at: string;
  }> = [];

  for (const h of detail.order.history ?? []) {
    if (h.at) {
      timeline.push({
        source: 'ORDER',
        title: `Order -> ${h.status}`,
        detail: h.note ?? null,
        status: h.status,
        at: new Date(h.at).toISOString(),
      });
    }
  }

  for (const f of detail.fulfillments ?? []) {
    timeline.push({
      source: 'FULFILLMENT',
      title: `Fulfillment (${f.method}${f.manualDeliveryMethod ? ` · ${f.manualDeliveryMethod}` : ''})`,
      detail: f.deliveryInstructions || f.errorMessage || null,
      actor: f.performedBy,
      status: f.status,
      at: new Date(f.completedAt ?? f.createdAt).toISOString(),
    });
  }

  for (const r of detail.supplierOrder?.retryHistory ?? []) {
    timeline.push({
      source: 'SUPPLIER_RETRY',
      title: `Supplier Attempt #${r.attemptNumber} -> ${r.outcome}`,
      detail: r.responseSummary || r.errorMessage || null,
      actor: r.requestedBy,
      status: r.outcome,
      at: new Date(r.requestedAt).toISOString(),
    });
  }

  if (detail.refund) {
    timeline.push({
      source: 'REFUND',
      title: `Refund ${detail.refund.refundCode} (${detail.refund.status})`,
      detail: `${detail.refund.reason} — $${fromMinor(detail.refund.refundAmountMinor)}`,
      actor: detail.refund.performedBy,
      status: detail.refund.status,
      at: new Date(detail.refund.completedAt ?? detail.refund.createdAt).toISOString(),
    });
  }

  for (const n of detail.notifications ?? []) {
    timeline.push({
      source: 'EMAIL',
      title: `${n.title} (Email: ${n.emailStatus ?? 'NOT_APPLICABLE'})`,
      detail: n.emailLastError || n.body || null,
      status: n.emailStatus ?? 'SENT',
      at: new Date(n.emailSentAt ?? n.createdAt).toISOString(),
    });
  }

  for (const a of detail.auditLogs ?? []) {
    timeline.push({
      source: 'AUDIT',
      title: a.action,
      detail: a.meta ? JSON.stringify(a.meta) : null,
      actor: a.actor,
      at: new Date(a.createdAt).toISOString(),
    });
  }

  timeline.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  return {
    orderCode: cleanCode,
    order: detail.order,
    paymentVerification: detail.paymentVerification,
    payments: detail.payments,
    supplierOrder: detail.supplierOrder,
    fulfillments: detail.fulfillments,
    refund: detail.refund,
    notifications: detail.notifications,
    transactions: detail.transactions,
    auditLogs: detail.auditLogs,
    supplierApiLogs: detail.supplierApiLogs,
    timeline,
  };
}
