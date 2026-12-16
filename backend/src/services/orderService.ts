import { Types } from 'mongoose';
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
  asSupplierRef,
  getSettings,
  type OrderDoc,
  type OrderStatus,
  type DeliveryType,
  type SupplierOrderDoc,
} from '../models/index.js';
import {
  canTransitionOrder,
  isOrderCompletedStatus,
  pageParams,
  type FulfillmentMethod,
  type FulfillmentStatus,
  type ManualDeliveryMethod,
  type Paged,
  type PaymentMethod,
  type RefundStatus,
} from '../utils/domain.js';
import { AppError } from '../utils/errors.js';
import { fromMinor } from '../utils/money.js';
import {
  decryptSensitivePayload,
  encryptSensitivePayload,
  generateOrderCode,
  generatePaymentCode,
  randomId,
} from '../utils/security.js';
import { ggSoma, type GgSomaOrder, parsePositiveIntegerSupplierId } from '../integrations/gg-soma/client.js';
import { logger } from '../utils/logger.js';
import {
  checkLiveSupplierBalanceMinor,
  ensureGgSomaSupplierRecord,
  extractSupplierStockInfo,
  extractSupplierUnitPriceMinor,
} from './ggSomaService.js';
import { invalidatePublicCatalogCache } from './catalogService.js';
import { dispatchNotification } from './notificationService.js';
import { recordAudit } from './auditService.js';
import {
  debitWalletAtomic,
  ensureCustomerWallet,
  refundOrderToWallet,
} from './walletService.js';

export interface CustomerOrderSummaryDTO {
  orderCode: string;
  productId: string;
  productSlug?: string | null;
  productName: string;
  productImage?: string | null;
  quantity: number;
  unitPrice: number;
  amount: number;
  currency: string;
  paymentMethod?: string | null;
  paymentCode?: string | null;
  paymentStatus?: string | null;
  paymentVerified?: boolean;
  status: OrderStatus;
  fulfillmentStatus: FulfillmentStatus;
  fulfillmentMethod?: FulfillmentMethod | null;
  manualDeliveryMethod?: ManualDeliveryMethod | null;
  refundStatus: RefundStatus;
  emailNotificationStatus?: string;
  deliveryType?: DeliveryType | null;
  hasDelivery: boolean;
  deliveredAt?: Date | null;
  fulfilledAt?: Date | null;
  customerStatusMessage?: string | null;
  failureReason?: string | null;
  history: Array<{
    status: string;
    at?: Date;
    note?: string | null;
  }>;
  createdAt?: Date;
  updatedAt?: Date;
}

function deriveFulfillmentStatus(
  o: OrderDoc,
  paymentVerified?: boolean,
): FulfillmentStatus {
  if (o.fulfillmentStatus) return o.fulfillmentStatus as FulfillmentStatus;
  switch (o.status) {
    case 'DELIVERED':
    case 'COMPLETED':
      return 'COMPLETED';
    case 'REFUNDED':
      return 'REFUNDED';
    case 'REFUND_PENDING':
      return 'REFUND_PENDING';
    case 'CANCELLED':
      return 'CANCELLED';
    case 'PROCESSING':
      return 'PROCESSING';
    case 'SUPPLIER_FAILED':
      return 'SUPPLIER_FAILED';
    case 'MANUAL_REVIEW':
      return 'MANUAL_REVIEW';
    case 'MANUAL_FULFILLING':
      return 'MANUAL_FULFILLING';
    case 'FAILED':
      return paymentVerified ? 'SUPPLIER_FAILED' : 'PENDING';
    default:
      return 'PENDING';
  }
}

function deriveCustomerStatusMessage(
  o: OrderDoc,
  fulfillmentStatus: FulfillmentStatus,
  paymentVerified?: boolean,
): string | null {
  if (
    fulfillmentStatus === 'SUPPLIER_FAILED' ||
    o.status === 'SUPPLIER_FAILED' ||
    (o.status === 'FAILED' && paymentVerified)
  ) {
    return 'Your payment was received successfully, but automatic delivery could not be completed. Our team is reviewing your order.';
  }
  if (
    o.status === 'MANUAL_REVIEW' ||
    o.status === 'MANUAL_FULFILLING' ||
    fulfillmentStatus === 'MANUAL_REVIEW' ||
    fulfillmentStatus === 'MANUAL_FULFILLING'
  ) {
    return 'Your order is being processed manually. You will receive your product once delivery is completed.';
  }
  if (o.status === 'REFUNDED' || o.refundStatus === 'REFUNDED') {
    return 'Your order has been refunded.';
  }
  if (o.status === 'REFUND_PENDING' || o.refundStatus === 'REFUND_PENDING') {
    return 'Your refund is currently being processed.';
  }
  return null;
}

/** Safe customer serializer — NEVER embeds decrypted delivery credentials, raw supplier errors, or admin notes. */
export function toCustomerOrderSummary(
  o: OrderDoc,
  extra?: { paymentStatus?: string | null; paymentVerified?: boolean; forAdmin?: boolean },
): CustomerOrderSummaryDTO {
  const fStatus = deriveFulfillmentStatus(o, extra?.paymentVerified);
  const rStatus: RefundStatus =
    (o.refundStatus as RefundStatus | undefined) ??
    (o.status === 'REFUNDED'
      ? 'REFUNDED'
      : o.status === 'REFUND_PENDING'
        ? 'REFUND_PENDING'
        : 'NONE');
  const customerMsg = deriveCustomerStatusMessage(o, fStatus, extra?.paymentVerified);
  const safeCustomerFailureReason = extra?.forAdmin
    ? (o.failureReason ?? null)
    : customerMsg ?? (o.status === 'FAILED' ? 'Payment was not completed for this order.' : null);

  return {
    orderCode: o.orderCode,
    productId: o.product,
    productSlug: o.productSlug ?? null,
    productName: o.productName,
    productImage: o.productImage ?? null,
    quantity: o.quantity,
    unitPrice: o.unitPrice,
    amount: o.amount,
    currency: o.currency ?? 'USD',
    paymentMethod: o.paymentMethod ?? null,
    paymentCode: o.paymentCode ?? null,
    ...(extra?.paymentStatus !== undefined ? { paymentStatus: extra.paymentStatus } : {}),
    ...(extra?.paymentVerified !== undefined ? { paymentVerified: extra.paymentVerified } : {}),
    status: o.status as OrderStatus,
    fulfillmentStatus: fStatus,
    fulfillmentMethod: (o.fulfillmentMethod as FulfillmentMethod | null | undefined) ?? null,
    manualDeliveryMethod: (o.manualDeliveryMethod as ManualDeliveryMethod | null | undefined) ?? null,
    refundStatus: rStatus,
    emailNotificationStatus: o.emailNotificationStatus ?? 'NONE',
    deliveryType: (o.deliveryType as DeliveryType | undefined) ?? null,
    hasDelivery:
      isOrderCompletedStatus(o.status) && o.delivery !== undefined && o.delivery !== null,
    deliveredAt: o.deliveredAt ?? null,
    fulfilledAt: o.fulfilledAt ?? o.deliveredAt ?? null,
    customerStatusMessage: customerMsg,
    failureReason: safeCustomerFailureReason,
    history: (o.history ?? []).map((h) => ({
      status: String(h.status),
      at: h.at ?? undefined,
      note: extra?.forAdmin
        ? (h.note ?? null)
        : h.status === 'FAILED' || h.status === 'SUPPLIER_FAILED'
          ? 'Automatic fulfillment requires review'
          : (h.note ?? null),
    })),
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  };
}

export interface CreateOrderInput {
  userClerkId: string;
  customerEmail?: string;
  telegramUserId?: string;
  telegramUsername?: string;
  channel?: 'website' | 'telegram';
  productIdOrSlug: string;
  quantity?: number;
  paymentMethod: PaymentMethod;
  notes?: string;
  idempotencyKey?: string;
}

function resolveStoredSupplierProductId(
  product: { _id: unknown; externalProductId?: string | null },
  ref: ReturnType<typeof asSupplierRef>,
): number | null {
  const ownId = String(product._id ?? '').trim();
  const extRaw = String(product.externalProductId ?? '').trim();
  if (extRaw && extRaw !== ownId) {
    const parsed = parsePositiveIntegerSupplierId(extRaw);
    if (parsed !== null) return parsed;
  }
  const refRaw = String(ref.productId ?? '').trim();
  if (refRaw && refRaw !== ownId) {
    return parsePositiveIntegerSupplierId(refRaw);
  }
  return null;
}

export async function createCustomerOrder(input: CreateOrderInput): Promise<OrderDoc> {
  const settings = await getSettings();
  if (settings.maintenanceMode) {
    throw AppError.serviceUnavailable(
      settings.maintenanceMessage || 'Platform is temporarily in maintenance mode',
      'MAINTENANCE_MODE',
    );
  }

  const enabledMethods = settings.enabledPaymentMethods ?? ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY'];
  if (input.paymentMethod !== 'WALLET' && !enabledMethods.includes(input.paymentMethod)) {
    throw AppError.badRequest(
      `Payment method ${input.paymentMethod} is currently disabled`,
      'PAYMENT_METHOD_DISABLED',
    );
  }

  // 1. Explicit Idempotency-Key deduplication
  const cleanIdempotencyKey = input.idempotencyKey?.trim().slice(0, 120) || undefined;
  if (cleanIdempotencyKey) {
    const existingByKey = await Order.findOne({ idempotencyKey: cleanIdempotencyKey });
    if (existingByKey) {
      if (existingByKey.userClerkId !== input.userClerkId) {
        throw AppError.conflict('Idempotency key already bound to another order', 'DUPLICATE_ORDER');
      }
      return existingByKey;
    }
  }

  const cleanRef = input.productIdOrSlug.trim();
  const productQuery = Types.ObjectId.isValid(cleanRef)
    ? {
        isPublished: true,
        isActive: { $ne: false },
        $or: [{ _id: cleanRef }, { slug: cleanRef.toLowerCase() }],
      }
    : {
        isPublished: true,
        isActive: { $ne: false },
        slug: cleanRef.toLowerCase(),
      };

  const product = await Product.findOne(productQuery);
  if (!product) {
    throw AppError.notFound('Selected product is not available', 'PRODUCT_NOT_FOUND');
  }

  if (
    product.isAvailable === false ||
    product.stockStatus === 'OUT_OF_STOCK' ||
    product.availability === 'OUT_OF_STOCK'
  ) {
    throw AppError.unprocessable('This product is currently out of stock', 'OUT_OF_STOCK');
  }

  const quantity = input.quantity ?? 1;
  if (
    !Number.isInteger(quantity) ||
    quantity < (product.minQuantity ?? 1) ||
    quantity > (product.maxQuantity ?? 5)
  ) {
    throw AppError.badRequest(
      `Quantity must be between ${product.minQuantity ?? 1} and ${product.maxQuantity ?? 5}`,
      'INVALID_QUANTITY',
    );
  }

  // 2. Rapid double-click duplicate order guard (unpaid order with no payment initiated in last 10s)
  const tenSecondsAgo = new Date(Date.now() - 10_000);
  const recentUnpaidDup = await Order.findOne({
    userClerkId: input.userClerkId,
    product: String(product._id),
    quantity,
    paymentMethod: input.paymentMethod,
    status: 'PAYMENT_PENDING',
    paymentCode: { $in: [null, ''] },
    createdAt: { $gte: tenSecondsAgo },
  });
  if (recentUnpaidDup) {
    throw AppError.conflict(
      'An identical pending order was just created. Complete or cancel it before retrying.',
      'DUPLICATE_ORDER',
    );
  }

  if (product.source === 'MANUAL') {
    const stockCount = Array.isArray(product.manualStock) ? product.manualStock.length : 0;
    if (stockCount < quantity) {
      throw AppError.unprocessable(
        'Insufficient immediate digital stock for requested quantity',
        'OUT_OF_STOCK',
      );
    }
  }

  const unitPrice = (() => {
    if (
      product.bulkDiscountEnabled &&
      Array.isArray(product.bulkPricingTiers) &&
      product.bulkPricingTiers.length > 0
    ) {
      const sorted = [...product.bulkPricingTiers]
        .filter((t) => quantity >= Number(t.minQuantity))
        .sort((a, b) => Number(b.minQuantity) - Number(a.minQuantity));
      if (sorted[0] && typeof sorted[0].unitPrice === 'number' && sorted[0].unitPrice > 0) {
        return sorted[0].unitPrice;
      }
    }
    return product.price;
  })();

  // 3. Pre-order live supplier Purchase Protection (stock, price, and supplier wallet balance)
  if (product.source === 'SUPPLIER') {
    const supplierDoc = await ensureGgSomaSupplierRecord();
    if (supplierDoc.isEnabled === false) {
      throw AppError.serviceUnavailable(
        'Product fulfillment supplier is temporarily disabled.',
        'SUPPLIER_DISABLED',
      );
    }

    const ref = asSupplierRef(product);
    const storedSupplierId = resolveStoredSupplierProductId(product, ref);
    const lookupRef =
      (storedSupplierId !== null ? String(storedSupplierId) : '') ||
      product.externalProductSlug?.trim() ||
      ref.productSlug?.trim() ||
      product.externalProductCode?.trim() ||
      ref.productCode?.trim() ||
      '';

    if (ggSoma.configured && !lookupRef) {
      throw AppError.unprocessable(
        'Product is missing a valid GG Soma supplier product mapping.',
        'INVALID_SUPPLIER_PRODUCT_ID',
      );
    }

    if (ggSoma.configured && lookupRef) {
      // A. Recheck live supplier stock & supplier price
      const remoteProd = await ggSoma.getProduct(lookupRef);
      const remoteSupplierId = parsePositiveIntegerSupplierId(remoteProd.id);
      if (remoteSupplierId === null && storedSupplierId === null) {
        throw AppError.unprocessable(
          'Supplier product ID is missing or invalid (must be a positive integer).',
          'INVALID_SUPPLIER_PRODUCT_ID',
        );
      }
      if (
        remoteSupplierId !== null &&
        String(remoteSupplierId) !== String(product._id) &&
        product.externalProductId !== String(remoteSupplierId)
      ) {
        product.externalProductId = String(remoteSupplierId);
        product.supplierRef = {
          ...ref,
          productId: String(remoteSupplierId),
        };
        await product.save();
      }
      const liveStock = extractSupplierStockInfo(remoteProd);
      if (!liveStock.inStock || (remoteProd.stock && liveStock.count < quantity)) {
        product.isAvailable = false;
        product.stockStatus = 'OUT_OF_STOCK';
        product.availability = 'OUT_OF_STOCK';
        product.stockCount = liveStock.count;
        product.lastSyncedAt = new Date();
        await product.save();
        invalidatePublicCatalogCache();
        throw AppError.unprocessable(
          'This product just sold out at the supplier and has been temporarily hidden.',
          'OUT_OF_STOCK',
        );
      }

      const liveSupplierUnitPrice = extractSupplierUnitPriceMinor(remoteProd);
      if (liveSupplierUnitPrice > 0 && liveSupplierUnitPrice !== (product.supplierPrice || product.supplierCost)) {
        product.supplierPrice = liveSupplierUnitPrice;
        product.supplierCost = liveSupplierUnitPrice;
        await product.save();
      }
      if (liveSupplierUnitPrice > 0 && liveSupplierUnitPrice > unitPrice) {
        await dispatchNotification({
          userClerkId: 'ADMIN',
          type: 'ADMIN_SECURITY_ALERT',
          title: 'Supplier Price Exceeded Selling Price',
          body: `Blocked order for "${product.name}": supplier cost (${liveSupplierUnitPrice}) exceeds selling price (${unitPrice}). Update markup or pricing.`,
        });
        throw AppError.unprocessable(
          'Supplier pricing was just updated for this item. Please refresh before ordering.',
          'SUPPLIER_PRICE_CHANGED',
        );
      }

      // B. Verify available supplier wallet balance BEFORE creating order
      const requiredSupplierCost =
        (liveSupplierUnitPrice > 0
          ? liveSupplierUnitPrice
          : (product.supplierPrice || product.supplierCost || 0)) * quantity;
      if (requiredSupplierCost > 0) {
        const { balanceMinor } = await checkLiveSupplierBalanceMinor();
        if (balanceMinor < requiredSupplierCost) {
          await dispatchNotification({
            userClerkId: 'ADMIN',
            type: 'ADMIN_SECURITY_ALERT',
            title: 'Insufficient Supplier Wallet Balance (Pre-Order Block)',
            body: `Blocked new order for "${product.name}" (x${quantity}): requires ${requiredSupplierCost} minor USD units, but GG Soma balance is ${balanceMinor}. Top up supplier wallet.`,
          });
          throw AppError.unprocessable(
            'This product is temporarily unavailable while supplier wallet balance is replenished. Please try again shortly.',
            'INSUFFICIENT_BALANCE',
          );
        }
      }
    }
  }

  const totalAmount = unitPrice * quantity;
  if (input.paymentMethod === 'WALLET') {
    const wallet = await ensureCustomerWallet(input.userClerkId);
    if (wallet.isFrozen) {
      throw AppError.forbidden(
        wallet.frozenReason
          ? `Wallet is temporarily frozen: ${wallet.frozenReason}`
          : 'Your wallet is temporarily frozen. Please contact support.',
        'WALLET_FROZEN',
      );
    }
    if (wallet.availableBalanceMinor < totalAmount) {
      throw AppError.unprocessable(
        'Insufficient balance. Please top up your wallet to continue.',
        'INSUFFICIENT_WALLET_BALANCE',
        {
          requiredMinor: totalAmount,
          availableBalanceMinor: wallet.availableBalanceMinor,
        },
      );
    }
  }

  const orderCode = generateOrderCode();
  const externalOrderId = `ssoma_${orderCode}_${randomId(8)}`;

  let order: OrderDoc;
  try {
    order = await Order.create({
      orderCode,
      externalOrderId,
      ...(cleanIdempotencyKey ? { idempotencyKey: cleanIdempotencyKey } : {}),
      userClerkId: input.userClerkId,
      customerEmail: input.customerEmail,
      ...(input.telegramUserId ? { telegramUserId: input.telegramUserId.trim() } : {}),
      ...(input.telegramUsername
        ? { telegramUsername: input.telegramUsername.trim().replace(/^@+/, '') }
        : {}),
      channel: input.channel ?? 'website',
      product: String(product._id),
      productSlug: product.slug,
      productName: product.name,
      productImage: product.image ?? '',
      quantity,
      unitPrice,
      amount: totalAmount,
      currency: product.currency ?? 'USD',
      paymentMethod: input.paymentMethod,
      deliveryType: product.deliveryType,
      status: 'PAYMENT_PENDING',
      notes: input.notes?.slice(0, 500),
      history: [
        {
          status: 'PAYMENT_PENDING',
          at: new Date(),
          note: 'Order created after stock, price, and supplier wallet verification',
          actor: `customer:${input.userClerkId}`,
        },
      ],
    });
  } catch (err: unknown) {
    // Handle concurrent timeout-retry race on idempotencyKey without creating duplicates
    if (
      cleanIdempotencyKey &&
      typeof err === 'object' &&
      err !== null &&
      (err as { code?: number }).code === 11000
    ) {
      const existing = await Order.findOne({ idempotencyKey: cleanIdempotencyKey });
      if (existing) {
        if (existing.userClerkId !== input.userClerkId) {
          throw AppError.conflict('Idempotency key already bound to another order', 'DUPLICATE_ORDER');
        }
        return existing;
      }
    }
    throw err;
  }

  if (input.paymentMethod === 'WALLET') {
    return completeWalletPaymentAndFulfill(order, `customer:${input.userClerkId}`);
  }

  return order;
}

async function completeWalletPaymentAndFulfill(
  order: OrderDoc,
  actor: string,
): Promise<OrderDoc> {
  let debitRes: Awaited<ReturnType<typeof debitWalletAtomic>>;
  try {
    debitRes = await debitWalletAtomic({
      userClerkId: order.userClerkId,
      amountMinor: order.amount,
      type: 'PURCHASE',
      dedupeKey: `wallet_debit:${order.orderCode}`,
      actor,
      reference: order.orderCode,
      orderCode: order.orderCode,
      note: `Wallet payment for ${order.productName} (x${order.quantity})`,
    });
  } catch (err) {
    // Cancel the uncharged pending order cleanly so no unpaid order lingers
    await Order.updateOne(
      { orderCode: order.orderCode, status: 'PAYMENT_PENDING' },
      {
        $set: {
          status: 'CANCELLED',
          failureReason: err instanceof Error ? err.message : 'Wallet payment declined',
        },
        $push: {
          history: {
            status: 'CANCELLED',
            at: new Date(),
            note: err instanceof Error ? err.message : 'Wallet debit failed',
            actor,
          },
        },
      },
    );
    throw err;
  }

  let walletPayment = await Payment.findOne({ idempotencyKey: `pay_wallet:${order.orderCode}` });
  if (!walletPayment) {
    const paymentCode = generatePaymentCode('WAL');
    const now = new Date();
    try {
      walletPayment = await Payment.create({
        paymentCode,
        purpose: 'ORDER',
        orderCode: order.orderCode,
        userClerkId: order.userClerkId,
        method: 'WALLET',
        status: 'COMPLETED',
        idempotencyKey: `pay_wallet:${order.orderCode}`,
        amount: order.amount,
        currency: order.currency ?? 'USD',
        reference: debitRes.transaction.transactionCode,
        verificationSource: 'PROVIDER_API',
        verifiedBy: 'wallet_ledger',
        verifiedAt: now,
        paidAt: now,
      });
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
        walletPayment = await Payment.findOne({ idempotencyKey: `pay_wallet:${order.orderCode}` });
      } else {
        throw err;
      }
    }
  }

  if (walletPayment) {
    await Transaction.create({
      orderCode: order.orderCode,
      paymentCode: walletPayment.paymentCode,
      userClerkId: order.userClerkId,
      type: 'PAYMENT_CAPTURED',
      method: 'WALLET',
      reference: debitRes.transaction.transactionCode,
      amount: order.amount,
      currency: order.currency ?? 'USD',
      dedupeKey: `capture:${order.orderCode}`,
      note: `Settled from customer wallet (${debitRes.transaction.transactionCode})`,
    }).catch((e: unknown) => {
      if (typeof e === 'object' && e !== null && (e as { code?: number }).code === 11000) return;
      throw e;
    });

    await Order.updateOne(
      { orderCode: order.orderCode },
      { $set: { paymentCode: walletPayment.paymentCode } },
    );
  }

  await transitionOrderStatus({
    orderCode: order.orderCode,
    to: 'PAID',
    actor: 'wallet_ledger',
    note: `Paid from customer wallet (${debitRes.transaction.transactionCode})`,
  });

  await recordAudit({
    actor,
    action: 'wallet.order_paid',
    entityType: 'Order',
    entityId: order.orderCode,
    meta: {
      amountMinor: order.amount,
      walletTransactionCode: debitRes.transaction.transactionCode,
      balanceAfterMinor: debitRes.wallet.availableBalanceMinor,
    },
  });

  const fulfilled = await fulfillPaidOrder(order.orderCode, { actor: 'system:wallet_checkout' });

  // Safe automatic refund when wallet checkout fails definitively BEFORE supplier creates any remote order
  if (fulfilled.status === 'FAILED') {
    const so = await SupplierOrder.findOne({ orderCode: fulfilled.orderCode }).lean();
    const isUncertain = so?.status === 'UNKNOWN' || Boolean(so?.supplierOrderCode);
    if (!isUncertain) {
      const reason = `Automatic wallet refund after fulfillment failed: ${
        fulfilled.failureReason || 'Supplier fulfillment rejected'
      }`;
      await refundOrderToWallet({
        orderCode: fulfilled.orderCode,
        userClerkId: fulfilled.userClerkId,
        amountMinor: fulfilled.amount,
        actor: 'system:auto_wallet_refund',
        reason,
        paymentCode: walletPayment?.paymentCode ?? fulfilled.paymentCode,
      });
      if (walletPayment) {
        walletPayment.status = 'REFUNDED';
        await walletPayment.save();
      }
      return transitionOrderStatus({
        orderCode: fulfilled.orderCode,
        to: 'REFUNDED',
        actor: 'system:auto_wallet_refund',
        note: reason,
      });
    }
  }

  return fulfilled;
}

/**
 * Validated, atomic compare-and-swap order state transition.
 */
export async function transitionOrderStatus(params: {
  orderCode: string;
  to: OrderStatus;
  actor: string;
  note?: string;
  extraSet?: Record<string, unknown>;
}): Promise<OrderDoc> {
  const current = await Order.findOne({ orderCode: params.orderCode });
  if (!current) {
    throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');
  }

  const from = current.status as OrderStatus;
  if (from === params.to) {
    return current;
  }

  if (!canTransitionOrder(from, params.to)) {
    throw AppError.unprocessable(
      `Invalid order state transition from ${from} to ${params.to}`,
      'INVALID_ORDER_TRANSITION',
    );
  }

  const updated = await Order.findOneAndUpdate(
    { orderCode: params.orderCode, status: from },
    {
      $set: {
        status: params.to,
        ...(params.extraSet ?? {}),
      },
      $push: {
        history: {
          status: params.to,
          at: new Date(),
          note: params.note ?? `Transitioned ${from} -> ${params.to}`,
          actor: params.actor,
        },
      },
    },
    { returnDocument: 'after' },
  );

  if (!updated) {
    // Concurrent state transition occurred; reload latest state
    const reloaded = await Order.findOne({ orderCode: params.orderCode });
    if (!reloaded) throw AppError.notFound('Order not found');
    if (reloaded.status === params.to) return reloaded;
    throw AppError.conflict('Concurrent order state modification detected', 'ORDER_STATE_CONFLICT');
  }

  return updated;
}

const PROCESSING_STALE_RETRY_MS = 30_000;
export const RETRYABLE_PAID_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'PAID',
  'FAILED',
  'SUPPLIER_FAILED',
  'MANUAL_REVIEW',
  'PROCESSING',
  'PAYMENT_PENDING',
  'PAYMENT_REVIEW',
]);

export interface VerifiedPaymentEvidence {
  verified: boolean;
  alreadyRefunded: boolean;
  paymentCode: string | null;
  paymentMethod: string | null;
  verificationSource: string | null;
  verifiedAt: Date | null;
  reference: string | null;
  amount: number | null;
  latestPaymentStatus: string | null;
  latestPaymentMethod: string | null;
  latestPaymentSid: string | null;
}

export async function verifyOriginalOrderPayment(
  order: Pick<OrderDoc, 'orderCode' | 'paymentCode' | 'amount' | 'status'>,
): Promise<VerifiedPaymentEvidence> {
  const [payments, capturedTx, refundTx] = await Promise.all([
    Payment.find({
      $or: [
        { orderCode: order.orderCode },
        ...(order.paymentCode ? [{ paymentCode: order.paymentCode }] : []),
      ],
    })
      .sort({ createdAt: -1 })
      .lean(),
    Transaction.findOne({ orderCode: order.orderCode, type: 'PAYMENT_CAPTURED' }).lean(),
    Transaction.findOne({ orderCode: order.orderCode, type: 'REFUND' }).lean(),
  ]);

  const completedPayment =
    payments.find((p) => p.status === 'COMPLETED' && (p.amount ?? 0) >= order.amount) ?? null;
  const latestPayment = payments[0] ?? null;
  const alreadyRefunded = Boolean(refundTx || order.status === 'REFUNDED');
  const verifiedByTx = Boolean(capturedTx && (capturedTx.amount ?? 0) >= order.amount);
  const verified = !alreadyRefunded && Boolean(completedPayment || verifiedByTx);

  return {
    verified,
    alreadyRefunded,
    paymentCode: completedPayment?.paymentCode ?? latestPayment?.paymentCode ?? order.paymentCode ?? null,
    paymentMethod:
      completedPayment?.method ?? capturedTx?.method ?? latestPayment?.method ?? null,
    verificationSource: completedPayment?.verificationSource ?? null,
    verifiedAt: completedPayment?.verifiedAt ?? completedPayment?.paidAt ?? capturedTx?.createdAt ?? null,
    reference: completedPayment?.reference ?? capturedTx?.reference ?? null,
    amount: completedPayment?.amount ?? capturedTx?.amount ?? latestPayment?.amount ?? null,
    latestPaymentStatus: latestPayment?.status ?? null,
    latestPaymentMethod: latestPayment?.method ?? null,
    latestPaymentSid: latestPayment?.providerSid ?? null,
  };
}

function isTransientSupplierError(err: unknown): boolean {
  if (err instanceof AppError) {
    if (err.code === 'SUPPLIER_UNREACHABLE') return true;
    const status =
      typeof err.details === 'object' &&
      err.details !== null &&
      'status' in err.details
        ? Number((err.details as { status?: unknown }).status ?? 0)
        : 0;
    if ([429, 500, 502, 503, 504].includes(status)) return true;
  }
  return false;
}

function buildSupplierProductLookupCandidates(
  product: {
    _id: unknown;
    slug?: string | null;
    externalProductId?: string | null;
    externalProductSlug?: string | null;
    externalProductCode?: string | null;
  },
  ref: ReturnType<typeof asSupplierRef>,
  storedSupplierProductId: number | null,
): string[] {
  const ownId = String(product._id ?? '').trim();
  const candidates = [
    storedSupplierProductId !== null ? String(storedSupplierProductId) : '',
    String(product.externalProductSlug ?? '').trim(),
    String(ref.productSlug ?? '').trim(),
    String(product.externalProductCode ?? '').trim(),
    String(ref.productCode ?? '').trim(),
    String(product.slug ?? '').trim(),
  ].filter((c) => Boolean(c) && c !== ownId && !Types.ObjectId.isValid(c));

  return [...new Set(candidates)];
}

async function fetchGgSomaProductWithFallback(candidates: string[]) {
  let lastErr: unknown;
  for (const candidate of candidates) {
    try {
      return await ggSoma.getProduct(candidate);
    } catch (err) {
      lastErr = err;
      const status =
        err instanceof AppError &&
        typeof err.details === 'object' &&
        err.details !== null &&
        'status' in err.details
          ? Number((err.details as { status?: unknown }).status ?? 0)
          : 0;
      if (status !== 404 && status !== 400) {
        throw err;
      }
    }
  }
  throw lastErr ?? AppError.unprocessable('GG Soma product lookup failed.', 'SUPPLIER_ERROR');
}

export async function lookupExistingUpstreamSupplierOrder(params: {
  orderCode: string;
  stableExternalOrderId: string;
  supplierOrder: SupplierOrderDoc | null;
  throwOnError?: boolean;
}): Promise<GgSomaOrder | null> {
  if (!params.supplierOrder?.supplierOrderCode && !params.stableExternalOrderId) {
    return null;
  }

  try {
    if (params.supplierOrder?.supplierOrderCode) {
      return await ggSoma.getOrder(params.supplierOrder.supplierOrderCode);
    }

    for (let page = 1; page <= 3; page++) {
      const recentOrders = await ggSoma.listOrders({ page, limit: 100 });
      if (!recentOrders || recentOrders.length === 0) break;
      const match = recentOrders.find(
        (entry) =>
          entry.externalOrderId &&
          (entry.externalOrderId === params.stableExternalOrderId ||
            entry.externalOrderId === params.orderCode),
      );
      if (match) {
        if ((match.delivery === undefined || match.delivery === null) && match.orderCode) {
          return await ggSoma.getOrder(match.orderCode);
        }
        return match;
      }
      if (recentOrders.length < 100) break;
    }

    return null;
  } catch (err) {
    logger.warn(
      {
        orderCode: params.orderCode,
        externalOrderId: params.stableExternalOrderId,
        err: err instanceof Error ? err.message : String(err),
      },
      'Upstream supplier order pre-check skipped',
    );
    if (params.throwOnError) {
      throw err;
    }
    return null;
  }
}

/**
 * Executes digital fulfillment ONLY for a verified PAID order.
 * Enforces strict idempotency:
 *  - Verifies completed customer payment before starting or retrying fulfillment.
 *  - Atomic CAS transition to `PROCESSING` ensures concurrent triggers cannot double-run.
 *  - Unique `SupplierOrder` (`orderCode` unique) + reused `externalOrderId` guarantees
 *    at most ONE supplier order per customer order.
 */
export async function fulfillPaidOrder(
  orderCode: string,
  options?: { allowRetryFromFailed?: boolean; actor?: string; note?: string },
): Promise<OrderDoc> {
  const actor = options?.actor ?? 'system:fulfillment';
  const initial = await Order.findOne({ orderCode });
  if (!initial) throw AppError.notFound('Order not found');

  if (isOrderCompletedStatus(initial.status)) {
    return initial;
  }

  if (options?.allowRetryFromFailed) {
    if (initial.status === 'CANCELLED' || initial.status === 'REFUNDED') {
      throw AppError.unprocessable(
        `Cannot retry fulfillment for ${initial.status} orders.`,
        'INVALID_RETRY_STATE',
      );
    }
    if (!RETRYABLE_PAID_ORDER_STATUSES.has(initial.status as OrderStatus)) {
      throw AppError.unprocessable(
        `Order status ${initial.status} is not eligible for fulfillment retry.`,
        'INVALID_RETRY_STATE',
      );
    }
    const paymentCheck = await verifyOriginalOrderPayment(initial);
    if (!paymentCheck.verified) {
      throw AppError.unprocessable(
        paymentCheck.alreadyRefunded
          ? 'Cannot retry fulfillment: order payment has already been refunded.'
          : 'Cannot retry fulfillment: customer payment has not been verified.',
        'PAYMENT_NOT_VERIFIED',
      );
    }
    if (initial.status === 'PROCESSING') {
      const activeSupplierOrder = await SupplierOrder.findOne({ orderCode }).lean();
      if (
        activeSupplierOrder?.status === 'SUBMITTED' &&
        !activeSupplierOrder.supplierOrderCode &&
        activeSupplierOrder.updatedAt &&
        Date.now() - new Date(activeSupplierOrder.updatedAt).getTime() < PROCESSING_STALE_RETRY_MS
      ) {
        throw AppError.conflict(
          'Fulfillment is currently in progress for this order. Please wait a moment before retrying.',
          'FULFILLMENT_IN_PROGRESS',
        );
      }
    }
  } else if (initial.status !== 'PAID') {
    return initial;
  }

  const transitionNote = options?.allowRetryFromFailed
    ? options.note?.trim()
      ? `Fulfillment retry started (${options.note.trim()})`
      : `Fulfillment retry started from ${initial.status}`
    : 'Fulfillment started after verified payment';

  const extraHistoryEntries =
    initial.status === 'PAYMENT_PENDING' || initial.status === 'PAYMENT_REVIEW'
      ? [
          {
            status: 'PAID' as const,
            at: new Date(),
            note: 'Confirmed original customer payment before fulfillment dispatch',
            actor,
          },
          {
            status: 'PROCESSING' as const,
            at: new Date(),
            note: transitionNote,
            actor,
          },
        ]
      : [
          {
            status: 'PROCESSING' as const,
            at: new Date(),
            note: transitionNote,
            actor,
          },
        ];

  // Atomic CAS claim for processing
  const claimed = await Order.findOneAndUpdate(
    { orderCode, status: initial.status },
    {
      $set: {
        status: 'PROCESSING',
        fulfillmentStatus: 'PROCESSING',
        failureReason: '',
      },
      $push: {
        history: {
          $each: extraHistoryEntries,
        },
      },
    },
    { returnDocument: 'after' },
  );

  if (!claimed) {
    const latest = await Order.findOne({ orderCode });
    if (!latest) throw AppError.notFound('Order not found');
    return latest;
  }

  await dispatchNotification({
    userClerkId: claimed.userClerkId,
    orderCode: claimed.orderCode,
    type: 'ORDER_PROCESSING',
    title: 'Order Processing',
    body: `Your payment for ${claimed.productName} (${claimed.orderCode}) is verified and digital fulfillment is in progress.`,
  });

  const product = await Product.findById(claimed.product);
  if (!product) {
    return markOrderFulfillmentFailed(
      claimed,
      'Underlying product record could not be found during fulfillment',
      actor,
    );
  }

  // --- Branch 1: Local Encrypted Manual Digital Inventory -------------------
  if (product.source === 'MANUAL') {
    const stock = Array.isArray(product.manualStock) ? [...product.manualStock] : [];
    if (stock.length < claimed.quantity) {
      return markOrderFulfillmentFailed(
        claimed,
        'Local digital stock depleted before allocation; queued for admin fulfillment or refund.',
        actor,
      );
    }

    const allocatedEncrypted = stock.splice(0, claimed.quantity);
    const decryptedItems = allocatedEncrypted.map((enc) => decryptSensitivePayload(enc));
    const payloadToStore = encryptSensitivePayload({
      deliveryType: product.deliveryType,
      items: claimed.quantity === 1 ? decryptedItems[0] : decryptedItems,
      instructions: product.deliveryInstructions || 'Redeem or sign in using the delivered details.',
    });

    product.manualStock = stock;
    product.stockCount = stock.length;
    product.salesCount = (product.salesCount ?? 0) + claimed.quantity;
    if (stock.length === 0) {
      product.availability = 'OUT_OF_STOCK';
      product.stockStatus = 'OUT_OF_STOCK';
      product.isAvailable = false;
      invalidatePublicCatalogCache();
    }
    await product.save();

    const now = new Date();
    const delivered = await transitionOrderStatus({
      orderCode: claimed.orderCode,
      to: 'DELIVERED',
      actor,
      note: 'Digital delivery completed from verified SSoma inventory',
      extraSet: {
        delivery: payloadToStore,
        deliveryType: product.deliveryType,
        deliveredAt: now,
        fulfillmentStatus: 'COMPLETED',
        fulfillmentMethod: 'MANUAL_INVENTORY',
        fulfilledBy: actor,
        fulfilledAt: now,
      },
    });

    await OrderFulfillment.create({
      fulfillmentCode: generateOrderCode().replace(/^SSM/, 'FUL'),
      orderCode: delivered.orderCode,
      userClerkId: delivered.userClerkId,
      method: 'MANUAL_INVENTORY',
      status: 'COMPLETED',
      encryptedDelivery: payloadToStore,
      deliveryInstructions: product.deliveryInstructions || 'Redeem or sign in using the delivered details.',
      performedBy: actor,
      performedByRole: 'SYSTEM',
      completedAt: now,
    }).catch((e: unknown) => {
      if (typeof e === 'object' && e !== null && (e as { code?: number }).code === 11000) return;
      logger.warn({ err: e, orderCode: delivered.orderCode }, 'OrderFulfillment mirror skipped');
    });

    await dispatchNotification({
      userClerkId: delivered.userClerkId,
      orderCode: delivered.orderCode,
      type: 'ORDER_DELIVERED',
      title: 'Digital Product Delivered',
      body: `Your order ${delivered.orderCode} (${delivered.productName}) has been delivered! Send /delivery ${delivered.orderCode} in private Telegram chat (or open your SSoma Dashboard) to access your item securely.`,
    });

    return delivered;
  }

  // --- Branch 2: GG Soma Partner API Fulfillment ----------------------------
  let supplierOrder = await SupplierOrder.findOne({ orderCode: claimed.orderCode });
  const stableExternalOrderId = supplierOrder?.externalOrderId?.trim() || claimed.externalOrderId;

  const ref = asSupplierRef(product);
  const storedSupplierProductId = resolveStoredSupplierProductId(product, ref);
  const lookupCandidates = buildSupplierProductLookupCandidates(
    product,
    ref,
    storedSupplierProductId,
  );

  const failSupplierFulfillment = async (reason: string) => {
    const attemptEntry = {
      attemptNumber: (supplierOrder?.attempts ?? 0) + 1,
      requestedBy: actor,
      requestedAt: new Date(),
      externalOrderId: stableExternalOrderId,
      supplierProductId: storedSupplierProductId !== null ? String(storedSupplierProductId) : '',
      outcome: 'FAILED' as const,
      responseSummary: 'Supplier fulfillment rejected',
      errorMessage: reason,
    };
    if (supplierOrder) {
      supplierOrder.attempts = (supplierOrder.attempts ?? 0) + 1;
      supplierOrder.status = 'FAILED';
      supplierOrder.lastError = reason;
      supplierOrder.retryHistory.push(attemptEntry);
      await supplierOrder.save();
    } else if (storedSupplierProductId !== null || lookupCandidates.length > 0) {
      await SupplierOrder.create({
        orderCode: claimed.orderCode,
        supplier: 'GG_SOMA',
        externalOrderId: stableExternalOrderId,
        productId: storedSupplierProductId !== null ? String(storedSupplierProductId) : '',
        quantity: claimed.quantity,
        amount: (product.supplierCost ?? 0) * claimed.quantity,
        currency: 'USD',
        status: 'FAILED',
        attempts: 1,
        lastError: reason,
        retryHistory: [attemptEntry],
      }).catch(() => undefined);
    }
    return markOrderFulfillmentFailed(claimed, reason, actor);
  };

  const holdOrderAwaitingFulfillment = async (
    reason: string,
    opts?: { supplierOrderStatus?: 'PENDING' | 'SUBMITTED' | 'UNKNOWN'; requestId?: string },
  ) => {
    if (supplierOrder) {
      supplierOrder.attempts = (supplierOrder.attempts ?? 0) + 1;
      supplierOrder.status = opts?.supplierOrderStatus ?? 'PENDING';
      supplierOrder.lastError = reason;
      if (opts?.requestId) supplierOrder.supplierRequestId = opts.requestId;
      await supplierOrder.save();
    } else {
      await SupplierOrder.create({
        orderCode: claimed.orderCode,
        supplier: 'GG_SOMA',
        externalOrderId: stableExternalOrderId,
        productId: storedSupplierProductId !== null ? String(storedSupplierProductId) : '',
        quantity: claimed.quantity,
        amount: (product.supplierCost ?? 0) * claimed.quantity,
        currency: 'USD',
        status: opts?.supplierOrderStatus ?? 'PENDING',
        attempts: 1,
        lastError: reason,
        ...(opts?.requestId ? { supplierRequestId: opts.requestId } : {}),
      }).catch(() => undefined);
    }
    return markOrderAwaitingFulfillment(claimed, reason, actor);
  };

  if (!ggSoma.configured) {
    return holdOrderAwaitingFulfillment(
      'GG Soma Partner API key is not configured; paid order preserved for administrator dispatch.',
    );
  }

  // Check if a SupplierOrder already exists locally and succeeded (prevents duplicate supplier orders on retry)
  if (supplierOrder && supplierOrder.status === 'CONFIRMED' && supplierOrder.delivery) {
    const delivered = await transitionOrderStatus({
      orderCode: claimed.orderCode,
      to: 'DELIVERED',
      actor,
      note: 'Restored previously confirmed supplier delivery',
      extraSet: {
        delivery: supplierOrder.delivery,
        deliveryType: supplierOrder.deliveryType ?? product.deliveryType,
        deliveredAt: new Date(),
      },
    });
    return delivered;
  }

  const expectedSupplierCost = (product.supplierCost ?? 0) * claimed.quantity;

  const completeSupplierDelivery = async (supplierResult: GgSomaOrder, activeSupplierOrder: SupplierOrderDoc) => {
    const encryptedDelivery = encryptSensitivePayload({
      deliveryType: supplierResult.deliveryType ?? product.deliveryType,
      payload: supplierResult.delivery,
      instructions: product.deliveryInstructions || 'Delivered via SSoma automated fulfillment.',
    });

    const now = new Date();
    activeSupplierOrder.supplierOrderCode = supplierResult.orderCode;
    activeSupplierOrder.status = 'CONFIRMED';
    activeSupplierOrder.deliveryType = String(supplierResult.deliveryType ?? product.deliveryType);
    activeSupplierOrder.delivery = encryptedDelivery;
    activeSupplierOrder.lastError = '';
    activeSupplierOrder.retryHistory.push({
      attemptNumber: activeSupplierOrder.attempts || 1,
      requestedBy: actor,
      requestedAt: now,
      externalOrderId: stableExternalOrderId,
      supplierProductId: activeSupplierOrder.productId ?? '',
      supplierOrderCode: supplierResult.orderCode,
      outcome: options?.allowRetryFromFailed ? 'RESTORED_EXISTING' : 'SUCCEEDED',
      responseSummary: `Delivered (${supplierResult.orderCode})`,
    });
    await activeSupplierOrder.save();

    if (expectedSupplierCost > 0) {
      await Transaction.create({
        orderCode: claimed.orderCode,
        userClerkId: claimed.userClerkId,
        type: 'SUPPLIER_CHARGE',
        reference: supplierResult.orderCode,
        amount: expectedSupplierCost,
        currency: 'USD',
        dedupeKey: `supplier_charge:${claimed.orderCode}`,
        note: `GG Soma Partner fulfillment for ${claimed.orderCode}`,
      }).catch((e: unknown) => {
        if (typeof e === 'object' && e !== null && (e as { code?: number }).code === 11000) return;
        throw e;
      });
    }

    product.salesCount = (product.salesCount ?? 0) + claimed.quantity;
    await product.save();

    const delivered = await transitionOrderStatus({
      orderCode: claimed.orderCode,
      to: 'DELIVERED',
      actor,
      note: `Fulfilled via GG Soma (${supplierResult.orderCode})`,
      extraSet: {
        delivery: encryptedDelivery,
        deliveryType: product.deliveryType,
        deliveredAt: now,
        fulfillmentStatus: 'COMPLETED',
        fulfillmentMethod: 'SUPPLIER_API',
        fulfilledBy: actor,
        fulfilledAt: now,
      },
    });

    await OrderFulfillment.create({
      fulfillmentCode: generateOrderCode().replace(/^SSM/, 'FUL'),
      orderCode: delivered.orderCode,
      userClerkId: delivered.userClerkId,
      method: 'SUPPLIER_API',
      status: 'COMPLETED',
      encryptedDelivery,
      deliveryInstructions: product.deliveryInstructions || 'Delivered via SSoma automated fulfillment.',
      performedBy: actor,
      performedByRole: actor === 'system:fulfillment' ? 'SYSTEM' : 'ADMIN',
      supplierOrderCode: supplierResult.orderCode,
      supplierRequestId: activeSupplierOrder.supplierRequestId ?? undefined,
      completedAt: now,
    }).catch((e: unknown) => {
      if (typeof e === 'object' && e !== null && (e as { code?: number }).code === 11000) return;
      logger.warn({ err: e, orderCode: delivered.orderCode }, 'OrderFulfillment mirror skipped');
    });

    logger.info(
      {
        orderCode: delivered.orderCode,
        externalOrderId: stableExternalOrderId,
        supplierOrderCode: supplierResult.orderCode,
        deliveryType: delivered.deliveryType,
        isRetry: Boolean(options?.allowRetryFromFailed),
      },
      'GG Soma order fulfilled and delivered',
    );

    await dispatchNotification({
      userClerkId: delivered.userClerkId,
      orderCode: delivered.orderCode,
      type: 'ORDER_DELIVERED',
      title: 'Digital Product Delivered',
      body: `Your order ${delivered.orderCode} (${delivered.productName}) is ready! Send /delivery ${delivered.orderCode} in private Telegram chat (or open your SSoma Dashboard) to view your encrypted delivery securely.`,
    });

    return delivered;
  };

  try {
    // 0. Always check whether GG Soma already created an order for this externalOrderId (even if SupplierOrder wasn't persisted yet)
    const existingUpstream = await lookupExistingUpstreamSupplierOrder({
      orderCode: claimed.orderCode,
      stableExternalOrderId,
      supplierOrder,
    });
    if (existingUpstream && existingUpstream.orderCode) {
      if (!supplierOrder) {
        supplierOrder = await SupplierOrder.create({
          orderCode: claimed.orderCode,
          supplier: 'GG_SOMA',
          externalOrderId: stableExternalOrderId,
          supplierOrderCode: existingUpstream.orderCode,
          productId: storedSupplierProductId !== null ? String(storedSupplierProductId) : '',
          quantity: claimed.quantity,
          amount: expectedSupplierCost,
          currency: 'USD',
          status: 'SUBMITTED',
          attempts: 1,
        });
      } else {
        supplierOrder.supplierOrderCode = existingUpstream.orderCode;
      }

      logger.info(
        {
          orderCode: claimed.orderCode,
          externalOrderId: stableExternalOrderId,
          supplierOrderCode: existingUpstream.orderCode,
          upstreamStatus: existingUpstream.status,
        },
        'Detected existing GG Soma supplier order before retry submission',
      );
      if (existingUpstream.delivery !== undefined && existingUpstream.delivery !== null) {
        return await completeSupplierDelivery(existingUpstream, supplierOrder);
      }
      const upstreamStatus = String(existingUpstream.status ?? '').toUpperCase();
      if (upstreamStatus !== 'FAILED' && upstreamStatus !== 'CANCELLED' && upstreamStatus !== 'REFUNDED') {
        supplierOrder.supplierOrderCode = existingUpstream.orderCode;
        supplierOrder.status = 'SUBMITTED';
        supplierOrder.lastError = `Supplier accepted order ${existingUpstream.orderCode} (${upstreamStatus || 'PROCESSING'}); awaiting delivery release.`;
        await supplierOrder.save();
        return await markOrderProcessingSupplierAccepted(claimed, supplierOrder.lastError, actor);
      }
      supplierOrder.status = 'FAILED';
      supplierOrder.lastError = `Upstream supplier order ${existingUpstream.orderCode} ended as ${upstreamStatus}.`;
      await supplierOrder.save();
    }

    if (lookupCandidates.length === 0) {
      return await failSupplierFulfillment(
        'Product is missing a valid GG Soma supplier product mapping.',
      );
    }

    // 1. Check live supplier wallet balance BEFORE placing supplier order
    const { balanceMinor } = await checkLiveSupplierBalanceMinor();
    if (expectedSupplierCost > 0 && balanceMinor < expectedSupplierCost) {
      await dispatchNotification({
        userClerkId: 'ADMIN',
        orderCode: claimed.orderCode,
        type: 'ADMIN_SECURITY_ALERT',
        title: 'Insufficient GG Soma Supplier Balance',
        body: `Order ${claimed.orderCode} requires ${expectedSupplierCost} minor USD units, but GG Soma wallet balance is ${balanceMinor}. Top up supplier wallet and retry fulfillment.`,
      });
      return await failSupplierFulfillment(
        'Temporary supplier wallet balance shortfall — administrator notified for immediate dispatch.',
      );
    }

    // 2. Check live supplier product availability & price (tries integer ID + slug/code fallbacks)
    const remoteProd = await fetchGgSomaProductWithFallback(lookupCandidates);
    const liveStock = extractSupplierStockInfo(remoteProd);
    if (!liveStock.inStock || (remoteProd.stock && liveStock.count < claimed.quantity)) {
      product.isAvailable = false;
      product.stockStatus = 'OUT_OF_STOCK';
      product.availability = 'OUT_OF_STOCK';
      product.stockCount = liveStock.count;
      await product.save();
      invalidatePublicCatalogCache();
      return await failSupplierFulfillment(
        'OUT_OF_STOCK: Supplier reported insufficient or out-of-stock inventory.',
      );
    }

    const liveUnitCost = extractSupplierUnitPriceMinor(remoteProd);
    if (liveUnitCost > 0 && liveUnitCost > claimed.unitPrice) {
      product.supplierPrice = liveUnitCost;
      product.supplierCost = liveUnitCost;
      await product.save();
      return await failSupplierFulfillment(
        'Supplier unit cost exceeded paid order unit price; held for administrator review.',
      );
    }

    // 3. Validate integer supplier productId and quantity BEFORE recording/submitting SupplierOrder
    const remoteSupplierProductId = parsePositiveIntegerSupplierId(remoteProd.id);
    const supplierProductId = remoteSupplierProductId ?? storedSupplierProductId;
    if (supplierProductId === null) {
      return await failSupplierFulfillment(
        'Invalid or missing GG Soma supplier productId: must be a positive integer.',
      );
    }
    if (!Number.isSafeInteger(claimed.quantity) || claimed.quantity < 1) {
      return await failSupplierFulfillment(
        'Invalid order quantity: must be a positive integer.',
      );
    }

    if (
      remoteSupplierProductId !== null &&
      String(remoteSupplierProductId) !== String(product._id) &&
      product.externalProductId !== String(remoteSupplierProductId)
    ) {
      product.externalProductId = String(remoteSupplierProductId);
      product.supplierRef = {
        ...ref,
        productId: String(remoteSupplierProductId),
      };
      await product.save();
    }

    // 4. Upsert 1-to-1 SupplierOrder record BEFORE calling POST /orders (reusing externalOrderId)
    if (!supplierOrder) {
      supplierOrder = await SupplierOrder.create({
        orderCode: claimed.orderCode,
        supplier: 'GG_SOMA',
        externalOrderId: stableExternalOrderId,
        productId: String(supplierProductId),
        quantity: claimed.quantity,
        amount: expectedSupplierCost,
        currency: 'USD',
        status: 'PENDING',
        attempts: 0,
      });
    } else {
      supplierOrder.productId = String(supplierProductId);
    }

    supplierOrder.attempts = (supplierOrder.attempts ?? 0) + 1;
    supplierOrder.status = 'SUBMITTED';
    await supplierOrder.save();

    // 5. Submit idempotent supplier order using integer productId + stable externalOrderId
    const supplierOrderPayload = {
      productId: supplierProductId,
      quantity: claimed.quantity,
      externalOrderId: stableExternalOrderId,
    };

    logger.info(
      {
        orderCode: claimed.orderCode,
        ssomaProductId: String(product._id),
        supplierProductId: supplierOrderPayload.productId,
        quantity: supplierOrderPayload.quantity,
        externalOrderId: supplierOrderPayload.externalOrderId,
        attempt: supplierOrder.attempts,
        isRetry: Boolean(options?.allowRetryFromFailed),
      },
      'Fulfilling order via GG Soma API',
    );

    let supplierResult = await ggSoma.createOrder(supplierOrderPayload);

    // If delivery wasn't inline on POST /orders response, fetch GET /orders/:orderCode once
    if (
      (supplierResult.delivery === undefined || supplierResult.delivery === null) &&
      supplierResult.orderCode
    ) {
      supplierResult = await ggSoma.getOrder(supplierResult.orderCode);
    }

    if (supplierResult.delivery === undefined || supplierResult.delivery === null) {
      const acceptedStatus = String(supplierResult.status ?? '').toUpperCase();
      if (acceptedStatus === 'FAILED' || acceptedStatus === 'CANCELLED' || acceptedStatus === 'REFUNDED') {
        supplierOrder.supplierOrderCode = supplierResult.orderCode;
        supplierOrder.status = 'FAILED';
        supplierOrder.lastError = `Supplier rejected or cancelled order ${supplierResult.orderCode || ''} (${acceptedStatus}).`;
        await supplierOrder.save();
        return markOrderFulfillmentFailed(claimed, supplierOrder.lastError, actor);
      }

      supplierOrder.supplierOrderCode = supplierResult.orderCode;
      supplierOrder.status = 'SUBMITTED';
      supplierOrder.lastError = `Supplier accepted order ${supplierResult.orderCode || ''}; awaiting delivery release.`;
      await supplierOrder.save();

      return await markOrderProcessingSupplierAccepted(claimed, supplierOrder.lastError, actor);
    }

    return await completeSupplierDelivery(supplierResult, supplierOrder);
  } catch (err) {
    const requestId =
      err instanceof AppError &&
      typeof err.details === 'object' &&
      err.details !== null &&
      'requestId' in err.details
        ? String((err.details as { requestId?: string }).requestId ?? '')
        : '';

    const errMsg = err instanceof Error ? err.message : 'Supplier fulfillment failed';
    const transient = isTransientSupplierError(err);
    const alreadySubmittedWithoutConfirmation = supplierOrder?.status === 'SUBMITTED' && !supplierOrder.supplierOrderCode;

    if (supplierOrder) {
      const nextStatus = transient && alreadySubmittedWithoutConfirmation ? 'UNKNOWN' : 'FAILED';
      supplierOrder.status = nextStatus;
      supplierOrder.lastError = errMsg;
      if (requestId) supplierOrder.supplierRequestId = requestId;
      supplierOrder.retryHistory.push({
        attemptNumber: supplierOrder.attempts || 1,
        requestedBy: actor,
        requestedAt: new Date(),
        externalOrderId: stableExternalOrderId,
        supplierProductId: supplierOrder.productId ?? '',
        supplierOrderCode: supplierOrder.supplierOrderCode ?? '',
        requestId: requestId || undefined,
        outcome: nextStatus === 'UNKNOWN' ? 'UNCERTAIN_BLOCKED' : 'FAILED',
        responseSummary: nextStatus === 'UNKNOWN' ? 'Uncertain supplier timeout' : 'Supplier call failed',
        errorMessage: errMsg,
      });
      await supplierOrder.save();
    }

    if (transient) {
      return markOrderAwaitingFulfillment(claimed, errMsg, actor);
    }

    return markOrderFulfillmentFailed(claimed, errMsg, actor);
  }
}

async function markOrderProcessingSupplierAccepted(
  order: OrderDoc,
  note: string,
  actor: string,
): Promise<OrderDoc> {
  const updated = await Order.findOneAndUpdate(
    { orderCode: order.orderCode },
    {
      $set: {
        status: 'PROCESSING',
        fulfillmentStatus: 'PROCESSING',
        fulfillmentMethod: 'SUPPLIER_API',
        failureReason: note,
      },
      $push: {
        history: {
          status: 'PROCESSING',
          at: new Date(),
          note,
          actor,
        },
      },
    },
    { returnDocument: 'after' },
  );
  return updated ?? order;
}

async function markOrderAwaitingFulfillment(
  order: OrderDoc,
  reason: string,
  actor: string,
): Promise<OrderDoc> {
  const updated = await Order.findOneAndUpdate(
    { orderCode: order.orderCode },
    {
      $set: {
        status: 'PAID',
        fulfillmentStatus: 'SUPPLIER_FAILED',
        fulfillmentMethod: 'SUPPLIER_API',
        failureReason: reason,
      },
      $push: {
        history: {
          status: 'PAID',
          at: new Date(),
          note: `Paid — supplier dispatch deferred for retry: ${reason}`,
          actor,
        },
      },
    },
    { returnDocument: 'after' },
  );

  await dispatchNotification({
    userClerkId: 'ADMIN',
    orderCode: order.orderCode,
    type: 'ORDER_FAILED',
    title: `Supplier Dispatch Deferred — ${order.orderCode}`,
    body: `Order ${order.orderCode} (${order.productName}) remains PAID and awaits retry fulfillment: ${reason}`,
  });

  return updated ?? order;
}

async function markOrderFulfillmentFailed(
  order: OrderDoc,
  reason: string,
  actor: string,
): Promise<OrderDoc> {
  const failed = await Order.findOneAndUpdate(
    { orderCode: order.orderCode },
    {
      $set: {
        status: 'FAILED',
        fulfillmentStatus: 'SUPPLIER_FAILED',
        fulfillmentMethod: 'SUPPLIER_API',
        failureReason: reason,
      },
      $push: {
        history: {
          status: 'FAILED',
          at: new Date(),
          note: reason,
          actor,
        },
      },
    },
    { returnDocument: 'after' },
  );

  await dispatchNotification({
    userClerkId: order.userClerkId,
    orderCode: order.orderCode,
    type: 'ORDER_FAILED',
    title: 'Order Fulfillment Attention Required',
    body: `Your payment for order ${order.orderCode} is recorded safely, but automatic delivery encountered an issue. Our team has been alerted to complete or refund your order.`,
  });

  await dispatchNotification({
    userClerkId: 'ADMIN',
    orderCode: order.orderCode,
    type: 'ORDER_FAILED',
    title: `Fulfillment Failure — ${order.orderCode}`,
    body: `Order ${order.orderCode} (${order.productName}) entered FAILED state: ${reason}`,
  });

  return failed ?? order;
}

// --- Customer Order Queries & Strict Delivery Ownership ---------------------

export async function listCustomerOrders(params: {
  userClerkId: string;
  page?: number;
  limit?: number;
  status?: OrderStatus;
}): Promise<Paged<CustomerOrderSummaryDTO>> {
  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 15, 50);
  const filter: Record<string, unknown> = { userClerkId: params.userClerkId };
  if (params.status) filter.status = params.status;

  const [docs, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Order.countDocuments(filter),
  ]);

  const codes = docs.map((d) => d.orderCode);
  const [payments, capturedTxs] =
    codes.length > 0
      ? await Promise.all([
          Payment.find({ orderCode: { $in: codes } })
            .select('orderCode status amount')
            .sort({ createdAt: -1 })
            .lean(),
          Transaction.find({ orderCode: { $in: codes }, type: 'PAYMENT_CAPTURED' })
            .select('orderCode')
            .lean(),
        ])
      : [[], []];

  const payMap = new Map<string, (typeof payments)[number]>();
  for (const p of payments) {
    const existing = payMap.get(p.orderCode);
    if (!existing || (p.status === 'COMPLETED' && existing.status !== 'COMPLETED')) {
      payMap.set(p.orderCode, p);
    }
  }
  const capturedSet = new Set(capturedTxs.map((t) => t.orderCode));

  return {
    items: docs.map((d) => {
      const p = payMap.get(d.orderCode);
      const paymentVerified = Boolean(
        d.status !== 'REFUNDED' && (p?.status === 'COMPLETED' || capturedSet.has(d.orderCode)),
      );
      return toCustomerOrderSummary(d, {
        paymentStatus: p?.status ?? null,
        paymentVerified,
      });
    }),
    total,
    page,
    limit,
    hasMore: skip + docs.length < total,
  };
}

export async function getCustomerOrder(
  userClerkId: string,
  orderCode: string,
): Promise<CustomerOrderSummaryDTO> {
  const order = await Order.findOne({ orderCode: orderCode.trim(), userClerkId });
  if (!order) {
    throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');
  }
  const paymentCheck = await verifyOriginalOrderPayment(order);
  return toCustomerOrderSummary(order, {
    paymentStatus: paymentCheck.latestPaymentStatus,
    paymentVerified: paymentCheck.verified,
  });
}

/**
 * Decrypts and returns digital delivery ONLY to the verified owning customer.
 * Enforces private-chat restriction for Telegram deliveries (critical for READY_ACCOUNT).
 */
export async function getProtectedDeliveryForCustomer(params: {
  userClerkId: string;
  orderCode: string;
  channel: 'website' | 'telegram';
  telegramChatType?: string;
}) {
  if (
    params.channel === 'telegram' &&
    params.telegramChatType &&
    params.telegramChatType !== 'private'
  ) {
    throw AppError.forbidden(
      'Sensitive digital deliveries can only be accessed inside a private 1-on-1 Telegram chat.',
      'UNSAFE_TELEGRAM_CHAT',
    );
  }

  const order = await Order.findOne({
    orderCode: params.orderCode.trim(),
    userClerkId: params.userClerkId,
  });

  if (!order) {
    throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');
  }

  if (!isOrderCompletedStatus(order.status) || !order.delivery) {
    throw AppError.unprocessable(
      'Digital delivery is not yet available for this order',
      'DELIVERY_NOT_READY',
    );
  }

  const decrypted = decryptSensitivePayload(order.delivery);

  await recordAudit({
    actor: `customer:${params.userClerkId}`,
    actorRole: 'CUSTOMER',
    action: 'order.delivery_accessed',
    entityType: 'Order',
    entityId: order.orderCode,
    meta: { channel: params.channel, deliveryType: order.deliveryType },
  });

  return {
    orderCode: order.orderCode,
    productName: order.productName,
    deliveryType: order.deliveryType as DeliveryType,
    fulfillmentMethod: (order.fulfillmentMethod as FulfillmentMethod | null | undefined) ?? null,
    manualDeliveryMethod: (order.manualDeliveryMethod as ManualDeliveryMethod | null | undefined) ?? null,
    deliveredAt: order.deliveredAt ?? order.fulfilledAt ?? null,
    delivery: decrypted,
  };
}

// --- Admin Order Management -------------------------------------------------

export type AdminOrderFilterView =
  | 'ALL'
  | 'SUPPLIER_FAILED'
  | 'MANUAL_REVIEW'
  | 'MANUAL_FULFILLMENT'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'REFUNDED';

export async function listAdminOrders(params: {
  page?: number;
  limit?: number;
  status?: OrderStatus;
  view?: AdminOrderFilterView;
  search?: string;
}) {
  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 20, 100);
  const andConditions: Record<string, unknown>[] = [];
  if (params.status) {
    if (params.status === 'COMPLETED' || params.status === 'DELIVERED') {
      andConditions.push({ status: { $in: ['COMPLETED', 'DELIVERED'] } });
    } else {
      andConditions.push({ status: params.status });
    }
  }
  if (params.view && params.view !== 'ALL') {
    switch (params.view) {
      case 'SUPPLIER_FAILED':
        andConditions.push({
          $or: [
            { status: 'SUPPLIER_FAILED' },
            { fulfillmentStatus: 'SUPPLIER_FAILED' },
            { status: 'FAILED', fulfillmentStatus: { $exists: false } },
          ],
        });
        break;
      case 'MANUAL_REVIEW':
        andConditions.push({
          $or: [{ status: 'MANUAL_REVIEW' }, { fulfillmentStatus: 'MANUAL_REVIEW' }],
        });
        break;
      case 'MANUAL_FULFILLMENT':
        andConditions.push({
          $or: [
            { status: 'MANUAL_FULFILLING' },
            { fulfillmentStatus: 'MANUAL_FULFILLING' },
            { fulfillmentMethod: 'ADMIN_MANUAL' },
          ],
        });
        break;
      case 'PROCESSING':
        andConditions.push({ status: 'PROCESSING' });
        break;
      case 'COMPLETED':
        andConditions.push({ status: { $in: ['COMPLETED', 'DELIVERED'] } });
        break;
      case 'REFUNDED':
        andConditions.push({ status: { $in: ['REFUNDED', 'REFUND_PENDING'] } });
        break;
    }
  }

  if (params.search?.trim()) {
    const rawSearch = params.search.trim();
    const cleanedHandle = rawSearch.replace(/^@+/, '');
    const escaped = rawSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedHandle = cleanedHandle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(escaped, 'i');
    const handleRx = new RegExp(escapedHandle || escaped, 'i');
    const [matchedTg, matchedUsers] = await Promise.all([
      TelegramAccount.find({
        $or: [{ tgUserId: handleRx }, { tgUsername: handleRx }, { tgFirstName: rx }],
      })
        .select('clerkUserId')
        .limit(100)
        .lean(),
      User.find({
        $or: [{ fullName: rx }, { email: rx }],
      })
        .select('clerkUserId')
        .limit(100)
        .lean(),
    ]);
    const matchedClerkIds = [
      ...new Set([
        ...matchedTg.map((t) => t.clerkUserId),
        ...matchedUsers.map((u) => u.clerkUserId),
      ]),
    ];
    andConditions.push({
      $or: [
        { orderCode: rx },
        { externalOrderId: rx },
        { userClerkId: rx },
        { customerEmail: rx },
        { telegramUserId: handleRx },
        { telegramUsername: handleRx },
        { productName: rx },
        ...(matchedClerkIds.length > 0 ? [{ userClerkId: { $in: matchedClerkIds } }] : []),
      ],
    });
  }

  const filter: Record<string, unknown> =
    andConditions.length === 0
      ? {}
      : andConditions.length === 1
        ? andConditions[0]
        : { $and: andConditions };

  const [orders, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Order.countDocuments(filter),
  ]);

  const codes = orders.map((o) => o.orderCode);
  const clerkIds = [...new Set(orders.map((o) => o.userClerkId).filter(Boolean))];
  const productIds = [...new Set(orders.map((o) => o.product).filter((id) => Types.ObjectId.isValid(id)))];

  const [
    supplierOrders,
    tgAccounts,
    users,
    products,
    payments,
    capturedTxs,
    refundTxs,
    fulfillments,
    refunds,
  ] = await Promise.all([
    SupplierOrder.find({ orderCode: { $in: codes } }),
    clerkIds.length > 0
      ? TelegramAccount.find({ clerkUserId: { $in: clerkIds } })
          .select('clerkUserId tgUserId tgUsername')
          .lean()
      : Promise.resolve([]),
    clerkIds.length > 0
      ? User.find({ clerkUserId: { $in: clerkIds } })
          .select('clerkUserId fullName email')
          .lean()
      : Promise.resolve([]),
    productIds.length > 0
      ? Product.find({ _id: { $in: productIds } })
          .select('durationDays providerName deliveryType')
          .lean()
      : Promise.resolve([]),
    codes.length > 0
      ? Payment.find({ orderCode: { $in: codes } })
          .select('orderCode paymentCode status method reference verificationSource verifiedAt')
          .sort({ createdAt: -1 })
          .lean()
      : Promise.resolve([]),
    codes.length > 0
      ? Transaction.find({ orderCode: { $in: codes }, type: 'PAYMENT_CAPTURED' })
          .select('orderCode')
          .lean()
      : Promise.resolve([]),
    codes.length > 0
      ? Transaction.find({ orderCode: { $in: codes }, type: 'REFUND' })
          .select('orderCode')
          .lean()
      : Promise.resolve([]),
    codes.length > 0
      ? OrderFulfillment.find({ orderCode: { $in: codes } })
          .select('orderCode method manualDeliveryMethod status performedBy completedAt')
          .sort({ createdAt: -1 })
          .lean()
      : Promise.resolve([]),
    codes.length > 0
      ? OrderRefund.find({ orderCode: { $in: codes } })
          .select('orderCode refundCode status refundAmountMinor completedAt')
          .lean()
      : Promise.resolve([]),
  ]);

  const supplierMap = new Map(supplierOrders.map((so) => [so.orderCode, so]));
  const tgMap = new Map(tgAccounts.map((t) => [t.clerkUserId, t]));
  const userMap = new Map(users.map((u) => [u.clerkUserId, u]));
  const productMap = new Map(products.map((p) => [String(p._id), p]));
  const fulfillmentMap = new Map<string, (typeof fulfillments)[number]>();
  for (const f of fulfillments) {
    if (!fulfillmentMap.has(f.orderCode) || f.status === 'COMPLETED') {
      fulfillmentMap.set(f.orderCode, f);
    }
  }
  const refundMap = new Map(refunds.map((r) => [r.orderCode, r]));
  const paymentMap = new Map<string, (typeof payments)[number]>();
  for (const p of payments) {
    const existing = paymentMap.get(p.orderCode);
    if (!existing || (p.status === 'COMPLETED' && existing.status !== 'COMPLETED')) {
      paymentMap.set(p.orderCode, p);
    }
  }
  const capturedOrderSet = new Set(capturedTxs.map((tx) => tx.orderCode));
  const refundedOrderSet = new Set(refundTxs.map((tx) => tx.orderCode));

  const items = orders.map((o) => {
    const so = supplierMap.get(o.orderCode);
    const tg = tgMap.get(o.userClerkId);
    const usr = userMap.get(o.userClerkId);
    const prod = productMap.get(String(o.product));
    const pay = paymentMap.get(o.orderCode);
    const ful = fulfillmentMap.get(o.orderCode);
    const refDoc = refundMap.get(o.orderCode);

    const alreadyRefunded =
      o.status === 'REFUNDED' ||
      refDoc?.status === 'REFUNDED' ||
      refundedOrderSet.has(o.orderCode);
    const paymentVerified = Boolean(
      !alreadyRefunded && (pay?.status === 'COMPLETED' || capturedOrderSet.has(o.orderCode)),
    );
    const isCompleted = isOrderCompletedStatus(o.status) && Boolean(o.delivery);
    const isTerminal =
      isCompleted ||
      alreadyRefunded ||
      o.status === 'CANCELLED' ||
      o.status === 'REFUND_PENDING' ||
      o.status === 'MANUAL_FULFILLING';

    const canRetryFulfillment =
      paymentVerified && !isCompleted && RETRYABLE_PAID_ORDER_STATUSES.has(o.status as OrderStatus);
    const canManualFulfill = Boolean(
      paymentVerified &&
        !isTerminal &&
        !isCompleted &&
        RETRYABLE_PAID_ORDER_STATUSES.has(o.status as OrderStatus),
    );
    const canMarkManualReview = Boolean(
      paymentVerified &&
        !isTerminal &&
        !isCompleted &&
        o.status !== 'MANUAL_REVIEW',
    );
    const canRefund = Boolean(
      (paymentVerified || isCompleted) &&
        !alreadyRefunded &&
        o.status !== 'REFUND_PENDING' &&
        o.status !== 'CANCELLED',
    );
    const canRetryWithGatewayVerify = Boolean(
      !paymentVerified &&
        !alreadyRefunded &&
        pay?.method === 'SIFALO_PAY' &&
        RETRYABLE_PAID_ORDER_STATUSES.has(o.status as OrderStatus),
    );
    const canReopenPayment = Boolean(
      o.status === 'FAILED' &&
        !paymentVerified &&
        !alreadyRefunded &&
        (!so || !['CONFIRMED', 'SUBMITTED', 'UNKNOWN'].includes(so.status)),
    );

    return {
      ...toCustomerOrderSummary(o, {
        paymentStatus: pay?.status ?? null,
        paymentVerified,
        forAdmin: true,
      }),
      userClerkId: o.userClerkId,
      customerName: usr?.fullName ?? null,
      customerEmail: o.customerEmail ?? usr?.email ?? null,
      telegramUserId: o.telegramUserId || tg?.tgUserId || null,
      telegramUsername: o.telegramUsername || tg?.tgUsername || null,
      productDurationDays: prod?.durationDays ?? null,
      channel: o.channel ?? (o.userClerkId.startsWith('tg:') ? 'telegram' : 'website'),
      externalOrderId: o.externalOrderId,
      fulfilledBy: o.fulfilledBy ?? ful?.performedBy ?? null,
      fulfilledAt: o.fulfilledAt ?? ful?.completedAt ?? o.deliveredAt ?? null,
      adminInternalNotes: o.adminInternalNotes ?? null,
      paymentStatus: pay?.status ?? null,
      paymentVerificationSource: pay?.verificationSource ?? null,
      paymentVerifiedAt: pay?.verifiedAt ?? null,
      paymentVerified,
      canRetryFulfillment,
      canManualFulfill,
      canMarkManualReview,
      canRefund,
      canRetryWithGatewayVerify,
      canReopenPayment,
      supplierStatus: so
        ? {
            supplier: so.supplier,
            supplierOrderCode: so.supplierOrderCode ?? null,
            externalOrderId: so.externalOrderId,
            status: so.status,
            attempts: so.attempts,
            lastError: so.lastError ?? null,
            supplierRequestId: so.supplierRequestId ?? null,
          }
        : null,
    };
  });

  return {
    items,
    total,
    page,
    limit,
    hasMore: skip + items.length < total,
  };
}

export async function getAdminOrderDetail(orderCode: string) {
  const cleanCode = orderCode.trim();
  const order = await Order.findOne({ orderCode: cleanCode });
  if (!order) {
    throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');
  }

  const [
    paymentEvidence,
    payments,
    supplierOrder,
    transactions,
    auditLogs,
    tgAccount,
    customerUser,
    productDoc,
    orderFulfillments,
    orderRefund,
    notifications,
  ] = await Promise.all([
    verifyOriginalOrderPayment(order),
    Payment.find({
      $or: [
        { orderCode: cleanCode },
        ...(order.paymentCode ? [{ paymentCode: order.paymentCode }] : []),
      ],
    })
      .select(
        'paymentCode method status amount currency reference providerSid verificationSource verifiedBy verifiedAt paidAt providerResponseCode providerResponseMessage createdAt',
      )
      .sort({ createdAt: -1 })
      .lean(),
    SupplierOrder.findOne({ orderCode: cleanCode }).lean(),
    Transaction.find({ orderCode: cleanCode })
      .select('type method reference amount currency note createdAt')
      .sort({ createdAt: -1 })
      .lean(),
    AuditLog.find({
      $or: [{ entityId: cleanCode }, { 'meta.orderCode': cleanCode }],
    })
      .select('actor actorRole action entityType entityId meta createdAt')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
    order.userClerkId
      ? TelegramAccount.findOne({ clerkUserId: order.userClerkId })
          .select('tgUserId tgUsername')
          .lean()
      : Promise.resolve(null),
    order.userClerkId
      ? User.findOne({ clerkUserId: order.userClerkId })
          .select('clerkUserId fullName email phone')
          .lean()
      : Promise.resolve(null),
    Types.ObjectId.isValid(order.product)
      ? Product.findById(order.product)
          .select('durationDays providerName deliveryType deliveryInstructions')
          .lean()
      : Promise.resolve(null),
    OrderFulfillment.find({ orderCode: cleanCode })
      .select(
        'fulfillmentCode method manualDeliveryMethod status deliveryInstructions adminInternalNotes performedBy performedByRole supplierOrderCode supplierRequestId errorMessage emailNotificationId createdAt completedAt',
      )
      .sort({ createdAt: -1 })
      .lean(),
    OrderRefund.findOne({ orderCode: cleanCode }).lean(),
    Notification.find({ orderCode: cleanCode })
      .select('type title body channels emailTo emailStatus emailAttempts emailLastError emailSentAt createdAt')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
  ]);

  const reqIds = [
    ...(supplierOrder?.supplierRequestId ? [supplierOrder.supplierRequestId] : []),
  ].filter(Boolean);
  const supplierApiLogs =
    reqIds.length > 0 || supplierOrder
      ? await SupplierApiLog.find(
          reqIds.length > 0
            ? { $or: [{ requestId: { $in: reqIds } }, { endpoint: '/orders' }] }
            : { endpoint: '/orders' },
        )
          .select('method endpoint action statusCode success durationMs requestId errorMessage createdAt')
          .sort({ createdAt: -1 })
          .limit(12)
          .lean()
      : [];

  const isCompleted = isOrderCompletedStatus(order.status) && Boolean(order.delivery);
  const isTerminal =
    isCompleted ||
    paymentEvidence.alreadyRefunded ||
    order.status === 'REFUNDED' ||
    order.status === 'REFUND_PENDING' ||
    order.status === 'CANCELLED' ||
    order.status === 'MANUAL_FULFILLING';

  return {
    order: {
      ...toCustomerOrderSummary(order, {
        paymentStatus: paymentEvidence.latestPaymentStatus,
        paymentVerified: paymentEvidence.verified,
        forAdmin: true,
      }),
      userClerkId: order.userClerkId,
      customerName: customerUser?.fullName ?? null,
      customerEmail: order.customerEmail ?? customerUser?.email ?? null,
      telegramUserId: order.telegramUserId || tgAccount?.tgUserId || null,
      telegramUsername: order.telegramUsername || tgAccount?.tgUsername || null,
      productDurationDays: productDoc?.durationDays ?? null,
      channel: order.channel ?? (order.userClerkId.startsWith('tg:') ? 'telegram' : 'website'),
      externalOrderId: order.externalOrderId,
      fulfilledBy: order.fulfilledBy ?? null,
      fulfilledAt: order.fulfilledAt ?? order.deliveredAt ?? null,
      adminInternalNotes: order.adminInternalNotes ?? null,
      refundReason: order.refundReason ?? orderRefund?.reason ?? null,
      refundedAt: order.refundedAt ?? orderRefund?.completedAt ?? null,
      canRetryFulfillment:
        paymentEvidence.verified &&
        !isCompleted &&
        RETRYABLE_PAID_ORDER_STATUSES.has(order.status as OrderStatus),
      canManualFulfill:
        paymentEvidence.verified &&
        !isTerminal &&
        !isCompleted &&
        RETRYABLE_PAID_ORDER_STATUSES.has(order.status as OrderStatus),
      canMarkManualReview:
        paymentEvidence.verified &&
        !isTerminal &&
        !isCompleted &&
        order.status !== 'MANUAL_REVIEW',
      canRefund:
        (paymentEvidence.verified || isCompleted) &&
        !paymentEvidence.alreadyRefunded &&
        order.status !== 'REFUNDED' &&
        order.status !== 'REFUND_PENDING' &&
        order.status !== 'CANCELLED',
      canRetryWithGatewayVerify:
        !paymentEvidence.verified &&
        !paymentEvidence.alreadyRefunded &&
        paymentEvidence.latestPaymentMethod === 'SIFALO_PAY' &&
        RETRYABLE_PAID_ORDER_STATUSES.has(order.status as OrderStatus),
      canReopenPayment:
        order.status === 'FAILED' &&
        !paymentEvidence.verified &&
        !paymentEvidence.alreadyRefunded &&
        (!supplierOrder ||
          !['CONFIRMED', 'SUBMITTED', 'UNKNOWN'].includes(supplierOrder.status)),
    },
    paymentVerification: paymentEvidence,
    payments,
    supplierOrder: supplierOrder
      ? {
          supplier: supplierOrder.supplier,
          externalOrderId: supplierOrder.externalOrderId,
          supplierOrderCode: supplierOrder.supplierOrderCode ?? null,
          productId: supplierOrder.productId ?? null,
          quantity: supplierOrder.quantity,
          amount: supplierOrder.amount ?? null,
          status: supplierOrder.status,
          attempts: supplierOrder.attempts,
          lastError: supplierOrder.lastError ?? null,
          supplierRequestId: supplierOrder.supplierRequestId ?? null,
          retryHistory: supplierOrder.retryHistory ?? [],
          createdAt: supplierOrder.createdAt,
          updatedAt: supplierOrder.updatedAt,
        }
      : null,
    fulfillments: orderFulfillments,
    refund: orderRefund ?? null,
    notifications,
    transactions,
    auditLogs,
    supplierApiLogs,
  };
}

/**
 * Explicitly validates that a FAILED order has NO verified payment, NO refund,
 * and NO active/confirmed supplier order before transitioning `FAILED -> PAYMENT_PENDING`
 * while preserving all prior payment and supplier audit references intact.
 */
export async function unlockFailedOrderForPaymentRetry(params: {
  orderCode: string;
  actor: string;
  note?: string;
}): Promise<OrderDoc> {
  const order = await Order.findOne({ orderCode: params.orderCode.trim() });
  if (!order) throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');

  if (order.status === 'PAYMENT_PENDING' || order.status === 'PAYMENT_REVIEW') {
    return order;
  }

  if (order.status !== 'FAILED') {
    throw AppError.unprocessable(
      'This order cannot be reopened for payment retry.',
      'ORDER_NOT_REOPENABLE',
    );
  }

  const [paymentEvidence, supplierOrder] = await Promise.all([
    verifyOriginalOrderPayment(order),
    SupplierOrder.findOne({ orderCode: order.orderCode }).lean(),
  ]);

  if (paymentEvidence.verified) {
    throw AppError.conflict(
      'Original payment for this order is already confirmed; retry supplier fulfillment instead of charging the customer again.',
      'ORDER_ALREADY_PAID',
    );
  }
  if (paymentEvidence.alreadyRefunded) {
    throw AppError.unprocessable(
      'This order has already been refunded and cannot be paid again.',
      'ORDER_REFUNDED',
    );
  }
  if (
    supplierOrder &&
    ['CONFIRMED', 'SUBMITTED', 'UNKNOWN'].includes(supplierOrder.status)
  ) {
    throw AppError.conflict(
      'This order has an active or confirmed supplier record and requires admin reconciliation before any payment retry.',
      'SUPPLIER_STATE_LOCKED',
    );
  }

  const transitionNote =
    params.note?.trim() ||
    'Previous payment attempt was not collected; reopened for safe payment retry (prior payment reference preserved)';

  const reopened = await transitionOrderStatus({
    orderCode: order.orderCode,
    to: 'PAYMENT_PENDING',
    actor: params.actor,
    note: transitionNote,
    extraSet: { failureReason: '' },
  });

  await recordAudit({
    actor: params.actor,
    action: 'order.payment_retry_unlocked',
    entityType: 'Order',
    entityId: order.orderCode,
    meta: {
      previousPaymentCode: paymentEvidence.paymentCode,
      previousPaymentStatus: paymentEvidence.latestPaymentStatus,
      note: transitionNote,
    },
  });

  return reopened;
}

export async function adminManualOrderAction(params: {
  adminActor: string;
  orderCode: string;
  action: 'RETRY_FULFILLMENT' | 'REOPEN_PAYMENT' | 'CANCEL' | 'REFUND';
  note?: string;
  refundDestination?: 'WALLET' | 'ORIGINAL_METHOD';
}): Promise<OrderDoc> {
  const order = await Order.findOne({ orderCode: params.orderCode.trim() });
  if (!order) throw AppError.notFound('Order not found');

  if (params.action === 'REOPEN_PAYMENT') {
    const reopened = await unlockFailedOrderForPaymentRetry({
      orderCode: order.orderCode,
      actor: params.adminActor,
      note:
        params.note?.trim() ||
        'Administrator verified no funds were collected and reopened order for safe customer payment retry.',
    });
    await dispatchNotification({
      userClerkId: order.userClerkId,
      orderCode: order.orderCode,
      type: 'ACCOUNT_EVENT',
      title: 'Order Ready for Payment Retry',
      body: `Order ${order.orderCode} (${order.productName}) has been reopened so you can safely complete payment without creating a duplicate order.`,
    });
    return reopened;
  }

  if (params.action === 'RETRY_FULFILLMENT') {
    if (isOrderCompletedStatus(order.status) && order.delivery) {
      return order;
    }
    if (order.status === 'CANCELLED' || order.status === 'REFUNDED') {
      throw AppError.unprocessable(
        `Cannot retry fulfillment for ${order.status} orders.`,
        'INVALID_RETRY_STATE',
      );
    }
    if (!RETRYABLE_PAID_ORDER_STATUSES.has(order.status as OrderStatus)) {
      throw AppError.unprocessable(
        'Only verified paid orders in PAID, FAILED, or PROCESSING state can have fulfillment retried.',
        'INVALID_RETRY_STATE',
      );
    }

    let paymentEvidence = await verifyOriginalOrderPayment(order);

    // If Sifalo Pay payment took money upstream but webhook missed, verify directly via Sifalo API first (never re-charges customer)
    if (
      !paymentEvidence.verified &&
      !paymentEvidence.alreadyRefunded &&
      paymentEvidence.latestPaymentMethod === 'SIFALO_PAY' &&
      paymentEvidence.paymentCode
    ) {
      const { verifySifaloPayment } = await import('./paymentService.js');
      const sifaloVerify = await verifySifaloPayment({
        isAdmin: true,
        orderCode: order.orderCode,
        paymentCode: paymentEvidence.paymentCode,
        sid: paymentEvidence.latestPaymentSid ?? undefined,
      }).catch(() => null);

      if (sifaloVerify?.status === 'COMPLETED') {
        const refreshed = await Order.findOne({ orderCode: order.orderCode });
        await recordAudit({
          actor: params.adminActor,
          action: 'order.admin_retry_fulfillment_verified_gateway',
          entityType: 'Order',
          entityId: order.orderCode,
          meta: {
            paymentCode: paymentEvidence.paymentCode,
            resultingStatus: refreshed?.status ?? sifaloVerify.orderStatus,
            note: params.note,
          },
        });
        if (refreshed) return refreshed;
      }
      paymentEvidence = await verifyOriginalOrderPayment(order);
    }

    if (!paymentEvidence.verified) {
      throw AppError.unprocessable(
        paymentEvidence.alreadyRefunded
          ? 'Cannot retry fulfillment: this order payment has already been refunded.'
          : 'Cannot retry fulfillment: customer payment has not been verified.',
        'PAYMENT_NOT_VERIFIED',
      );
    }

    const existingSupBefore = await SupplierOrder.findOne({ orderCode: order.orderCode }).lean();

    await recordAudit({
      actor: params.adminActor,
      action: 'order.admin_retry_fulfillment',
      entityType: 'Order',
      entityId: order.orderCode,
      meta: {
        previousStatus: order.status,
        previousFailureReason: order.failureReason ?? null,
        externalOrderId: order.externalOrderId,
        verifiedPaymentCode: paymentEvidence.paymentCode,
        verifiedPaymentMethod: paymentEvidence.paymentMethod,
        verificationSource: paymentEvidence.verificationSource,
        verifiedAmount: paymentEvidence.amount,
        supplierOrderCodeBefore: existingSupBefore?.supplierOrderCode ?? null,
        supplierAttemptsBefore: existingSupBefore?.attempts ?? 0,
        note: params.note,
      },
    });

    const resultOrder = await fulfillPaidOrder(order.orderCode, {
      allowRetryFromFailed: true,
      actor: params.adminActor,
      note: params.note,
    });
    const supAfter = await SupplierOrder.findOne({ orderCode: order.orderCode }).lean();

    await recordAudit({
      actor: params.adminActor,
      action:
        isOrderCompletedStatus(resultOrder.status) || resultOrder.status === 'PROCESSING'
          ? 'order.admin_retry_fulfillment_succeeded'
          : 'order.admin_retry_fulfillment_failed',
      entityType: 'Order',
      entityId: order.orderCode,
      meta: {
        resultingStatus: resultOrder.status,
        supplierOrderCode: supAfter?.supplierOrderCode ?? null,
        supplierStatus: supAfter?.status ?? null,
        supplierAttempts: supAfter?.attempts ?? 0,
        supplierRequestId: supAfter?.supplierRequestId ?? null,
        failureReason: resultOrder.failureReason ?? null,
      },
    });

    return resultOrder;
  }

  if (params.action === 'CANCEL') {
    const cancelled = await transitionOrderStatus({
      orderCode: order.orderCode,
      to: 'CANCELLED',
      actor: params.adminActor,
      note: params.note || 'Cancelled by administrator',
      extraSet: { fulfillmentStatus: 'CANCELLED' },
    });
    await recordAudit({
      actor: params.adminActor,
      action: 'order.admin_cancel',
      entityType: 'Order',
      entityId: order.orderCode,
      meta: { note: params.note },
    });
    return cancelled;
  }

  // REFUND
  if (order.status === 'REFUNDED') {
    return order;
  }

  const existingSup = await SupplierOrder.findOne({ orderCode: order.orderCode });
  if (
    existingSup
      ? existingSup.status === 'UNKNOWN' || existingSup.status === 'SUBMITTED'
      : Boolean(order.externalOrderId && ggSoma.configured)
  ) {
    const upstream = await lookupExistingUpstreamSupplierOrder({
      orderCode: order.orderCode,
      stableExternalOrderId: existingSup?.externalOrderId || order.externalOrderId,
      supplierOrder: existingSup,
    });
    if (upstream && upstream.orderCode) {
      const upSt = String(upstream.status ?? '').toUpperCase();
      if (upstream.delivery !== undefined && upstream.delivery !== null) {
        throw AppError.conflict(
          `Supplier order ${upstream.orderCode} already delivered upstream; run Retry Fulfillment to restore delivery instead of refunding.`,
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

  const refundReason = params.note || 'Refunded by administrator';
  const refundToWallet =
    order.paymentMethod === 'WALLET' || params.refundDestination === 'WALLET';

  if (refundToWallet) {
    await refundOrderToWallet({
      orderCode: order.orderCode,
      userClerkId: order.userClerkId,
      amountMinor: order.amount,
      actor: params.adminActor,
      reason: refundReason,
      paymentCode: order.paymentCode,
    });
  } else {
    await Transaction.create({
      orderCode: order.orderCode,
      paymentCode: order.paymentCode,
      userClerkId: order.userClerkId,
      type: 'REFUND',
      method: order.paymentMethod as PaymentMethod | undefined,
      amount: order.amount,
      currency: order.currency ?? 'USD',
      dedupeKey: `refund:${order.orderCode}`,
      note: params.note || `Refund to original payment method (${order.paymentMethod || 'N/A'}) by ${params.adminActor}`,
    }).catch((e: unknown) => {
      if (typeof e === 'object' && e !== null && (e as { code?: number }).code === 11000) return;
      throw e;
    });

    await dispatchNotification({
      userClerkId: order.userClerkId,
      orderCode: order.orderCode,
      type: 'PAYMENT_REFUNDED',
      title: 'Order Refund Issued',
      body: `Your refund of $${fromMinor(order.amount)} USD for order ${order.orderCode} has been processed via ${order.paymentMethod || 'your original payment method'}.`,
    });
  }

  await Payment.updateMany(
    {
      $or: [
        { orderCode: order.orderCode },
        ...(order.paymentCode ? [{ paymentCode: order.paymentCode }] : []),
      ],
      status: 'COMPLETED',
    },
    { $set: { status: 'REFUNDED' } },
  );

  const refunded = await transitionOrderStatus({
    orderCode: order.orderCode,
    to: 'REFUNDED',
    actor: params.adminActor,
    note: refundReason,
    extraSet: {
      fulfillmentStatus: 'REFUNDED',
      refundStatus: 'REFUNDED',
      refundedAt: new Date(),
      refundReason,
    },
  });

  await recordAudit({
    actor: params.adminActor,
    action: 'order.admin_refund',
    entityType: 'Order',
    entityId: order.orderCode,
    meta: {
      amount: order.amount,
      method: order.paymentMethod,
      refundDestination: refundToWallet ? 'WALLET' : 'ORIGINAL_METHOD',
      note: params.note,
    },
  });

  return refunded;
}
