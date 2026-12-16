import { env } from '../config/env.js';

const SIFALO_WALLET_INLINE_GRACE_MS = 4_000;
const inFlightSifaloCharges = new Map<string, Promise<void>>();
import {
  Order,
  Payment,
  Transaction,
  User,
  WalletDeposit,
  WebhookEvent,
  getSettings,
  type PaymentDoc,
  type PaymentMethod,
  type PaymentStatus,
  type TopUpPaymentMethod,
  type VerificationSource,
  type WalletDepositDoc,
} from '../models/index.js';
import { AppError } from '../utils/errors.js';
import { pageParams, TOPUP_PAYMENT_METHODS, type OrderStatus, type Paged } from '../utils/domain.js';
import { logger } from '../utils/logger.js';
import { fromMinor, toMinor } from '../utils/money.js';
import { fingerprint, generatePaymentCode, sha256Hex } from '../utils/security.js';
import { evcClient } from '../integrations/evc/evcClient.js';
import {
  binanceClient,
  OFFICIAL_USDT_CONTRACTS,
  type UsdtNetwork,
} from '../integrations/binance/binanceClient.js';
import {
  maskSifaloAccount,
  scrubSensitiveMessage,
  sifaloClient,
  type SifaloGatewayChannel,
  type SifaloVerifyResult,
} from '../integrations/sifalo/sifaloClient.js';
import {
  fulfillPaidOrder,
  transitionOrderStatus,
  unlockFailedOrderForPaymentRetry,
  verifyOriginalOrderPayment,
} from './orderService.js';
import { dispatchNotification } from './notificationService.js';
import { recordAudit } from './auditService.js';
import { publishPurchaseNotificationForOrder } from './telegramEcosystemService.js';
import {
  creditWalletFromVerifiedTopUpPayment,
  syncWalletDepositStatusFromPayment,
} from './walletService.js';
import {
  adminReviewCustomerWalletDeposit,
  applySifaloDepositTransition,
  cancelCustomerWalletDeposit,
  confirmAndCreditWalletDeposit,
  getAdminWalletDepositDiagnostics,
  initiateCustomerWalletDeposit,
  reconcileSifaloWalletDeposits,
  recordWalletDepositDiagnosticEvent,
  submitCustomerWalletDepositClaim,
  verifyCustomerWalletDepositSifalo,
} from './walletDepositService.js';

export { getAdminWalletDepositDiagnostics };

export { reconcileSifaloWalletDeposits };

export interface InitiatePaymentInput {
  userClerkId: string;
  orderCode: string;
  method: PaymentMethod;
  payerPhone?: string;
  sifaloGateway?: SifaloGatewayChannel;
}

export async function initiatePayment(input: InitiatePaymentInput) {
  const order = await Order.findOne({
    orderCode: input.orderCode.trim(),
    userClerkId: input.userClerkId,
  });
  if (!order) {
    throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');
  }

  const paymentEvidence = await verifyOriginalOrderPayment(order);

  // Terminal non-payable states with clear customer-safe messages
  if (order.status === 'DELIVERED' || order.status === 'COMPLETED') {
    throw AppError.conflict(
      'This order has already been paid and delivered. Open your Delivery Vault in My Orders to view it.',
      'ORDER_ALREADY_DELIVERED',
    );
  }
  if (order.status === 'CANCELLED') {
    throw AppError.unprocessable(
      'This order has been cancelled and can no longer be paid. Please place a new order.',
      'ORDER_CANCELLED',
    );
  }
  if (order.status === 'REFUNDED' || paymentEvidence.alreadyRefunded) {
    throw AppError.unprocessable(
      'This order has already been refunded and cannot be paid again. Please place a new order.',
      'ORDER_REFUNDED',
    );
  }

  // CRITICAL INVARIANT: If original customer payment already succeeded, NEVER initiate a new payment
  // or charge the customer again — even if the order is currently FAILED due to supplier fulfillment.
  if (paymentEvidence.verified) {
    let recoveredStatus: OrderStatus = order.status as OrderStatus;
    if (
      [
        'PAID',
        'FAILED',
        'SUPPLIER_FAILED',
        'MANUAL_REVIEW',
        'PAYMENT_PENDING',
        'PAYMENT_REVIEW',
      ].includes(order.status)
    ) {
      try {
        const recovered = await fulfillPaidOrder(order.orderCode, {
          allowRetryFromFailed: true,
          actor: 'system:payment_recovery',
          note: 'Existing payment already confirmed; prevented duplicate charge and retried supplier fulfillment',
        });
        recoveredStatus = recovered.status;
      } catch (err) {
        logger.warn(
          {
            orderCode: order.orderCode,
            err: err instanceof Error ? err.message : String(err),
          },
          'Automatic fulfillment recovery deferred while preventing duplicate payment',
        );
      }
    }

    const existingCompletedPayment =
      (await Payment.findOne({
        orderCode: order.orderCode,
        status: 'COMPLETED',
      }).sort({ createdAt: -1 })) ??
      (await Payment.findOne({ orderCode: order.orderCode }).sort({ createdAt: -1 }));

    const recoveryMessage =
      recoveredStatus === 'DELIVERED' || recoveredStatus === 'COMPLETED'
        ? 'Your original payment was already confirmed and your digital delivery is now ready in My Orders.'
        : recoveredStatus === 'PROCESSING'
          ? 'Your original payment is already confirmed and our supplier is currently processing your order — you were not charged again.'
          : 'Your original payment is already confirmed. We prevented a duplicate payment and preserved your order for fulfillment recovery.';

    return {
      payment: existingCompletedPayment ?? {
        paymentCode: paymentEvidence.paymentCode ?? order.paymentCode ?? order.orderCode,
        orderCode: order.orderCode,
        method: (paymentEvidence.paymentMethod ?? order.paymentMethod ?? input.method) as PaymentMethod,
        status: 'COMPLETED',
        amount: order.amount,
        currency: order.currency ?? 'USD',
        reference: paymentEvidence.reference ?? undefined,
      },
      orderStatus: recoveredStatus,
      instructions: {
        mode: 'GATEWAY_COMPLETED' as const,
        amountUsd: fromMinor(order.amount, 2),
        paymentReference: paymentEvidence.paymentCode ?? order.paymentCode ?? order.orderCode,
        message: recoveryMessage,
      },
    };
  }

  if (input.method === 'WALLET') {
    throw AppError.badRequest(
      'Wallet orders settle directly at checkout.',
      'WALLET_USE_DIRECT_CHECKOUT',
    );
  }

  // If the order previously failed at payment time BEFORE any money was collected:
  let currentOrderStatus: OrderStatus = order.status as OrderStatus;
  if (order.status === 'FAILED') {
    // Double-check any prior unconfirmed Sifalo Pay session upstream before allowing a new payment attempt
    if (
      paymentEvidence.latestPaymentMethod === 'SIFALO_PAY' &&
      paymentEvidence.paymentCode &&
      ['PENDING', 'PROCESSING'].includes(paymentEvidence.latestPaymentStatus ?? '')
    ) {
      const probe = await verifySifaloPayment({
        userClerkId: input.userClerkId,
        orderCode: order.orderCode,
        paymentCode: paymentEvidence.paymentCode,
        sid: paymentEvidence.latestPaymentSid ?? undefined,
      }).catch(() => null);

      if (probe?.status === 'COMPLETED') {
        const refreshed = await Order.findOne({ orderCode: order.orderCode });
        return {
          payment: probe.payment,
          orderStatus: refreshed?.status ?? probe.orderStatus,
          instructions: {
            mode: 'GATEWAY_COMPLETED' as const,
            amountUsd: fromMinor(probe.payment.amount, 2),
            paymentReference: probe.payment.paymentCode,
            message:
              'Your previous payment attempt was confirmed with Sifalo Pay — no additional payment is needed.',
          },
        };
      }
    }

    // Explicit, audited transition `FAILED -> PAYMENT_PENDING` (fails closed if any confirmed/active supplier order exists)
    const unlocked = await unlockFailedOrderForPaymentRetry({
      orderCode: order.orderCode,
      actor: `customer:${input.userClerkId}`,
      note: `Customer initiated payment retry (${input.method}) after prior payment attempt did not settle`,
    });
    currentOrderStatus = unlocked.status;
  }

  if (currentOrderStatus !== 'PAYMENT_PENDING' && currentOrderStatus !== 'PAYMENT_REVIEW') {
    throw AppError.unprocessable(
      'This order is not currently eligible for payment. Check My Orders for its live status.',
      'ORDER_NOT_PAYABLE',
    );
  }

  return initiatePaymentTarget({
    userClerkId: input.userClerkId,
    targetType: 'ORDER',
    targetCode: order.orderCode,
    amountMinor: order.amount,
    currency: order.currency ?? 'USD',
    descriptionName: order.productName,
    method: input.method,
    payerPhone: input.payerPhone,
    sifaloGateway: input.sifaloGateway,
    onPaymentLinked: async (paymentCode) => {
      await Order.updateOne(
        { orderCode: order.orderCode },
        { $set: { paymentMethod: input.method, paymentCode } },
      );
    },
  });
}

export async function initiateWalletTopUp(input: {
  userClerkId: string;
  amountMinor: number;
  method: TopUpPaymentMethod;
  payerPhone?: string;
  sifaloGateway?: SifaloGatewayChannel;
  idempotencyKey?: string;
}) {
  const settings = await getSettings();
  if (settings.maintenanceMode) {
    throw AppError.serviceUnavailable(
      settings.maintenanceMessage || 'Platform is temporarily in maintenance mode',
      'MAINTENANCE_MODE',
    );
  }
  return initiateCustomerWalletDeposit(input);
}

async function initiatePaymentTarget(input: {
  userClerkId: string;
  targetType: 'ORDER' | 'WALLET_TOPUP';
  targetCode: string;
  depositCode?: string;
  initialPaymentCode?: string;
  amountMinor: number;
  currency: string;
  descriptionName: string;
  method: TopUpPaymentMethod;
  payerPhone?: string;
  sifaloGateway?: SifaloGatewayChannel;
  onPaymentLinked: (paymentCode: string) => Promise<void>;
}) {
  const settings = await getSettings();

  // --- Payment Attempt Safety Guard (Cross-Method & Provider Verification) ---
  // Never allow another payment attempt while an existing payment is completed, under review,
  // processing, or unverified with the payment provider.
  const existingOrderPayments = await Payment.find({
    orderCode: input.targetCode,
    status: { $in: ['COMPLETED', 'REVIEW', 'PROCESSING', 'PENDING'] },
  }).sort({ createdAt: -1 });

  for (const existingPay of existingOrderPayments) {
    if (existingPay.status === 'COMPLETED') {
      return {
        payment: existingPay,
        instructions: {
          mode: 'GATEWAY_COMPLETED' as const,
          gateway: existingPay.sifaloGateway ?? undefined,
          sid: existingPay.providerSid ?? undefined,
          amountUsd: fromMinor(existingPay.amount, 2),
          paymentReference: existingPay.paymentCode,
          message: 'Payment has already been verified and completed for this order.',
        },
      };
    }

    if (existingPay.status === 'REVIEW') {
      throw AppError.conflict(
        'A payment submission for this order is already under verification. Please wait for confirmation before starting another payment attempt.',
        'PAYMENT_ALREADY_IN_PROGRESS',
      );
    }

    const isSameMethod = existingPay.method === input.method;
    const isExpiredPending =
      existingPay.status === 'PENDING' &&
      Boolean(existingPay.expiresAt && existingPay.expiresAt.getTime() < Date.now());

    // Verify existing Sifalo Pay attempt with provider before allowing any new attempt
    if (existingPay.method === 'SIFALO_PAY') {
      const requestedSifaloChannel: SifaloGatewayChannel = input.sifaloGateway ?? 'checkout';
      if (inFlightSifaloCharges.has(existingPay.paymentCode)) {
        if (isSameMethod) {
          return {
            payment: existingPay,
            instructions: {
              mode: 'SIFALO_WALLET_PENDING' as const,
              gateway: existingPay.sifaloGateway ?? requestedSifaloChannel,
              sid: existingPay.providerSid,
              amountUsd: fromMinor(existingPay.amount, 2),
              paymentReference: existingPay.paymentCode,
              message:
                existingPay.providerResponseMessage ||
                'Confirmation prompt is active on your phone/wallet. Approve it while SSOM monitors settlement.',
            },
          };
        }
        throw AppError.conflict(
          'A Sifalo Pay transaction for this payment is currently awaiting confirmation.',
          'PAYMENT_ALREADY_IN_PROGRESS',
        );
      }

      const needsProviderCheck =
        existingPay.status === 'PROCESSING' ||
        Boolean(existingPay.providerSid) ||
        (!isSameMethod && Boolean(existingPay.providerCheckoutUrl || existingPay.providerPrepayId)) ||
        (isSameMethod && requestedSifaloChannel !== 'checkout' && Boolean(existingPay.providerSid)) ||
        (isExpiredPending && Boolean(existingPay.providerSid));

      if (needsProviderCheck) {
        let probe: Awaited<ReturnType<typeof verifySifaloPayment>>;
        try {
          probe = await verifySifaloPayment({
            userClerkId: input.userClerkId,
            orderCode: input.targetCode,
            paymentCode: existingPay.paymentCode,
          });
        } catch (err) {
          // Never mark an unverified payment as failed/expired or permit a duplicate attempt
          logger.warn(
            {
              orderCode: input.targetCode,
              paymentCode: existingPay.paymentCode,
              err: err instanceof Error ? err.message : String(err),
            },
            'Blocked new payment attempt because existing Sifalo payment status could not be verified',
          );
          throw AppError.serviceUnavailable(
            'We could not verify your previous payment status with Sifalo Pay right now. Your earlier attempt has been kept safely pending — please check your order status before trying again.',
            'PAYMENT_STATUS_UNVERIFIED',
          );
        }

        if (probe.status === 'COMPLETED') {
          return {
            payment: probe.payment,
            instructions: {
              mode: 'GATEWAY_COMPLETED' as const,
              gateway: probe.payment.sifaloGateway ?? 'checkout',
              sid: probe.payment.providerSid,
              amountUsd: fromMinor(probe.payment.amount, 2),
              paymentReference: probe.payment.paymentCode,
              message: 'Payment has already been verified and completed for this order.',
            },
          };
        }

        if (probe.status === 'PROCESSING') {
          if (isSameMethod) {
            if (requestedSifaloChannel === 'checkout' && probe.payment.providerCheckoutUrl) {
              return {
                payment: probe.payment,
                instructions: {
                  mode: 'SIFALO_HOSTED_CHECKOUT' as const,
                  checkoutUrl: probe.payment.providerCheckoutUrl,
                  gateway: 'checkout' as const,
                  environment: sifaloClient.environment,
                  amountUsd: fromMinor(probe.payment.amount, 2),
                  paymentReference: probe.payment.paymentCode,
                  steps: [
                    'Proceed to Sifalo Pay official encrypted checkout.',
                    'Choose Visa/Mastercard, Waafi (EVC Plus / ZAAD / SAHAL), eDahab, or Premier Wallet.',
                    'Once payment succeeds, Sifalo redirects you back to SSoma for automatic server-side verification.',
                  ],
                },
              };
            }
            return {
              payment: probe.payment,
              instructions: {
                mode: 'SIFALO_WALLET_PENDING' as const,
                gateway: probe.payment.sifaloGateway ?? requestedSifaloChannel,
                sid: probe.payment.providerSid,
                amountUsd: fromMinor(probe.payment.amount, 2),
                paymentReference: probe.payment.paymentCode,
                message:
                  probe.payment.providerResponseMessage ||
                  'Payment is still processing with Sifalo Pay. Approve the prompt on your phone, then verify status before retrying.',
              },
            };
          }
          throw AppError.conflict(
            'A Sifalo Pay transaction for this order is still processing. Please wait for provider confirmation before trying another payment method.',
            'PAYMENT_ALREADY_IN_PROGRESS',
          );
        }
      }
    }

    // Verify existing Binance Pay attempt before allowing a switch to another method
    if (
      existingPay.method === 'BINANCE' &&
      existingPay.binanceMode === 'BINANCE_PAY' &&
      !isSameMethod &&
      binanceClient.isBinancePayConfigured
    ) {
      let queried: Awaited<ReturnType<typeof binanceClient.queryBinancePayOrder>>;
      try {
        queried = await binanceClient.queryBinancePayOrder(existingPay.paymentCode);
      } catch (err) {
        logger.warn(
          {
            orderCode: input.targetCode,
            paymentCode: existingPay.paymentCode,
            err: err instanceof Error ? err.message : String(err),
          },
          'Blocked new payment attempt because existing Binance Pay status could not be verified',
        );
        throw AppError.serviceUnavailable(
          'We could not verify your existing Binance Pay session right now. Please check your order status before starting another payment attempt.',
          'PAYMENT_STATUS_UNVERIFIED',
        );
      }
      if (queried.paid && queried.transactionId && queried.amountMinor !== undefined) {
        const finalized = await finalizeVerifiedPayment({
          paymentCode: existingPay.paymentCode,
          providerReference: queried.transactionId,
          verifiedAmountMinor: queried.amountMinor,
          verifiedCurrency: queried.currency ?? 'USDT',
          verificationSource: 'PROVIDER_API',
          verifiedBy: 'binance_pay_api',
        });
        return {
          payment: finalized,
          instructions: {
            mode: 'GATEWAY_COMPLETED' as const,
            amountUsd: fromMinor(finalized.amount, 2),
            paymentReference: finalized.paymentCode,
            message: 'Payment has already been verified and completed via Binance Pay.',
          },
        };
      }
    }

    // Verify existing EVC Plus gateway attempt before allowing a switch to another method
    if (
      existingPay.method === 'EVC_PLUS' &&
      !isSameMethod &&
      evcClient.isGatewayConfigured
    ) {
      let gw: Awaited<ReturnType<typeof evcClient.verifyGatewayTransaction>>;
      try {
        gw = await evcClient.verifyGatewayTransaction(existingPay.paymentCode);
      } catch (err) {
        logger.warn(
          {
            orderCode: input.targetCode,
            paymentCode: existingPay.paymentCode,
            err: err instanceof Error ? err.message : String(err),
          },
          'Blocked new payment attempt because existing EVC Plus gateway status could not be verified',
        );
        throw AppError.serviceUnavailable(
          'We could not verify your existing EVC Plus payment status right now. Please check your order status before trying another payment method.',
          'PAYMENT_STATUS_UNVERIFIED',
        );
      }
      if (gw.verified && gw.providerReference && gw.amountMinor !== undefined) {
        const finalized = await finalizeVerifiedPayment({
          paymentCode: existingPay.paymentCode,
          providerReference: gw.providerReference,
          verifiedAmountMinor: gw.amountMinor,
          verifiedCurrency: gw.currency ?? 'USD',
          verificationSource: 'PROVIDER_API',
          verifiedBy: 'evc_gateway_api',
        });
        return {
          payment: finalized,
          instructions: {
            mode: 'GATEWAY_COMPLETED' as const,
            amountUsd: fromMinor(finalized.amount, 2),
            paymentReference: finalized.paymentCode,
            message: 'Payment has already been verified and completed via EVC Plus.',
          },
        };
      }
    }
  }

  // --- Method 0: Sifalo Pay (Hosted Checkout & e-Wallet API) ----------------
  if (input.method === 'SIFALO_PAY') {
    const channel: SifaloGatewayChannel = input.sifaloGateway ?? 'checkout';
    if (!sifaloClient.isConfigured) {
      throw AppError.serviceUnavailable(
        'Sifalo Pay API credentials (SIFALO_API_USER and SIFALO_API_KEY) are not configured on the backend.',
        'SIFALO_UNCONFIGURED',
      );
    }

    let normalizedWalletAccount: string | undefined;
    if (channel !== 'checkout') {
      if (!input.payerPhone?.trim()) {
        throw AppError.badRequest(
          'Enter your wallet phone number or Premier Wallet account to initiate direct Sifalo wallet payment.',
          'MISSING_SIFALO_ACCOUNT',
        );
      }
      normalizedWalletAccount = sifaloClient.normalizeWalletAccount(input.payerPhone, channel);
    }

    let payment: PaymentDoc | null = await Payment.findOne({
      orderCode: input.targetCode,
      method: 'SIFALO_PAY',
      status: { $in: ['PENDING', 'PROCESSING', 'REVIEW', 'COMPLETED'] },
    }).sort({ createdAt: -1 });

    // Expire stale pending session cleanly unless Sifalo reports it completed or verification is unavailable
    if (
      payment &&
      payment.status === 'PENDING' &&
      payment.expiresAt &&
      payment.expiresAt.getTime() < Date.now()
    ) {
      if (payment.providerSid) {
        let probe: Awaited<ReturnType<typeof verifySifaloPayment>>;
        try {
          probe = await verifySifaloPayment({
            userClerkId: input.userClerkId,
            orderCode: input.targetCode,
            paymentCode: payment.paymentCode,
          });
        } catch {
          throw AppError.serviceUnavailable(
            'Unable to verify the expired Sifalo Pay session right now. Your payment has been kept safely pending — please try again shortly.',
            'PAYMENT_STATUS_UNVERIFIED',
          );
        }
        if (probe.status === 'COMPLETED' || probe.status === 'PROCESSING') {
          payment = probe.payment;
        }
      }
      if (payment && payment.status === 'PENDING') {
        payment.status = 'EXPIRED';
        await payment.save();
        payment = null;
      }
    }

    if (!payment) {
      // Requirement 6: Prevent initiating another direct mobile-money charge while a previous
      // Sifalo e-Wallet charge for this customer/phone is actively unresolved.
      if (channel !== 'checkout') {
        const recentOrderCharges = await Payment.find({
          userClerkId: input.userClerkId,
          method: 'SIFALO_PAY',
          sifaloGateway: { $in: ['waafi', 'edahab', 'pbwallet'] },
          status: 'PROCESSING',
          createdAt: { $gte: new Date(Date.now() - 15 * 60_000) },
        })
          .sort({ createdAt: -1 })
          .limit(3);

        for (const prevPay of recentOrderCharges) {
          if (inFlightSifaloCharges.has(prevPay.paymentCode)) {
            throw AppError.conflict(
              `A Sifalo Pay mobile approval prompt is already active on your phone (${prevPay.paymentCode}). Please complete or verify it before starting another charge.`,
              'SIFALO_CHARGE_ALREADY_PENDING',
            );
          }
          try {
            const check = await verifySifaloPayment({
              isAdmin: true,
              orderCode: prevPay.orderCode,
              paymentCode: prevPay.paymentCode,
            });
            if (check.status === 'COMPLETED' || check.status === 'FAILED') {
              continue;
            }
            if (check.providerCode === '603') {
              throw AppError.conflict(
                `Previous Sifalo Pay payment (${prevPay.paymentCode}) is still awaiting mobile approval (code 603). Approve or cancel it before starting a new charge.`,
                'SIFALO_CHARGE_ALREADY_PENDING',
              );
            }
            prevPay.status = 'EXPIRED';
            await prevPay.save();
          } catch (err) {
            if (err instanceof AppError && err.code === 'SIFALO_CHARGE_ALREADY_PENDING') {
              throw err;
            }
          }
        }
      }

      const priorAttemptCount = await Payment.countDocuments({
        orderCode: input.targetCode,
        method: 'SIFALO_PAY',
      });
      const attemptKey = `pay_init:${input.targetCode}:SIFALO_PAY:${priorAttemptCount}`;
      const paymentCode =
        priorAttemptCount === 0 && input.initialPaymentCode
          ? input.initialPaymentCode
          : generatePaymentCode('SIF');
      try {
        payment = await Payment.create({
          paymentCode,
          purpose: input.targetType,
          orderCode: input.targetCode,
          ...(input.depositCode ? { depositCode: input.depositCode } : {}),
          userClerkId: input.userClerkId,
          method: 'SIFALO_PAY',
          sifaloGateway: channel,
          status: 'PENDING',
          idempotencyKey: attemptKey,
          amount: input.amountMinor,
          currency: input.currency,
          ...(normalizedWalletAccount ? { payerPhone: normalizedWalletAccount } : {}),
          expiresAt: new Date(Date.now() + 45 * 60_000),
        });
      } catch (err: unknown) {
        if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
          payment = await Payment.findOne({ idempotencyKey: attemptKey });
        } else {
          throw err;
        }
      }
      if (!payment) {
        throw AppError.conflict('Concurrent payment initiation in progress; please retry shortly.');
      }
      await input.onPaymentLinked(payment.paymentCode);
    }

    if (payment.status === 'COMPLETED') {
      return {
        payment,
        instructions: {
          mode: 'GATEWAY_COMPLETED' as const,
          gateway: payment.sifaloGateway ?? channel,
          sid: payment.providerSid,
          amountUsd: fromMinor(payment.amount, 2),
          paymentReference: payment.paymentCode,
          message: 'Payment has already been verified and completed for this order.',
        },
      };
    }

    if (payment.status === 'PROCESSING') {
      return {
        payment,
        instructions: {
          mode: 'SIFALO_WALLET_PENDING' as const,
          gateway: payment.sifaloGateway ?? channel,
          sid: payment.providerSid,
          amountUsd: fromMinor(payment.amount, 2),
          paymentReference: payment.paymentCode,
          message:
            payment.providerResponseMessage ||
            'Payment is processing. Approve the prompt on your phone, then click Verify Payment Status.',
        },
      };
    }

    if (channel === 'checkout') {
      if (!payment.providerCheckoutUrl) {
        let session;
        try {
          session = await sifaloClient.createHostedCheckoutSession({
            paymentCode: payment.paymentCode,
            orderCode: input.targetCode,
            amountMinor: payment.amount,
            currency: payment.currency ?? 'USD',
          });
        } catch (err) {
          // If checkout initialization failed/timed out ambiguously, probe verify.php before surfacing error
          if (err instanceof AppError && err.code === 'SIFALO_GATEWAY_UNAVAILABLE') {
            try {
              const probe = await sifaloClient.verifyTransaction({ orderId: payment.paymentCode });
              if (probe.status === 'PAID') {
                const recovered = await applySifaloStatusTransition({
                  payment,
                  status: 'PAID',
                  sid: probe.sid || undefined,
                  orderIdFromProvider: probe.orderId,
                  verifiedAmountMinor: probe.amountMajor ? toMinor(probe.amountMajor, 2) : -1,
                  verifiedCurrency: probe.currency ?? 'USD',
                  paymentType: probe.paymentType,
                  account: probe.account,
                  codeStr: probe.code ? String(probe.code) : '601',
                  responseMessage: probe.responseMessage,
                  verificationSource: 'PROVIDER_API',
                  verifiedBy: `sifalo_verify:${input.userClerkId}`,
                });
                return {
                  payment: recovered,
                  instructions: {
                    mode: 'GATEWAY_COMPLETED' as const,
                    gateway: 'checkout',
                    sid: recovered.providerSid,
                    amountUsd: fromMinor(recovered.amount, 2),
                    paymentReference: recovered.paymentCode,
                    message: 'Payment was verified and completed via Sifalo Pay.',
                  },
                };
              }
            } catch {
              // Keep payment cleanly PENDING without failing so customer can retry safely
            }
          }
          throw err;
        }
        payment.sifaloGateway = 'checkout';
        payment.providerPrepayId = session.key;
        payment.providerCheckoutUrl = session.checkoutUrl;
        await payment.save();

        await recordAudit({
          actor: `customer:${input.userClerkId}`,
          action: 'payment.sifalo_checkout_initiated',
          entityType: 'Payment',
          entityId: payment.paymentCode,
          meta: {
            orderCode: input.targetCode,
            purpose: input.targetType,
            amountMinor: payment.amount,
            environment: session.environment,
          },
        });
      }

      return {
        payment,
        instructions: {
          mode: 'SIFALO_HOSTED_CHECKOUT' as const,
          checkoutUrl: payment.providerCheckoutUrl,
          gateway: 'checkout' as const,
          environment: sifaloClient.environment,
          amountUsd: fromMinor(payment.amount, 2),
          paymentReference: payment.paymentCode,
          steps: [
            'Proceed to Sifalo Pay official encrypted checkout.',
            'Choose Visa/Mastercard, Waafi (EVC Plus / ZAAD / SAHAL), eDahab, or Premier Wallet.',
            'Once payment succeeds, Sifalo redirects you back to SSoma for automatic server-side verification.',
          ],
        },
      };
    }

    // Direct e-Wallet API flow (`waafi` | `edahab` | `pbwallet`):
    // Persist PROCESSING state FIRST and dispatch Sifalo call without blocking the HTTP response
    // past a short 4s grace window, preventing browser/proxy premature timeouts while the user
    // authorizes the mobile USSD prompt on their phone.
    if (!normalizedWalletAccount) {
      throw AppError.badRequest('Wallet phone number or account is required', 'MISSING_SIFALO_ACCOUNT');
    }

    if (payment.status === 'PENDING') {
      payment.status = 'PROCESSING';
      payment.sifaloGateway = channel;
      payment.payerPhone = normalizedWalletAccount;
      payment.providerResponseMessage =
        'Confirmation prompt dispatched to your phone/wallet. Approve it while SSOM monitors settlement.';
      await payment.save();
      if (input.targetType === 'WALLET_TOPUP') {
        await syncWalletDepositStatusFromPayment({
          payment,
          status: 'PROCESSING',
        });
      }
    }

    let dispatchPromise = inFlightSifaloCharges.get(payment.paymentCode);
    if (!dispatchPromise) {
      const payCode = payment.paymentCode;
      const targetAmountMinor = payment.amount;
      const targetCurrency = payment.currency ?? 'USD';
      const accountCopy = normalizedWalletAccount;
      dispatchPromise = (async () => {
        try {
          const charge = await sifaloClient.chargeWallet({
            account: accountCopy,
            gateway: channel,
            paymentCode: payCode,
            amountMinor: targetAmountMinor,
            currency: targetCurrency,
          });
          await Payment.updateOne(
            { paymentCode: payCode },
            {
              $set: {
                lastHttpStatus: charge.httpStatus,
                diagnosticCategory: charge.sanitizedProvider.category,
                ...(charge.sid ? { providerSid: charge.sid } : {}),
              },
              $push: {
                diagnosticEvents: {
                  $each: [
                    {
                      at: new Date(),
                      source: 'GATEWAY_CHARGE',
                      httpStatus: charge.httpStatus,
                      durationMs: charge.durationMs,
                      providerCode: charge.code,
                      providerStatus: charge.sanitizedProvider.status ?? charge.status.toLowerCase(),
                      category: charge.sanitizedProvider.category,
                      sid: charge.sid,
                      orderId: payCode,
                      paymentType: charge.sanitizedProvider.paymentType ?? channel.toUpperCase(),
                      maskedAccount: maskSifaloAccount(accountCopy) ?? undefined,
                      amount: fromMinor(targetAmountMinor, 2),
                      currency: targetCurrency,
                      message: charge.responseMessage,
                    },
                  ],
                  $slice: -25,
                },
              },
            },
          ).catch(() => undefined);

          const fresh = await Payment.findOne({ paymentCode: payCode });
          if (fresh && fresh.status !== 'COMPLETED') {
            if (charge.status === 'UNCERTAIN' || charge.status === 'FAILED') {
              try {
                const v = await sifaloClient.verifyTransaction(
                  charge.sid ? { sid: charge.sid } : { orderId: payCode },
                );
                if (v.status === 'PAID') {
                  await applySifaloStatusTransition({
                    payment: fresh,
                    status: 'PAID',
                    sid: v.sid || charge.sid,
                    orderIdFromProvider: v.orderId,
                    verifiedAmountMinor: v.amountMajor ? toMinor(v.amountMajor, 2) : -1,
                    verifiedCurrency: v.currency ?? targetCurrency,
                    paymentType: v.paymentType ?? channel.toUpperCase(),
                    account: v.account ?? accountCopy,
                    codeStr: String(v.code || 601),
                    responseMessage: v.responseMessage,
                    verificationSource: 'PROVIDER_API',
                    verifiedBy: `sifalo_verify:${channel}`,
                  });
                  return;
                }
                if (v.status === 'PROCESSING' || (charge.status === 'UNCERTAIN' && v.status !== 'FAILED')) {
                  await applySifaloStatusTransition({
                    payment: fresh,
                    status: 'PROCESSING',
                    sid: v.sid || charge.sid,
                    orderIdFromProvider: v.orderId,
                    verifiedCurrency: v.currency ?? targetCurrency,
                    paymentType: v.paymentType ?? channel.toUpperCase(),
                    account: v.account ?? accountCopy,
                    codeStr: v.code && !v.notFoundYet ? String(v.code) : '603',
                    responseMessage: v.notFoundYet
                      ? 'Awaiting final Sifalo Pay settlement confirmation.'
                      : v.responseMessage,
                    verificationSource: 'PROVIDER_API',
                    verifiedBy: `sifalo_verify:${channel}`,
                  });
                  return;
                }
              } catch {
                if (charge.status === 'UNCERTAIN') {
                  return;
                }
              }
            }

            await applySifaloStatusTransition({
              payment: fresh,
              status: charge.status === 'UNCERTAIN' ? 'PROCESSING' : charge.status,
              sid: charge.sid,
              verifiedAmountMinor: charge.status === 'PAID' ? targetAmountMinor : undefined,
              verifiedCurrency: targetCurrency,
              paymentType: channel.toUpperCase(),
              account: accountCopy,
              codeStr: charge.code,
              responseMessage: charge.responseMessage,
              verificationSource: 'PROVIDER_API',
              verifiedBy: `sifalo_gateway:${channel}`,
            });
          }
        } catch (err) {
          // NEVER mark unpaid transactions FAILED due to upstream/socket timeout!
          logger.warn(
            {
              paymentCode: payCode,
              gateway: channel,
              err: err instanceof Error ? err.message : String(err),
            },
            'Sifalo e-Wallet charge request ended without response; keeping PROCESSING for webhook/verify reconciliation',
          );
          try {
            const probe = await sifaloClient.verifyTransaction({ orderId: payCode });
            const fresh = await Payment.findOne({ paymentCode: payCode });
            if (fresh && fresh.status !== 'COMPLETED') {
              await applySifaloStatusTransition({
                payment: fresh,
                status: probe.status === 'PENDING' ? 'PROCESSING' : probe.status,
                sid: probe.sid || undefined,
                orderIdFromProvider: probe.orderId,
                verifiedAmountMinor: probe.amountMajor ? toMinor(probe.amountMajor, 2) : undefined,
                verifiedCurrency: probe.currency ?? targetCurrency,
                paymentType: probe.paymentType ?? channel.toUpperCase(),
                account: probe.account ?? accountCopy,
                codeStr: probe.code ? String(probe.code) : undefined,
                responseMessage: probe.responseMessage,
                verificationSource: 'PROVIDER_API',
                verifiedBy: `sifalo_gateway:${channel}`,
              });
            }
          } catch {
            // Keep PROCESSING safely until webhook or customer/admin verify succeeds
          }
        }
      })().finally(() => {
        inFlightSifaloCharges.delete(payCode);
      });
      inFlightSifaloCharges.set(payCode, dispatchPromise);
    }

    const raceOutcome = await Promise.race<'settled' | 'grace_elapsed'>([
      dispatchPromise.then(() => 'settled' as const),
      new Promise<'grace_elapsed'>((resolve) => {
        const timer = setTimeout(() => resolve('grace_elapsed'), SIFALO_WALLET_INLINE_GRACE_MS);
        timer.unref?.();
      }),
    ]);

    const updated =
      (raceOutcome === 'settled'
        ? await Payment.findOne({ paymentCode: payment.paymentCode })
        : payment) ?? payment;

    if (updated.status === 'COMPLETED') {
      return {
        payment: updated,
        instructions: {
          mode: 'GATEWAY_COMPLETED' as const,
          gateway: channel,
          sid: updated.providerSid,
          amountUsd: fromMinor(updated.amount, 2),
          paymentReference: updated.paymentCode,
          message:
            updated.providerResponseMessage ||
            'Payment verified and confirmed via Sifalo Pay.',
        },
      };
    }

    if (updated.status === 'FAILED') {
      return {
        payment: updated,
        instructions: {
          mode: 'SIFALO_FAILED' as const,
          gateway: channel,
          sid: updated.providerSid,
          code: updated.providerResponseCode,
          amountUsd: fromMinor(updated.amount, 2),
          paymentReference: updated.paymentCode,
          message: updated.providerResponseMessage || 'Sifalo Pay declined this transaction.',
        },
      };
    }

    return {
      payment: updated,
      instructions: {
        mode: 'SIFALO_WALLET_PENDING' as const,
        gateway: channel,
        sid: updated.providerSid,
        code: updated.providerResponseCode,
        amountUsd: fromMinor(updated.amount, 2),
        paymentReference: updated.paymentCode,
        message:
          updated.providerResponseMessage ||
          'Confirmation prompt sent to your phone/wallet. Approve it, then SSOM will verify your payment status automatically.',
        steps: [
          'Check your mobile phone for the USSD/wallet PIN confirmation prompt.',
          'Approve the exact SSoma payment amount.',
          'Keep this screen open — SSOM checks confirmation automatically every few seconds.',
        ],
      },
    };
  }

  let payment = await Payment.findOne({
    orderCode: input.targetCode,
    method: input.method,
    status: { $in: ['PENDING', 'PROCESSING', 'REVIEW', 'COMPLETED'] },
  }).sort({ createdAt: -1 });

  const binanceMode =
    input.method === 'BINANCE'
      ? binanceClient.isBinancePayConfigured
        ? 'BINANCE_PAY'
        : 'USDT_WALLET'
      : undefined;

  const usdtNetwork: UsdtNetwork =
    (settings.usdtNetwork as UsdtNetwork | undefined) || env.BINANCE_USDT_NETWORK;
  const usdtRecipient = settings.usdtWalletAddress || env.BINANCE_USDT_WALLET;

  if (!payment) {
    const priorAttemptCount = await Payment.countDocuments({
      orderCode: input.targetCode,
      method: input.method,
    });
    const idempotencyKey =
      priorAttemptCount === 0
        ? `pay_init:${input.targetCode}:${input.method}`
        : `pay_init:${input.targetCode}:${input.method}:${priorAttemptCount}`;
    const prefix = input.method === 'EVC_PLUS' ? 'EVC' : 'BIN';
    const paymentCode =
      priorAttemptCount === 0 && input.initialPaymentCode
        ? input.initialPaymentCode
        : generatePaymentCode(prefix);
    try {
      payment = await Payment.create({
        paymentCode,
        purpose: input.targetType,
        orderCode: input.targetCode,
        ...(input.depositCode ? { depositCode: input.depositCode } : {}),
        userClerkId: input.userClerkId,
        method: input.method,
        binanceMode,
        status: 'PENDING',
        idempotencyKey,
        amount: input.amountMinor,
        currency: input.currency,
        ...(input.method === 'BINANCE' && binanceMode === 'USDT_WALLET'
          ? {
              network: usdtNetwork,
              token: 'USDT',
              recipient: usdtRecipient,
            }
          : {}),
        expiresAt: new Date(Date.now() + 45 * 60_000),
      });
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
        payment = await Payment.findOne({ idempotencyKey });
      } else {
        throw err;
      }
    }
    if (!payment) {
      throw AppError.conflict('Concurrent payment initiation in progress; please retry shortly.');
    }

    await input.onPaymentLinked(payment.paymentCode);
  }

  // --- Method 1: EVC Plus ---------------------------------------------------
  if (input.method === 'EVC_PLUS') {
    if (evcClient.isGatewayConfigured && input.payerPhone) {
      const normalizedPhone = evcClient.normalizeSomaliPhone(input.payerPhone);
      payment.payerPhone = normalizedPhone;
      await payment.save();

      const gwResult = await evcClient.initiateGatewayPayment({
        paymentCode: payment.paymentCode,
        orderCode: input.targetCode,
        amountMinor: payment.amount,
        currency: payment.currency ?? 'USD',
        payerPhone: normalizedPhone,
      });

      if (gwResult.status === 'COMPLETED' && gwResult.providerReference) {
        const completed = await finalizeVerifiedPayment({
          paymentCode: payment.paymentCode,
          providerReference: gwResult.providerReference,
          verifiedAmountMinor: payment.amount,
          verifiedCurrency: payment.currency ?? 'USD',
          verificationSource: 'PROVIDER_API',
          verifiedBy: 'evc_gateway',
        });
        return {
          payment: completed,
          instructions: {
            mode: 'GATEWAY_COMPLETED',
            message: gwResult.message,
          },
        };
      }

      return {
        payment,
        instructions: {
          mode: 'GATEWAY_PENDING',
          message: gwResult.message,
          paymentReference: payment.paymentCode,
        },
      };
    }

    const displayTemplate =
      settings.evcDisplayNumber || env.EVC_DISPLAY_NUMBER || '*712*MERCHANT*AMOUNT#';
    return {
      payment,
      instructions: evcClient.buildManualInstructions({
        paymentCode: payment.paymentCode,
        amountMinor: payment.amount,
        displayTemplate,
      }),
    };
  }

  // --- Method 2: Binance (Explicitly separated BINANCE_PAY vs USDT_WALLET) ---
  if (binanceMode === 'BINANCE_PAY') {
    if (!payment.providerCheckoutUrl) {
      const bp = await binanceClient.createBinancePayOrder({
        merchantTradeNo: payment.paymentCode,
        amountMinor: payment.amount,
        productName: input.descriptionName,
        orderCode: input.targetCode,
      });
      payment.providerPrepayId = bp.prepayId;
      payment.providerCheckoutUrl = bp.checkoutUrl;
      await payment.save();
    }

    return {
      payment,
      instructions: {
        mode: 'BINANCE_PAY' as const,
        checkoutUrl: payment.providerCheckoutUrl,
        prepayId: payment.providerPrepayId,
        amountUsd: fromMinor(payment.amount, 2),
        paymentReference: payment.paymentCode,
        steps: [
          'Open the official Binance Pay checkout link or scan QR inside the Binance App.',
          `Confirm payment of $${fromMinor(payment.amount, 2)} USDT to SSoma.`,
          'Once paid, click Verify Payment Status (or wait for automatic webhook confirmation).',
        ],
      },
    };
  }

  // Explicit USDT_WALLET mode
  const contractInfo = OFFICIAL_USDT_CONTRACTS[usdtNetwork];
  return {
    payment,
    instructions: {
      mode: 'USDT_WALLET' as const,
      network: usdtNetwork,
      token: 'USDT',
      tokenContract: contractInfo.contract,
      recipientWallet:
        usdtRecipient || 'UNCONFIGURED_SET_BINANCE_USDT_WALLET_IN_ENV',
      walletConfigured: Boolean(usdtRecipient),
      automatedVerificationEnabled: binanceClient.isUsdtRpcConfigured,
      amountUsdt: fromMinor(payment.amount, 2),
      paymentReference: payment.paymentCode,
      steps: [
        `Send strictly USDT on the ${usdtNetwork} network (Contract: ${contractInfo.contract}). Sending on any other network will result in permanent loss of funds.`,
        `Send at least ${fromMinor(payment.amount, 2)} USDT (after exchange withdrawal fees) to the SSoma ${usdtNetwork} wallet address.`,
        'Paste the confirmed blockchain transaction hash (TxID) below — screenshots are never accepted as proof of payment.',
      ],
    },
  };
}

export interface SubmitPaymentClaimInput {
  userClerkId: string;
  orderCode: string;
  reference?: string;
  payerPhone?: string;
  txHash?: string;
  network?: UsdtNetwork;
  sid?: string;
  proofNote?: string;
  proofUrl?: string;
}

export async function submitWalletTopUpClaim(input: {
  userClerkId: string;
  depositCode: string;
  reference?: string;
  payerPhone?: string;
  txHash?: string;
  network?: UsdtNetwork;
  sid?: string;
  proofNote?: string;
  proofUrl?: string;
}) {
  return submitCustomerWalletDepositClaim(input);
}

/**
 * Handles customer payment verification / reference submission.
 *
 * SECURITY INVARIANT:
 * A customer-submitted reference or screenshot proof NEVER marks an order `PAID` or credits a wallet on its own!
 * - If automated provider/RPC verification is configured and proves payment server-side,
 *   the payment is marked `COMPLETED` with `verificationSource: 'PROVIDER_API'`.
 * - Otherwise, the reference is atomically reserved (preventing duplicate/replayed hashes)
 *   and placed in `REVIEW` for explicit Admin approval.
 */
export async function submitCustomerPaymentClaim(input: SubmitPaymentClaimInput) {
  const order = await Order.findOne({
    orderCode: input.orderCode.trim(),
    userClerkId: input.userClerkId,
  });
  if (!order) throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');

  const payment = await Payment.findOne({
    orderCode: order.orderCode,
    userClerkId: input.userClerkId,
  }).sort({ createdAt: -1 });

  if (!payment) {
    throw AppError.badRequest(
      'Initiate a payment method before submitting verification details',
      'PAYMENT_NOT_INITIATED',
    );
  }

  return submitPaymentClaimForTarget({
    userClerkId: input.userClerkId,
    targetType: 'ORDER',
    targetCode: order.orderCode,
    payment,
    reference: input.reference,
    payerPhone: input.payerPhone,
    txHash: input.txHash,
    network: input.network,
    sid: input.sid,
    proofNote: input.proofNote,
    proofUrl: input.proofUrl,
  });
}

async function submitPaymentClaimForTarget(input: {
  userClerkId: string;
  targetType: 'ORDER' | 'WALLET_TOPUP';
  targetCode: string;
  payment: PaymentDoc;
  reference?: string;
  payerPhone?: string;
  txHash?: string;
  network?: UsdtNetwork;
  sid?: string;
  proofNote?: string;
  proofUrl?: string;
}) {
  const { payment } = input;

  if (payment.status === 'COMPLETED') {
    return { payment, autoVerified: true, status: 'COMPLETED' as const };
  }

  // 0. Sifalo Pay server-side verification (always check provider before expiring an unverified session)
  if (payment.method === 'SIFALO_PAY') {
    const res = await verifySifaloPayment({
      userClerkId: input.userClerkId,
      orderCode: input.targetCode,
      paymentCode: payment.paymentCode,
      sid: input.sid || input.reference,
    });
    return {
      payment: res.payment,
      autoVerified: res.status === 'COMPLETED',
      status: res.status,
    };
  }

  if (payment.expiresAt && payment.expiresAt.getTime() < Date.now() && payment.status === 'PENDING') {
    payment.status = 'EXPIRED';
    await payment.save();
    if (input.targetType === 'WALLET_TOPUP') {
      await syncWalletDepositStatusFromPayment({ payment, status: 'EXPIRED' });
    }
    throw AppError.unprocessable(
      'Payment window has expired. Please start a new payment request.',
      'PAYMENT_EXPIRED',
    );
  }

  // 1. Binance Pay live server-side status check
  if (payment.method === 'BINANCE' && payment.binanceMode === 'BINANCE_PAY') {
    if (binanceClient.isBinancePayConfigured) {
      const queried = await binanceClient.queryBinancePayOrder(payment.paymentCode);
      if (queried.paid && queried.transactionId && queried.amountMinor !== undefined) {
        const finalized = await finalizeVerifiedPayment({
          paymentCode: payment.paymentCode,
          providerReference: queried.transactionId,
          verifiedAmountMinor: queried.amountMinor,
          verifiedCurrency: queried.currency ?? 'USDT',
          verificationSource: 'PROVIDER_API',
          verifiedBy: 'binance_pay_api',
        });
        return { payment: finalized, autoVerified: true, status: 'COMPLETED' as const };
      }
    }
    throw AppError.unprocessable(
      'Binance Pay has not yet confirmed payment yet.',
      'PAYMENT_NOT_CONFIRMED_YET',
    );
  }

  // 2. EVC Plus live gateway verification or manual reference claim
  if (payment.method === 'EVC_PLUS') {
    if (evcClient.isGatewayConfigured) {
      const gw = await evcClient.verifyGatewayTransaction(payment.paymentCode);
      if (gw.verified && gw.providerReference && gw.amountMinor !== undefined) {
        const finalized = await finalizeVerifiedPayment({
          paymentCode: payment.paymentCode,
          providerReference: gw.providerReference,
          verifiedAmountMinor: gw.amountMinor,
          verifiedCurrency: gw.currency ?? 'USD',
          verificationSource: 'PROVIDER_API',
          verifiedBy: 'evc_gateway_api',
        });
        return { payment: finalized, autoVerified: true, status: 'COMPLETED' as const };
      }
    }

    const rawRef = input.reference?.trim();
    if (!rawRef || rawRef.length < 4) {
      throw AppError.badRequest(
        'A valid EVC Plus transaction reference ID is required',
        'MISSING_EVC_REFERENCE',
      );
    }
    const normalizedPhone = input.payerPhone
      ? evcClient.normalizeSomaliPhone(input.payerPhone)
      : payment.payerPhone;

    await assertReferenceNotReused('EVC_PLUS', rawRef, payment.paymentCode);

    const claimObj = {
      reference: rawRef,
      payerPhone: normalizedPhone ?? undefined,
      proofNote: input.proofNote?.slice(0, 300),
      ...(input.proofUrl?.trim() ? { proofUrl: input.proofUrl.trim().slice(0, 500) } : {}),
      submittedAt: new Date(),
    };

    payment.reference = rawRef;
    payment.payerPhone = normalizedPhone;
    payment.status = 'REVIEW';
    payment.customerClaim = claimObj;
    await payment.save();

    if (input.targetType === 'WALLET_TOPUP') {
      await syncWalletDepositStatusFromPayment({
        payment,
        status: 'REVIEW',
        providerReference: rawRef,
        customerClaim: claimObj,
      });
    } else {
      await transitionOrderStatus({
        orderCode: input.targetCode,
        to: 'PAYMENT_REVIEW',
        actor: `customer:${input.userClerkId}`,
        note: 'Customer submitted EVC Plus transaction reference for administrator verification',
      });
    }

    await notifyPaymentUnderReview(
      input.targetCode,
      input.userClerkId,
      'EVC_PLUS',
      payment.paymentCode,
      input.targetType,
    );
    return { payment, autoVerified: false, status: 'REVIEW' as const };
  }

  // 3. Binance USDT Wallet On-Chain Verification or Controlled Manual Review
  const network = (payment.network as UsdtNetwork | undefined) || input.network || env.BINANCE_USDT_NETWORK;
  const rawTxHash = (input.txHash || input.reference || '').trim();
  if (!rawTxHash) {
    throw AppError.badRequest(
      `Blockchain transaction hash (TxID) is required for ${network} USDT verification`,
      'MISSING_TX_HASH',
    );
  }

  const normalizedHash = binanceClient.validateTxHashFormat(rawTxHash, network);
  await assertReferenceNotReused('BINANCE', normalizedHash, payment.paymentCode);

  const settings = await getSettings();
  const expectedWallet = payment.recipient || settings.usdtWalletAddress || env.BINANCE_USDT_WALLET;

  if (binanceClient.isUsdtRpcConfigured && expectedWallet) {
    const chainCheck = await binanceClient.verifyOnChainUsdtTransfer({
      txHash: normalizedHash,
      network,
      expectedRecipient: expectedWallet,
      expectedAmountMinor: payment.amount,
    });

    if (chainCheck.verified && chainCheck.amountMinor !== undefined) {
      const finalized = await finalizeVerifiedPayment({
        paymentCode: payment.paymentCode,
        providerReference: normalizedHash,
        verifiedAmountMinor: chainCheck.amountMinor,
        verifiedCurrency: 'USDT',
        verificationSource: 'PROVIDER_API',
        verifiedBy: `onchain_rpc:${network}`,
      });
      return { payment: finalized, autoVerified: true, status: 'COMPLETED' as const };
    }

    if (
      chainCheck.reason?.includes('mismatch') ||
      chainCheck.reason?.includes('Insufficient')
    ) {
      throw AppError.unprocessable(chainCheck.reason, 'ONCHAIN_VERIFICATION_REJECTED');
    }
  }

  // Fallback to explicit Admin Review when RPC indexer is unconfigured or tx still indexing
  const claimObj = {
    reference: normalizedHash,
    txHash: normalizedHash,
    network,
    proofNote: input.proofNote?.slice(0, 300),
    ...(input.proofUrl?.trim() ? { proofUrl: input.proofUrl.trim().slice(0, 500) } : {}),
    submittedAt: new Date(),
  };

  payment.reference = normalizedHash;
  payment.network = network;
  payment.status = 'REVIEW';
  payment.customerClaim = claimObj;
  await payment.save();

  if (input.targetType === 'WALLET_TOPUP') {
    await syncWalletDepositStatusFromPayment({
      payment,
      status: 'REVIEW',
      providerReference: normalizedHash,
      customerClaim: claimObj,
    });
  } else {
    await transitionOrderStatus({
      orderCode: input.targetCode,
      to: 'PAYMENT_REVIEW',
      actor: `customer:${input.userClerkId}`,
      note: `Customer submitted ${network} USDT txHash for verification`,
    });
  }

  await notifyPaymentUnderReview(
    input.targetCode,
    input.userClerkId,
    'BINANCE',
    payment.paymentCode,
    input.targetType,
  );
  return { payment, autoVerified: false, status: 'REVIEW' as const };
}

async function assertReferenceNotReused(
  method: PaymentMethod,
  reference: string,
  currentPaymentCode: string,
): Promise<void> {
  const cleanRef = reference.trim();
  const [existing, existingDeposit] = await Promise.all([
    Payment.findOne({
      method,
      paymentCode: { $ne: currentPaymentCode },
      $or: [{ reference: cleanRef }, { providerSid: cleanRef }],
    }).lean(),
    WalletDeposit.findOne({
      paymentCode: { $ne: currentPaymentCode },
      $or: [
        { sifaloSid: cleanRef },
        { transactionReference: cleanRef },
        { providerReference: cleanRef },
      ],
    }).lean(),
  ]);
  if (existing || existingDeposit) {
    throw AppError.conflict(
      'This transaction reference or hash has already been processed or claimed on another payment',
      'DUPLICATE_PAYMENT_REFERENCE',
    );
  }
}

async function notifyPaymentUnderReview(
  targetCode: string,
  userClerkId: string,
  method: PaymentMethod,
  paymentCode: string,
  targetType: 'ORDER' | 'WALLET_TOPUP' = 'ORDER',
) {
  const label = targetType === 'WALLET_TOPUP' ? `wallet deposit ${targetCode}` : `order ${targetCode}`;
  await dispatchNotification({
    userClerkId,
    ...(targetType === 'ORDER' ? { orderCode: targetCode } : {}),
    type: 'PAYMENT_REVIEW',
    title: targetType === 'WALLET_TOPUP' ? 'Wallet Deposit Under Verification' : 'Payment Under Verification',
    body: `Your ${method.replace('_', ' ')} reference (${paymentCode}) for ${label} has been received and is pending verification.`,
  });

  await dispatchNotification({
    userClerkId: 'ADMIN',
    ...(targetType === 'ORDER' ? { orderCode: targetCode } : {}),
    type: 'PAYMENT_REVIEW',
    title:
      targetType === 'WALLET_TOPUP'
        ? `Manual Wallet Deposit Review — ${targetCode}`
        : `Manual Payment Review Required — ${targetCode}`,
    body: `Payment ${paymentCode} (${method}) for ${label} requires verification in the Admin Dashboard.`,
  });
}

/**
 * Atomically finalizes a verified payment, writes an immutable Transaction ledger entry,
 * transitions the Order to PAID, and triggers digital fulfillment.
 */
export async function finalizeVerifiedPayment(params: {
  paymentCode: string;
  providerReference: string;
  verifiedAmountMinor: number;
  verifiedCurrency: string;
  verificationSource: VerificationSource;
  verifiedBy: string;
  webhookFingerprint?: string;
  providerSid?: string;
  sifaloPaymentType?: string;
  providerResponseCode?: string;
  providerResponseMessage?: string;
  payerAccount?: string;
}): Promise<PaymentDoc> {
  const current = await Payment.findOne({ paymentCode: params.paymentCode });
  if (!current) {
    throw AppError.notFound('Payment record not found', 'PAYMENT_NOT_FOUND');
  }

  // Idempotent return if already completed
  if (current.status === 'COMPLETED') {
    return current;
  }

  const normalizedCurrency = params.verifiedCurrency.toUpperCase();
  if (normalizedCurrency !== 'USD' && normalizedCurrency !== 'USDT') {
    throw AppError.unprocessable(
      `Unsupported settlement currency ${params.verifiedCurrency}`,
      'CURRENCY_MISMATCH',
    );
  }

  if (params.verifiedAmountMinor < current.amount) {
    await recordAudit({
      actor: params.verifiedBy,
      action: 'security.payment_amount_mismatch',
      entityType: 'Payment',
      entityId: current.paymentCode,
      meta: {
        expectedMinor: current.amount,
        receivedMinor: params.verifiedAmountMinor,
        orderCode: current.orderCode,
      },
    });
    throw AppError.unprocessable(
      `Verified amount ($${fromMinor(params.verifiedAmountMinor)}) is less than order total ($${fromMinor(current.amount)})`,
      'PAYMENT_AMOUNT_MISMATCH',
    );
  }

  await assertReferenceNotReused(current.method, params.providerReference, current.paymentCode);
  if (params.providerSid && params.providerSid !== params.providerReference) {
    await assertReferenceNotReused(current.method, params.providerSid, current.paymentCode);
  }

  const now = new Date();
  const updated = await Payment.findOneAndUpdate(
    {
      paymentCode: current.paymentCode,
      status: { $in: ['PENDING', 'PROCESSING', 'REVIEW'] },
    },
    {
      $set: {
        status: 'COMPLETED',
        reference: params.providerReference,
        verifiedAt: now,
        paidAt: now,
        verificationSource: params.verificationSource,
        verifiedBy: params.verifiedBy,
        ...(params.webhookFingerprint ? { webhookFingerprint: params.webhookFingerprint } : {}),
        ...(params.providerSid ? { providerSid: params.providerSid } : {}),
        ...(params.sifaloPaymentType ? { sifaloPaymentType: params.sifaloPaymentType } : {}),
        ...(params.providerResponseCode ? { providerResponseCode: params.providerResponseCode } : {}),
        ...(params.providerResponseMessage
          ? { providerResponseMessage: params.providerResponseMessage }
          : {}),
        ...(params.payerAccount && !current.payerPhone ? { payerPhone: params.payerAccount } : {}),
      },
    },
    { returnDocument: 'after' },
  );

  if (!updated) {
    const reloaded = await Payment.findOne({ paymentCode: current.paymentCode });
    if (reloaded?.status === 'COMPLETED') return reloaded;
    throw AppError.conflict('Payment state could not be finalized due to concurrent update');
  }

  // Immutable financial ledger entry (idempotent via unique dedupeKey)
  try {
    await Transaction.create({
      orderCode: updated.orderCode,
      paymentCode: updated.paymentCode,
      userClerkId: updated.userClerkId,
      type: 'PAYMENT_CAPTURED',
      method: updated.method,
      reference: params.providerReference,
      amount: updated.amount,
      currency: 'USD',
      dedupeKey: `capture:${updated.orderCode}`,
      note: `Verified via ${params.verificationSource} (${params.verifiedBy})`,
    });
  } catch (err: unknown) {
    if (!(typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000)) {
      throw err;
    }
  }

  if (updated.purpose === 'WALLET_TOPUP') {
    const targetDepCode = updated.depositCode || updated.orderCode;
    const matchedDeposit = await WalletDeposit.findOne({
      $or: [{ depositCode: targetDepCode }, { paymentCode: updated.paymentCode }],
    }).lean();
    if (!matchedDeposit || matchedDeposit.userClerkId !== updated.userClerkId) {
      await recordAudit({
        actor: params.verifiedBy,
        action: 'security.wallet_deposit_customer_mismatch',
        entityType: 'Payment',
        entityId: updated.paymentCode,
        meta: {
          paymentCustomer: updated.userClerkId,
          depositCustomer: matchedDeposit?.userClerkId ?? null,
          depositCode: targetDepCode,
        },
      });
      throw AppError.conflict(
        'Wallet deposit ownership could not be matched to this payment record.',
        'WALLET_DEPOSIT_CUSTOMER_MISMATCH',
      );
    }
    await creditWalletFromVerifiedTopUpPayment({
      payment: updated,
      providerReference: params.providerReference,
      verifiedAmountMinor: params.verifiedAmountMinor,
      verificationSource: params.verificationSource,
      verifiedBy: params.verifiedBy,
    });
    return updated;
  }

  await transitionOrderStatus({
    orderCode: updated.orderCode,
    to: 'PAID',
    actor: params.verifiedBy,
    note: `Payment ${updated.paymentCode} verified (${params.verificationSource})`,
  });

  await dispatchNotification({
    userClerkId: updated.userClerkId,
    orderCode: updated.orderCode,
    type: 'PAYMENT_SUCCESS',
    title: 'Payment Confirmed',
    body: `Payment of $${fromMinor(updated.amount)} for order ${updated.orderCode} has been verified.`,
  });

  // Trigger automated digital fulfillment
  await fulfillPaidOrder(updated.orderCode, { actor: 'system:post_payment' });

  // Publish idempotent, customer-masked purchase alert to configured Telegram Group (never blocks fulfillment)
  await publishPurchaseNotificationForOrder(updated.orderCode).catch((err) => {
    logger.warn(
      { orderCode: updated.orderCode, err: err instanceof Error ? err.message : String(err) },
      'Post-payment Telegram group notification skipped',
    );
  });

  return updated;
}

// --- Admin Payment Review (Approve / Reject) --------------------------------

export async function adminReviewPayment(params: {
  adminActor: string; // e.g. 'admin:<clerkId>' or 'bot:admin:<clerkId>:tg:<tgId>'
  adminRole: string;
  paymentCode: string;
  decision: 'APPROVE' | 'REJECT';
  reviewNote?: string;
}) {
  const payment = await Payment.findOne({ paymentCode: params.paymentCode.trim() });
  if (!payment) {
    throw AppError.notFound('Payment not found', 'PAYMENT_NOT_FOUND');
  }

  if (payment.status === 'COMPLETED' && params.decision === 'APPROVE') {
    return payment;
  }

  if (payment.status !== 'REVIEW' && payment.status !== 'PENDING') {
    throw AppError.unprocessable(
      `Payment in state ${payment.status} cannot be manually reviewed`,
      'INVALID_PAYMENT_REVIEW_STATE',
    );
  }

  if (params.decision === 'APPROVE') {
    const referenceToRecord =
      payment.reference ||
      payment.customerClaim?.reference ||
      payment.customerClaim?.txHash ||
      `MANUAL-${payment.paymentCode}`;

    const finalized = await finalizeVerifiedPayment({
      paymentCode: payment.paymentCode,
      providerReference: referenceToRecord,
      verifiedAmountMinor: payment.amount,
      verifiedCurrency: payment.currency ?? 'USD',
      verificationSource: 'ADMIN_MANUAL',
      verifiedBy: params.adminActor,
    });

    if (params.reviewNote) {
      finalized.reviewNote = params.reviewNote;
      await finalized.save();
    }

    await recordAudit({
      actor: params.adminActor,
      actorRole: params.adminRole,
      action: 'payment.manual_approve',
      entityType: 'Payment',
      entityId: finalized.paymentCode,
      meta: {
        orderCode: finalized.orderCode,
        amount: finalized.amount,
        reference: referenceToRecord,
        reviewNote: params.reviewNote,
      },
    });

    return finalized;
  }

  // REJECT
  payment.status = 'FAILED';
  payment.reviewNote = params.reviewNote || 'Payment reference rejected during admin review';
  payment.verifiedBy = params.adminActor;
  await payment.save();

  const isTopUp = payment.purpose === 'WALLET_TOPUP';
  if (isTopUp) {
    await syncWalletDepositStatusFromPayment({
      payment,
      status: 'FAILED',
      reviewNote: payment.reviewNote,
      verifiedBy: params.adminActor,
    });
  } else {
    await transitionOrderStatus({
      orderCode: payment.orderCode,
      to: 'CANCELLED',
      actor: params.adminActor,
      note: payment.reviewNote,
    });
  }

  await recordAudit({
    actor: params.adminActor,
    actorRole: params.adminRole,
    action: isTopUp ? 'wallet.deposit_rejected' : 'payment.manual_reject',
    entityType: 'Payment',
    entityId: payment.paymentCode,
    meta: {
      orderCode: payment.orderCode,
      depositCode: payment.depositCode ?? null,
      reviewNote: payment.reviewNote,
    },
  });

  await dispatchNotification({
    userClerkId: payment.userClerkId,
    ...(isTopUp ? {} : { orderCode: payment.orderCode }),
    type: 'PAYMENT_REJECTED',
    title: isTopUp ? 'Wallet Deposit Verification Failed' : 'Payment Verification Unsuccessful',
    body: isTopUp
      ? `Your wallet top-up submission (${payment.depositCode || payment.orderCode}) could not be verified: ${payment.reviewNote}`
      : `Your payment submission (${payment.paymentCode}) for order ${payment.orderCode} could not be verified: ${payment.reviewNote}`,
  });

  return payment;
}

export async function adminReviewWalletDeposit(params: {
  adminActor: string;
  adminRole: string;
  depositCode: string;
  decision: 'APPROVE' | 'REJECT';
  reviewNote?: string;
}) {
  return adminReviewCustomerWalletDeposit(params);
}

// --- Sifalo Pay Lifecycle & Verification Engine (Flow A: Product Orders) -----

async function applySifaloStatusTransition(params: {
  payment: PaymentDoc;
  status: 'PAID' | 'PROCESSING' | 'FAILED' | 'REFUNDED' | 'PENDING';
  notFoundYet?: boolean;
  sid?: string;
  orderIdFromProvider?: string;
  verifiedAmountMinor?: number;
  verifiedCurrency?: string;
  paymentType?: string;
  account?: string;
  codeStr?: string;
  responseMessage?: string;
  verificationSource: VerificationSource;
  verifiedBy: string;
  webhookFingerprint?: string;
}): Promise<PaymentDoc> {
  const { payment } = params;
  const cleanSid = params.sid?.trim();
  const cleanProviderOrderId = params.orderIdFromProvider?.trim();

  if (cleanSid) {
    await assertReferenceNotReused('SIFALO_PAY', cleanSid, payment.paymentCode);
  }

  if (
    cleanProviderOrderId &&
    cleanProviderOrderId !== payment.paymentCode &&
    cleanProviderOrderId !== payment.orderCode
  ) {
    await recordAudit({
      actor: params.verifiedBy,
      action: 'security.sifalo_reference_mismatch',
      entityType: 'Payment',
      entityId: payment.paymentCode,
      meta: {
        expectedPaymentCode: payment.paymentCode,
        expectedOrderCode: payment.orderCode,
        receivedOrderId: cleanProviderOrderId,
        sid: cleanSid,
      },
    });
    throw AppError.conflict(
      'Provider transaction belongs to a different order reference.',
      'SIFALO_ORDER_MISMATCH',
    );
  }

  // CRITICAL: When verify.php returns "order_id not found" (`notFoundYet`) before Sifalo records
  // a SID (e.g. Hosted Checkout still open or USSD PIN prompt active), NEVER mark FAILED!
  if (params.notFoundYet) {
    return payment;
  }

  if (params.verifiedCurrency) {
    const expectedCurr = (payment.currency ?? 'USD').toUpperCase();
    const gotCurr = params.verifiedCurrency.trim().toUpperCase();
    if (gotCurr !== expectedCurr) {
      await recordAudit({
        actor: params.verifiedBy,
        action: 'security.sifalo_currency_mismatch',
        entityType: 'Payment',
        entityId: payment.paymentCode,
        meta: {
          orderCode: payment.orderCode,
          expectedCurrency: expectedCurr,
          receivedCurrency: gotCurr,
          sid: cleanSid,
        },
      });
      throw AppError.unprocessable(
        `Sifalo Pay currency mismatch (expected ${expectedCurr}, received ${gotCurr}).`,
        'SIFALO_CURRENCY_MISMATCH',
      );
    }
  }

  // Persist non-terminal provider metadata safely before branch execution
  let dirtyMeta = false;
  if (cleanSid && !payment.providerSid) {
    payment.providerSid = cleanSid;
    dirtyMeta = true;
  }
  if (params.paymentType && payment.sifaloPaymentType !== params.paymentType) {
    payment.sifaloPaymentType = params.paymentType;
    dirtyMeta = true;
  }
  if (params.codeStr && payment.providerResponseCode !== params.codeStr) {
    payment.providerResponseCode = params.codeStr;
    dirtyMeta = true;
  }
  if (params.responseMessage && payment.providerResponseMessage !== params.responseMessage) {
    payment.providerResponseMessage = params.responseMessage.slice(0, 400);
    dirtyMeta = true;
  }
  if (params.account && !payment.payerPhone) {
    payment.payerPhone = params.account;
    dirtyMeta = true;
  }
  if (dirtyMeta) {
    await payment.save();
  }

  if (params.status === 'PAID') {
    if (payment.status === 'COMPLETED') return payment;
    if (
      payment.status === 'CANCELLED' ||
      payment.status === 'EXPIRED' ||
      payment.status === 'FAILED'
    ) {
      if (payment.purpose === 'WALLET_TOPUP') {
        const depDoc = await WalletDeposit.findOne({
          $or: [
            { depositCode: payment.depositCode || payment.orderCode },
            { paymentCode: payment.paymentCode },
          ],
        });
        if (depDoc && depDoc.status !== 'COMPLETED') {
          payment.status = 'PROCESSING';
          await payment.save();
        }
      } else {
        // Recover Order status safely only if order hasn't been refunded or delivered already
        const orderDoc = await Order.findOne({ orderCode: payment.orderCode });
        if (orderDoc) {
          if (orderDoc.status === 'FAILED') {
            await transitionOrderStatus({
              orderCode: orderDoc.orderCode,
              to: 'PAYMENT_PENDING',
              actor: params.verifiedBy,
              note: 'Sifalo Pay confirmed settlement (code 601); recovering order for fulfillment',
            });
            payment.status = 'PROCESSING';
            await payment.save();
          } else if (
            orderDoc.status === 'PAYMENT_PENDING' ||
            orderDoc.status === 'PAYMENT_REVIEW'
          ) {
            payment.status = 'PROCESSING';
            await payment.save();
          }
        }
      }
    }

    const providerRef = cleanSid || payment.providerSid || payment.paymentCode;
    return finalizeVerifiedPayment({
      paymentCode: payment.paymentCode,
      providerReference: providerRef,
      verifiedAmountMinor: params.verifiedAmountMinor ?? payment.amount,
      verifiedCurrency: params.verifiedCurrency ?? payment.currency ?? 'USD',
      verificationSource: params.verificationSource,
      verifiedBy: params.verifiedBy,
      webhookFingerprint: params.webhookFingerprint,
      providerSid: cleanSid || payment.providerSid || undefined,
      sifaloPaymentType: params.paymentType,
      providerResponseCode: params.codeStr || '601',
      providerResponseMessage: params.responseMessage,
      payerAccount: params.account,
    });
  }

  if (params.status === 'PROCESSING') {
    if (payment.status === 'PENDING') {
      payment.status = 'PROCESSING';
      await payment.save();
      if (payment.purpose === 'WALLET_TOPUP') {
        await syncWalletDepositStatusFromPayment({
          payment,
          status: 'PROCESSING',
          providerReference: cleanSid || payment.providerSid || undefined,
        });
      }
    }
    return payment;
  }

  if (params.status === 'FAILED') {
    if (payment.status === 'COMPLETED' || payment.status === 'REFUNDED') {
      return payment;
    }
    if (payment.status !== 'FAILED') {
      payment.status = 'FAILED';
      payment.verifiedBy = params.verifiedBy;
      payment.verificationSource = params.verificationSource;
      await payment.save();

      if (payment.purpose === 'WALLET_TOPUP') {
        await syncWalletDepositStatusFromPayment({
          payment,
          status: 'FAILED',
          providerReference: cleanSid || payment.providerSid || undefined,
          reviewNote: params.responseMessage || `Sifalo Pay declined (${params.codeStr || '600'})`,
          verifiedBy: params.verifiedBy,
        });
      } else {
        const ord = await Order.findOne({ orderCode: payment.orderCode });
        if (ord && (ord.status === 'PAYMENT_PENDING' || ord.status === 'PAYMENT_REVIEW')) {
          await transitionOrderStatus({
            orderCode: ord.orderCode,
            to: 'FAILED',
            actor: params.verifiedBy,
            note: params.responseMessage || `Sifalo Pay declined (${params.codeStr || '600'})`,
            extraSet: {
              failureReason:
                params.responseMessage || `Sifalo Pay payment failed (${params.codeStr || '600'})`,
            },
          });
        }
      }

      await recordAudit({
        actor: params.verifiedBy,
        action: 'payment.sifalo_failed',
        entityType: 'Payment',
        entityId: payment.paymentCode,
        meta: {
          orderCode: payment.orderCode,
          sid: cleanSid,
          code: params.codeStr,
          reason: params.responseMessage,
        },
      });

      await dispatchNotification({
        userClerkId: payment.userClerkId,
        orderCode: payment.orderCode,
        type: 'PAYMENT_FAILED',
        title: 'Payment Declined / Failed',
        body: `Your Sifalo Pay payment for order ${payment.orderCode} could not be completed: ${params.responseMessage || 'Payment declined'}`,
      });
    }
    return payment;
  }

  if (params.status === 'REFUNDED') {
    if (payment.status !== 'REFUNDED') {
      payment.status = 'REFUNDED';
      await payment.save();

      const ord = await Order.findOne({ orderCode: payment.orderCode });
      if (
        ord &&
        [
          'PAID',
          'PROCESSING',
          'DELIVERED',
          'COMPLETED',
          'FAILED',
          'SUPPLIER_FAILED',
          'MANUAL_REVIEW',
        ].includes(ord.status)
      ) {
        await transitionOrderStatus({
          orderCode: ord.orderCode,
          to: 'REFUNDED',
          actor: params.verifiedBy,
          note: params.responseMessage || 'Refund confirmed via Sifalo Pay webhook (code 605)',
        });
      }

      await Transaction.create({
        orderCode: payment.orderCode,
        paymentCode: payment.paymentCode,
        userClerkId: payment.userClerkId,
        type: 'REFUND',
        method: 'SIFALO_PAY',
        reference: cleanSid || payment.providerSid || payment.paymentCode,
        amount: payment.amount,
        currency: payment.currency ?? 'USD',
        dedupeKey: `refund:${payment.orderCode}`,
        note: `Sifalo Pay refund (${params.verifiedBy})`,
      }).catch((err: unknown) => {
        if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
          return;
        }
        throw err;
      });

      await recordAudit({
        actor: params.verifiedBy,
        action: 'payment.sifalo_refunded',
        entityType: 'Payment',
        entityId: payment.paymentCode,
        meta: { orderCode: payment.orderCode, sid: cleanSid, code: params.codeStr },
      });

      await dispatchNotification({
        userClerkId: payment.userClerkId,
        orderCode: payment.orderCode,
        type: 'PAYMENT_REFUNDED',
        title: 'Payment Refunded',
        body: `Your Sifalo Pay payment of $${fromMinor(payment.amount)} for order ${payment.orderCode} has been refunded.`,
      });
    }
    return payment;
  }

  // PENDING — check expiration window
  if (
    payment.status === 'PENDING' &&
    payment.expiresAt &&
    payment.expiresAt.getTime() < Date.now()
  ) {
    payment.status = 'EXPIRED';
    await payment.save();
    if (payment.purpose === 'WALLET_TOPUP') {
      await syncWalletDepositStatusFromPayment({ payment, status: 'EXPIRED' });
    } else {
      const ord = await Order.findOne({ orderCode: payment.orderCode });
      if (ord && ord.status === 'PAYMENT_PENDING') {
        await transitionOrderStatus({
          orderCode: ord.orderCode,
          to: 'CANCELLED',
          actor: 'system:payment_expiry',
          note: 'Sifalo Pay payment session expired before confirmation',
        });
      }
    }
  }

  return payment;
}

export async function verifySifaloPayment(params: {
  userClerkId?: string;
  isAdmin?: boolean;
  orderCode?: string;
  paymentCode?: string;
  sid?: string;
}): Promise<{
  payment: PaymentDoc;
  status: PaymentStatus;
  orderStatus: OrderStatus | string;
  autoVerified: boolean;
  providerCode?: string;
  providerMessage?: string;
}> {
  const filter: Record<string, unknown> = { method: 'SIFALO_PAY' };
  if (params.paymentCode?.trim()) {
    filter.paymentCode = params.paymentCode.trim();
  } else if (params.orderCode?.trim()) {
    filter.orderCode = params.orderCode.trim();
  } else {
    throw AppError.badRequest('orderCode or paymentCode is required for verification');
  }

  if (!params.isAdmin) {
    if (!params.userClerkId) throw AppError.unauthorized();
    filter.userClerkId = params.userClerkId;
  }

  const payment = await Payment.findOne(filter).sort({ createdAt: -1 });
  if (!payment) {
    // Route dedicated Flow B wallet deposits (which do not create Order/Payment documents)
    const candidateRef = params.paymentCode?.trim() || params.orderCode?.trim();
    if (candidateRef) {
      const matchedDeposit = await WalletDeposit.findOne({
        $or: [{ depositId: candidateRef }, { depositCode: candidateRef }, { paymentCode: candidateRef }],
        ...(!params.isAdmin && params.userClerkId ? { userClerkId: params.userClerkId } : {}),
      });
      if (matchedDeposit) {
        const depRes = await verifyCustomerWalletDepositSifalo({
          userClerkId: params.userClerkId,
          isAdmin: params.isAdmin,
          depositCode: matchedDeposit.depositId || matchedDeposit.depositCode,
          sid: params.sid,
        });
        return {
          payment: depRes.payment as unknown as PaymentDoc,
          status: depRes.status,
          orderStatus: depRes.orderStatus,
          autoVerified: depRes.autoVerified,
          providerCode: depRes.providerCode,
          providerMessage: depRes.providerMessage,
        };
      }
    }
    throw AppError.notFound('Sifalo Pay payment record not found', 'PAYMENT_NOT_FOUND');
  }

  if (payment.status === 'COMPLETED') {
    if (payment.purpose === 'WALLET_TOPUP') {
      const dep = await WalletDeposit.findOne({ paymentCode: payment.paymentCode }).lean();
      return {
        payment,
        status: 'COMPLETED',
        orderStatus: dep?.status ?? 'COMPLETED',
        autoVerified: true,
        providerCode: payment.providerResponseCode ?? '601',
        providerMessage: payment.providerResponseMessage ?? 'Wallet top-up already verified',
      };
    }
    const order = await Order.findOne({ orderCode: payment.orderCode });
    return {
      payment,
      status: 'COMPLETED',
      orderStatus: order?.status ?? 'PAID',
      autoVerified: true,
      providerCode: payment.providerResponseCode ?? '601',
      providerMessage: payment.providerResponseMessage ?? 'Payment already verified',
    };
  }

  const requestedSid = params.sid?.trim();
  if (requestedSid) {
    await assertReferenceNotReused('SIFALO_PAY', requestedSid, payment.paymentCode);
  }

  const lookupSid = requestedSid || payment.providerSid?.trim();
  const isChargeInFlight = inFlightSifaloCharges.has(payment.paymentCode);
  if (isChargeInFlight && !lookupSid) {
    const currentTargetStatus =
      payment.purpose === 'WALLET_TOPUP'
        ? ((await WalletDeposit.findOne({ paymentCode: payment.paymentCode }).lean())?.status ?? 'PROCESSING')
        : ((await Order.findOne({ orderCode: payment.orderCode }).lean())?.status ?? 'PAYMENT_PENDING');
    return {
      payment,
      status: payment.status as PaymentStatus,
      orderStatus: currentTargetStatus,
      autoVerified: false,
      providerCode: payment.providerResponseCode ?? '603',
      providerMessage:
        'Confirmation prompt is active on your phone/wallet. Approve the prompt while SSOM checks settlement.',
    };
  }
  let verified: SifaloVerifyResult;
  try {
    verified = await sifaloClient.verifyTransaction({
      sid: lookupSid || undefined,
      orderId: lookupSid ? undefined : payment.paymentCode,
    });
  } catch (err) {
    logger.warn(
      {
        paymentCode: payment.paymentCode,
        orderCode: payment.orderCode,
        isChargeInFlight,
        err: err instanceof Error ? err.message : String(err),
      },
      'Sifalo Pay verify call deferred',
    );
    if (isChargeInFlight) {
      const currentTargetStatus =
        payment.purpose === 'WALLET_TOPUP'
          ? ((await WalletDeposit.findOne({ paymentCode: payment.paymentCode }).lean())?.status ?? 'PROCESSING')
          : ((await Order.findOne({ orderCode: payment.orderCode }).lean())?.status ?? 'PAYMENT_PENDING');
      return {
        payment,
        status: payment.status as PaymentStatus,
        orderStatus: currentTargetStatus,
        autoVerified: false,
        providerCode: payment.providerResponseCode ?? '603',
        providerMessage:
          'Awaiting confirmation from Sifalo Pay. Approve the prompt on your device and keep this page open.',
      };
    }
    throw err;
  }

  let verifiedAmountMinor: number | undefined;
  if (verified.amountMajor) {
    try {
      verifiedAmountMinor = toMinor(verified.amountMajor, 2);
    } catch {
      verifiedAmountMinor = undefined;
    }
  }

  const updated = await applySifaloStatusTransition({
    payment,
    status: verified.status,
    notFoundYet: verified.notFoundYet,
    sid: verified.sid || lookupSid,
    orderIdFromProvider: verified.orderId,
    verifiedAmountMinor:
      verified.status === 'PAID'
        ? (verifiedAmountMinor ?? -1) // Reject PAID if provider omitted valid numeric amount
        : verifiedAmountMinor,
    verifiedCurrency: verified.currency ?? 'USD',
    paymentType: verified.paymentType,
    account: verified.account,
    codeStr: verified.code ? String(verified.code) : undefined,
    responseMessage: verified.responseMessage,
    verificationSource: 'PROVIDER_API',
    verifiedBy: params.isAdmin ? 'admin:sifalo_verify' : `sifalo_verify:${params.userClerkId}`,
  });

  if (payment.purpose === 'WALLET_TOPUP') {
    const dep = await WalletDeposit.findOne({ paymentCode: updated.paymentCode });
    return {
      payment: updated,
      status: updated.status as PaymentStatus,
      orderStatus: dep?.status ?? updated.status,
      autoVerified: updated.status === 'COMPLETED',
      providerCode:
        updated.providerResponseCode ?? (verified.code && !verified.notFoundYet ? String(verified.code) : undefined),
      providerMessage: verified.notFoundYet
        ? 'Waiting for payment completion on Sifalo Pay.'
        : (updated.providerResponseMessage ?? verified.responseMessage),
    };
  }

  const reloadedOrder = await Order.findOne({ orderCode: updated.orderCode });
  return {
    payment: updated,
    status: updated.status as PaymentStatus,
    orderStatus: reloadedOrder?.status ?? 'PAYMENT_PENDING',
    autoVerified: updated.status === 'COMPLETED',
    providerCode:
      updated.providerResponseCode ?? (verified.code && !verified.notFoundYet ? String(verified.code) : undefined),
    providerMessage: verified.notFoundYet
      ? 'Waiting for payment completion on Sifalo Pay.'
      : (updated.providerResponseMessage ?? verified.responseMessage),
  };
}

export async function verifyWalletTopUpSifalo(params: {
  userClerkId?: string;
  isAdmin?: boolean;
  depositId?: string;
  depositCode?: string;
  paymentCode?: string;
  sid?: string;
}) {
  return verifyCustomerWalletDepositSifalo(params);
}

export async function cancelWalletTopUp(params: {
  userClerkId: string;
  depositCode: string;
  sid?: string;
  reason?: string;
}) {
  return cancelCustomerWalletDeposit(params);
}

export async function cancelCustomerPayment(params: {
  userClerkId: string;
  orderCode: string;
  sid?: string;
  reason?: string;
}): Promise<{
  payment: PaymentDoc;
  status: PaymentStatus;
  alreadyPaid: boolean;
}> {
  const order = await Order.findOne({
    orderCode: params.orderCode.trim(),
    userClerkId: params.userClerkId,
  });
  if (!order) {
    throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');
  }

  const payment = await Payment.findOne({
    orderCode: order.orderCode,
    userClerkId: params.userClerkId,
  }).sort({ createdAt: -1 });

  if (!payment) {
    await transitionOrderStatus({
      orderCode: order.orderCode,
      to: 'CANCELLED',
      actor: `customer:${params.userClerkId}`,
      note: params.reason || 'Order cancelled prior to payment initiation',
    });
    throw AppError.notFound('No payment record initialized for this order', 'PAYMENT_NOT_FOUND');
  }

  if (payment.status === 'COMPLETED') {
    return { payment, status: 'COMPLETED', alreadyPaid: true };
  }

  if (payment.status === 'CANCELLED') {
    return { payment, status: 'CANCELLED', alreadyPaid: false };
  }

  // SECURITY CHECK: Before cancelling a Sifalo Pay payment with a known sid,
  // verify server-side so an already-captured or unverified charge is never wrongly cancelled.
  const probeSid = params.sid?.trim() || payment.providerSid?.trim();
  if (payment.method === 'SIFALO_PAY' && probeSid) {
    try {
      const check = await verifySifaloPayment({
        userClerkId: params.userClerkId,
        orderCode: order.orderCode,
        paymentCode: payment.paymentCode,
        sid: probeSid,
      });
      if (check.status === 'COMPLETED') {
        return { payment: check.payment, status: 'COMPLETED', alreadyPaid: true };
      }
    } catch (err) {
      // Never mark an unverified payment as cancelled/failed when provider verification is unavailable
      if (
        !(err instanceof AppError) ||
        err.status >= 500 ||
        err.code === 'SIFALO_VERIFY_UNAVAILABLE' ||
        err.code === 'SIFALO_GATEWAY_UNAVAILABLE'
      ) {
        throw AppError.serviceUnavailable(
          'Unable to verify your Sifalo Pay transaction status right now. Your payment has been kept safely pending — please retry shortly.',
          'PAYMENT_STATUS_UNVERIFIED',
        );
      }
    }
  }

  const now = new Date();
  payment.status = 'CANCELLED';
  payment.cancelledAt = now;
  payment.reviewNote = params.reason?.slice(0, 240) || 'Cancelled by customer';
  await payment.save();

  if (order.status === 'PAYMENT_PENDING' || order.status === 'PAYMENT_REVIEW') {
    await transitionOrderStatus({
      orderCode: order.orderCode,
      to: 'CANCELLED',
      actor: `customer:${params.userClerkId}`,
      note: payment.reviewNote,
    });
  }

  await recordAudit({
    actor: `customer:${params.userClerkId}`,
    action: 'payment.cancelled_by_customer',
    entityType: 'Payment',
    entityId: payment.paymentCode,
    meta: { orderCode: order.orderCode, method: payment.method, reason: payment.reviewNote },
  });

  await dispatchNotification({
    userClerkId: params.userClerkId,
    orderCode: order.orderCode,
    type: 'PAYMENT_CANCELLED',
    title: 'Payment Cancelled',
    body: `Payment ${payment.paymentCode} for order ${order.orderCode} has been cancelled.`,
  });

  return { payment, status: 'CANCELLED', alreadyPaid: false };
}

export async function processSifaloWebhook(params: {
  rawBody: string;
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  deliveryIdHeader: string | undefined;
}) {
  const sigPresent = Boolean(params.signatureHeader?.trim());
  const secretConfigured = sifaloClient.isWebhookSecretConfigured;

  if (secretConfigured || sigPresent) {
    const valid = sifaloClient.verifyWebhookSignature({
      timestampHeader: params.timestampHeader,
      signatureHeader: params.signatureHeader,
      rawBody: params.rawBody,
    });
    if (!valid) {
      await recordAudit({
        actor: 'webhook:forged',
        action: 'security.forged_sifalo_webhook',
        entityType: 'Webhook',
        entityId: 'sifalo_pay',
      });
      throw AppError.unauthorized(
        'Invalid or expired Sifalo Pay webhook signature',
        'INVALID_WEBHOOK_SIGNATURE',
      );
    }
  }

  let payload: {
    event_id?: string;
    sid?: string;
    order_id?: string;
    account?: string;
    payment_type?: string;
    amount?: string | number;
    currency?: string;
    response?: string;
    status?: string;
    code?: string | number;
  };
  try {
    payload = JSON.parse(params.rawBody) as typeof payload;
  } catch {
    throw AppError.badRequest('Malformed JSON payload in Sifalo Pay webhook', 'INVALID_WEBHOOK_JSON');
  }

  const rawSid = payload.sid ? String(payload.sid).trim() : '';
  const rawOrderId = payload.order_id ? String(payload.order_id).trim() : '';
  if (!rawSid && !rawOrderId) {
    throw AppError.badRequest('Missing sid or order_id in Sifalo Pay webhook', 'MISSING_SIFALO_REFERENCE');
  }

  const rawDeliveryId = params.deliveryIdHeader?.trim() || payload.event_id?.trim();
  const eventKey = `sifalo:${rawDeliveryId || sha256Hex(params.rawBody)}`;
  try {
    await WebhookEvent.create({
      eventKey,
      provider: 'SIFALO_PAY',
      eventType: String(payload.status ?? payload.code ?? 'EVENT'),
      ...(rawOrderId ? { referenceId: rawOrderId } : {}),
      ...(rawSid ? { sid: rawSid } : {}),
      ...(payload.code !== undefined && payload.code !== null
        ? { providerCode: String(payload.code) }
        : {}),
      ...(payload.status ? { providerStatus: String(payload.status).trim().toLowerCase() } : {}),
      ...(payload.response
        ? { providerMessage: scrubSensitiveMessage(String(payload.response)) ?? undefined }
        : {}),
      signatureVerified: secretConfigured,
    });
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
      return { duplicate: true };
    }
    throw err;
  }

  // --- Flow B: Dedicated Wallet Deposit Webhook Matching --------------------
  const depositOrClauses: Record<string, unknown>[] = [];
  if (rawOrderId) {
    depositOrClauses.push(
      { depositId: rawOrderId },
      { depositCode: rawOrderId },
      { paymentCode: rawOrderId },
    );
  }
  if (rawSid) {
    depositOrClauses.push(
      { sifaloSid: rawSid },
      { transactionReference: rawSid },
      { providerReference: rawSid },
    );
  }

  const matchedDeposit =
    depositOrClauses.length > 0
      ? await WalletDeposit.findOne({
          $or: [{ paymentProvider: 'SIFALO_PAY' }, { method: 'SIFALO_PAY' }],
          $and: [{ $or: depositOrClauses }],
        }).sort({ createdAt: -1 })
      : null;

  if (matchedDeposit) {
    const depositRef = matchedDeposit.depositId || matchedDeposit.depositCode;
    await recordWalletDepositDiagnosticEvent(depositRef, {
      source: 'WEBHOOK',
      httpStatus: 200,
      providerCode:
        payload.code !== undefined && payload.code !== null ? String(payload.code) : null,
      providerStatus: payload.status ? String(payload.status).trim().toLowerCase() : null,
      sid: rawSid || matchedDeposit.sifaloSid || null,
      orderId: rawOrderId || depositRef,
      paymentType: payload.payment_type ? String(payload.payment_type).trim() : null,
      maskedAccount: maskSifaloAccount(payload.account ? String(payload.account) : null),
      amount:
        payload.amount !== undefined && payload.amount !== null ? String(payload.amount) : null,
      currency: payload.currency ? String(payload.currency).trim().toUpperCase() : 'USD',
      message: payload.response ? String(payload.response) : 'Webhook event received',
      webhookEventKey: eventKey,
    });
    if (!secretConfigured) {
      const verifyRes = await sifaloClient.verifyTransaction({
        sid: rawSid || matchedDeposit.sifaloSid || undefined,
        orderId: rawSid || matchedDeposit.sifaloSid ? undefined : depositRef,
      });
      const verifiedMinor = verifyRes.amountMajor ? toMinor(verifyRes.amountMajor, 2) : undefined;
      await applySifaloDepositTransition({
        deposit: matchedDeposit,
        status: verifyRes.status,
        notFoundYet: verifyRes.notFoundYet,
        sid: verifyRes.sid || rawSid || undefined,
        orderIdFromProvider: verifyRes.orderId,
        verifiedAmountMinor: verifyRes.status === 'PAID' ? (verifiedMinor ?? -1) : verifiedMinor,
        verifiedCurrency: verifyRes.currency ?? 'USD',
        paymentType: verifyRes.paymentType,
        account: verifyRes.account,
        codeStr: verifyRes.code ? String(verifyRes.code) : undefined,
        responseMessage: verifyRes.responseMessage,
        verificationSource: 'PROVIDER_API',
        verifiedBy: 'webhook+verify:sifalo_pay',
        webhookFingerprint: fingerprint({
          depositId: depositRef,
          sid: verifyRes.sid || rawSid,
          eventKey,
        }),
      });
      return { duplicate: false, verifiedViaApi: true, target: 'WALLET_DEPOSIT' };
    }

    const codeNum = Number(payload.code ?? 0);
    const statusStr = String(payload.status ?? '').trim().toLowerCase();
    let mappedStatus: 'PAID' | 'PROCESSING' | 'FAILED' | 'REFUNDED' | 'PENDING' = 'PENDING';
    if (statusStr === 'success' && codeNum === 601) {
      mappedStatus = 'PAID';
    } else if (statusStr === 'refunded' || codeNum === 605) {
      mappedStatus = 'REFUNDED';
    } else if (statusStr === 'pending' || codeNum === 603) {
      mappedStatus = 'PROCESSING';
    } else if (statusStr === 'failed' || codeNum === 600 || codeNum === 604) {
      mappedStatus = 'FAILED';
    }

    const amountMinor =
      payload.amount !== undefined && payload.amount !== null
        ? toMinor(String(payload.amount), 2)
        : undefined;

    await applySifaloDepositTransition({
      deposit: matchedDeposit,
      status: mappedStatus,
      sid: rawSid || undefined,
      orderIdFromProvider: rawOrderId || undefined,
      verifiedAmountMinor: mappedStatus === 'PAID' ? (amountMinor ?? -1) : amountMinor,
      verifiedCurrency: payload.currency ? String(payload.currency).trim().toUpperCase() : 'USD',
      paymentType: payload.payment_type ? String(payload.payment_type).trim() : undefined,
      account: payload.account ? String(payload.account).trim() : undefined,
      codeStr: Number.isFinite(codeNum) && codeNum > 0 ? String(codeNum) : undefined,
      responseMessage: payload.response ? String(payload.response) : undefined,
      verificationSource: 'PROVIDER_WEBHOOK',
      verifiedBy: 'webhook:sifalo_pay',
      webhookFingerprint: fingerprint({
        depositId: depositRef,
        sid: rawSid,
        eventKey,
      }),
    });

    return { duplicate: false, verifiedViaApi: false, target: 'WALLET_DEPOSIT' };
  }

  // --- Flow A: Product Order Payment Webhook Matching -----------------------
  const orClauses: Record<string, unknown>[] = [];
  if (rawOrderId) {
    orClauses.push({ paymentCode: rawOrderId }, { orderCode: rawOrderId });
  }
  if (rawSid) {
    orClauses.push({ providerSid: rawSid }, { reference: rawSid });
  }

  const payment = await Payment.findOne({
    method: 'SIFALO_PAY',
    $or: orClauses,
  }).sort({ createdAt: -1 });

  if (!payment) {
    await recordAudit({
      actor: 'webhook:sifalo_pay',
      action: 'security.sifalo_unknown_reference',
      entityType: 'Webhook',
      entityId: rawSid || rawOrderId,
      meta: { sid: rawSid, orderId: rawOrderId },
    });
    throw AppError.notFound('Matching Sifalo Pay payment record not found', 'PAYMENT_NOT_FOUND');
  }

  // Per official docs: per-request `webhook_url` callbacks are unsigned — ALWAYS confirm
  // authoritative transaction state with server-to-server `verify.php` when unsigned.
  if (!secretConfigured) {
    const verifyRes = await sifaloClient.verifyTransaction({
      sid: rawSid || payment.providerSid || undefined,
      orderId: rawSid || payment.providerSid ? undefined : payment.paymentCode,
    });
    const verifiedMinor = verifyRes.amountMajor ? toMinor(verifyRes.amountMajor, 2) : undefined;
    await applySifaloStatusTransition({
      payment,
      status: verifyRes.status,
      sid: verifyRes.sid || rawSid || undefined,
      orderIdFromProvider: verifyRes.orderId,
      verifiedAmountMinor: verifyRes.status === 'PAID' ? (verifiedMinor ?? -1) : verifiedMinor,
      verifiedCurrency: verifyRes.currency ?? 'USD',
      paymentType: verifyRes.paymentType,
      account: verifyRes.account,
      codeStr: verifyRes.code ? String(verifyRes.code) : undefined,
      responseMessage: verifyRes.responseMessage,
      verificationSource: 'PROVIDER_API',
      verifiedBy: 'webhook+verify:sifalo_pay',
      webhookFingerprint: fingerprint({
        paymentCode: payment.paymentCode,
        sid: verifyRes.sid || rawSid,
        eventKey,
      }),
    });
    return { duplicate: false, verifiedViaApi: true };
  }

  const codeNum = Number(payload.code ?? 0);
  const statusStr = String(payload.status ?? '').trim().toLowerCase();
  let mappedStatus: 'PAID' | 'PROCESSING' | 'FAILED' | 'REFUNDED' | 'PENDING' = 'PENDING';
  if (statusStr === 'success' && codeNum === 601) {
    mappedStatus = 'PAID';
  } else if (statusStr === 'refunded' || codeNum === 605) {
    mappedStatus = 'REFUNDED';
  } else if (statusStr === 'pending' || codeNum === 603) {
    mappedStatus = 'PROCESSING';
  } else if (statusStr === 'failed' || codeNum === 600 || codeNum === 604) {
    mappedStatus = 'FAILED';
  }

  const amountMinor =
    payload.amount !== undefined && payload.amount !== null
      ? toMinor(String(payload.amount), 2)
      : undefined;

  await applySifaloStatusTransition({
    payment,
    status: mappedStatus,
    sid: rawSid || undefined,
    orderIdFromProvider: rawOrderId || undefined,
    verifiedAmountMinor: mappedStatus === 'PAID' ? (amountMinor ?? -1) : amountMinor,
    verifiedCurrency: payload.currency ? String(payload.currency).trim().toUpperCase() : 'USD',
    paymentType: payload.payment_type ? String(payload.payment_type).trim() : undefined,
    account: payload.account ? String(payload.account).trim() : undefined,
    codeStr: Number.isFinite(codeNum) && codeNum > 0 ? String(codeNum) : undefined,
    responseMessage: payload.response ? String(payload.response) : undefined,
    verificationSource: 'PROVIDER_WEBHOOK',
    verifiedBy: 'webhook:sifalo_pay',
    webhookFingerprint: fingerprint({
      paymentCode: payment.paymentCode,
      sid: rawSid,
      eventKey,
    }),
  });

  return { duplicate: false, verifiedViaApi: false };
}

// --- Signed Provider Webhooks (EVC Plus & Binance Pay) ----------------------

export async function processEvcWebhook(rawBody: string, signatureHeader: string | undefined) {
  if (!evcClient.verifyWebhookSignature(rawBody, signatureHeader)) {
    await recordAudit({
      actor: 'webhook:forged',
      action: 'security.forged_evc_webhook',
      entityType: 'Webhook',
      entityId: 'evc',
    });
    throw AppError.unauthorized('Invalid EVC webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
  }

  const payload = JSON.parse(rawBody) as {
    eventId?: string;
    referenceId?: string;
    paymentCode?: string;
    transactionId?: string;
    status?: string;
    amount?: string | number;
    currency?: string;
  };

  const paymentCode = payload.paymentCode ?? payload.referenceId;
  const txId = payload.transactionId;
  if (!paymentCode || !txId) {
    throw AppError.badRequest('Missing paymentCode or transactionId in EVC webhook');
  }

  const eventKey = `evc:${payload.eventId ?? sha256Hex(rawBody)}`;
  try {
    await WebhookEvent.create({ eventKey, provider: 'EVC_PLUS', eventType: payload.status });
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
      return { duplicate: true };
    }
    throw err;
  }

  const st = String(payload.status ?? '').toUpperCase();
  if (st === 'COMPLETED' || st === 'APPROVED') {
    const amountMinor = toMinor(String(payload.amount ?? '0'), 2);
    const dep = await WalletDeposit.findOne({
      $or: [{ depositId: paymentCode }, { depositCode: paymentCode }, { paymentCode }],
    });
    if (dep && !dep.paymentCode) {
      await confirmAndCreditWalletDeposit({
        depositId: dep.depositId || dep.depositCode,
        transactionReference: txId,
        verifiedAmountMinor: amountMinor,
        verifiedCurrency: payload.currency ?? 'USD',
        verificationSource: 'PROVIDER_WEBHOOK',
        verifiedBy: 'webhook:evc_plus',
        webhookFingerprint: fingerprint({ paymentCode, txId, amountMinor }),
      });
    } else {
      await finalizeVerifiedPayment({
        paymentCode,
        providerReference: txId,
        verifiedAmountMinor: amountMinor,
        verifiedCurrency: payload.currency ?? 'USD',
        verificationSource: 'PROVIDER_WEBHOOK',
        verifiedBy: 'webhook:evc_plus',
        webhookFingerprint: fingerprint({ paymentCode, txId, amountMinor }),
      });
    }
  }

  return { duplicate: false };
}

export async function processBinancePayWebhook(params: {
  rawBody: string;
  timestamp: string | undefined;
  nonce: string | undefined;
  signature: string | undefined;
}) {
  const valid = binanceClient.verifyBinancePayWebhook({
    timestamp: params.timestamp,
    nonce: params.nonce,
    signature: params.signature,
    rawBody: params.rawBody,
  });

  if (!valid) {
    await recordAudit({
      actor: 'webhook:forged',
      action: 'security.forged_binance_webhook',
      entityType: 'Webhook',
      entityId: 'binance_pay',
    });
    throw AppError.unauthorized('Invalid Binance Pay webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
  }

  const eventKey = `binance_pay:${params.nonce}`;
  try {
    await WebhookEvent.create({
      eventKey,
      provider: 'BINANCE_PAY',
      eventType: 'PAY_NOTIFICATION',
    });
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
      return { duplicate: true };
    }
    throw err;
  }

  const outer = JSON.parse(params.rawBody) as {
    bizType?: string;
    bizStatus?: string;
    data?: string | Record<string, unknown>;
  };

  if (outer.bizType === 'PAY' && outer.bizStatus === 'PAY_SUCCESS') {
    const inner =
      typeof outer.data === 'string'
        ? (JSON.parse(outer.data) as Record<string, unknown>)
        : (outer.data ?? {});
    const merchantTradeNo = String(inner.merchantTradeNo ?? '');
    const transactionId = String(inner.transactionId ?? outer.bizStatus);
    const totalFee = String(inner.totalFee ?? inner.orderAmount ?? '0');
    const currency = String(inner.currency ?? 'USDT');

    if (merchantTradeNo) {
      const dep = await WalletDeposit.findOne({
        $or: [
          { depositId: merchantTradeNo },
          { depositCode: merchantTradeNo },
          { paymentCode: merchantTradeNo },
        ],
      });
      if (dep && !dep.paymentCode) {
        await confirmAndCreditWalletDeposit({
          depositId: dep.depositId || dep.depositCode,
          transactionReference: transactionId,
          verifiedAmountMinor: toMinor(totalFee, 2),
          verifiedCurrency: currency,
          verificationSource: 'PROVIDER_WEBHOOK',
          verifiedBy: 'webhook:binance_pay',
          webhookFingerprint: sha256Hex(params.rawBody),
        });
      } else {
        await finalizeVerifiedPayment({
          paymentCode: merchantTradeNo,
          providerReference: transactionId,
          verifiedAmountMinor: toMinor(totalFee, 2),
          verifiedCurrency: currency,
          verificationSource: 'PROVIDER_WEBHOOK',
          verifiedBy: 'webhook:binance_pay',
          webhookFingerprint: sha256Hex(params.rawBody),
        });
      }
    }
  }

  return { duplicate: false };
}

// --- Payment Queries (Enriched for SSoma Customer & Admin Dashboards) -------

export interface EnrichedPaymentDTO {
  _id: string;
  paymentCode: string;
  purpose?: 'ORDER' | 'WALLET_TOPUP';
  orderCode: string;
  depositCode?: string | null;
  userClerkId: string;
  method: PaymentMethod;
  binanceMode?: string | null;
  sifaloGateway?: string | null;
  sifaloPaymentType?: string | null;
  status: PaymentStatus;
  amount: number;
  currency: string;
  reference?: string | null;
  providerSid?: string | null;
  providerCheckoutUrl?: string | null;
  providerResponseCode?: string | null;
  providerResponseMessage?: string | null;
  transactionId: string;
  ledgerTransactionId?: string | null;
  payerPhone?: string | null;
  network?: string | null;
  customerClaim?: PaymentDoc['customerClaim'];
  verifiedBy?: string | null;
  verificationSource?: string | null;
  reviewNote?: string | null;
  verifiedAt?: Date | null;
  paidAt?: Date | null;
  cancelledAt?: Date | null;
  paymentDate?: Date | null;
  createdAt?: Date | null;
  updatedAt?: Date | null;
  customer: {
    clerkUserId: string;
    email: string | null;
    fullName: string | null;
    phone: string | null;
    telegramId: string | null;
    telegramUsername: string | null;
  };
}

async function enrichPaymentRecords(payments: PaymentDoc[]): Promise<EnrichedPaymentDTO[]> {
  if (payments.length === 0) return [];
  const clerkIds = [...new Set(payments.map((p) => p.userClerkId).filter(Boolean))];
  const paymentCodes = payments.map((p) => p.paymentCode);

  const [users, txs] = await Promise.all([
    User.find({ clerkUserId: { $in: clerkIds } })
      .select('clerkUserId email fullName phone telegramUserId telegramUsername')
      .lean(),
    Transaction.find({ paymentCode: { $in: paymentCodes }, type: 'PAYMENT_CAPTURED' })
      .select('_id paymentCode reference createdAt')
      .lean(),
  ]);

  const userMap = new Map(users.map((u) => [u.clerkUserId, u]));
  const txMap = new Map(txs.map((t) => [t.paymentCode, t]));

  return payments.map((p) => {
    const obj = p.toObject();
    const u = userMap.get(p.userClerkId);
    const tx = txMap.get(p.paymentCode);
    const txId =
      p.providerSid ||
      p.reference ||
      p.customerClaim?.reference ||
      p.customerClaim?.txHash ||
      p.paymentCode;

    return {
      ...obj,
      _id: String(p._id),
      method: p.method as PaymentMethod,
      status: p.status as PaymentStatus,
      transactionId: txId,
      ledgerTransactionId: tx ? String(tx._id) : null,
      paymentDate: p.paidAt || p.verifiedAt || p.createdAt,
      customer: {
        clerkUserId: p.userClerkId,
        email: u?.email ?? null,
        fullName: u?.fullName ?? null,
        phone: p.payerPhone || p.customerClaim?.payerPhone || u?.phone || null,
        telegramId: u?.telegramUserId ?? (p.userClerkId.startsWith('tg:') ? p.userClerkId.slice(3) : null),
        telegramUsername: u?.telegramUsername ?? null,
      },
    };
  });
}

export async function listCustomerPayments(
  userClerkId: string,
  page = 1,
  limit = 15,
): Promise<Paged<EnrichedPaymentDTO>> {
  const { page: p, limit: l, skip } = pageParams(page, limit, 50);
  const filter = { userClerkId };
  const [rawItems, total] = await Promise.all([
    Payment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(l),
    Payment.countDocuments(filter),
  ]);
  const items = await enrichPaymentRecords(rawItems);
  return { items, total, page: p, limit: l, hasMore: skip + items.length < total };
}

export async function listAdminPayments(params: {
  page?: number;
  limit?: number;
  status?: PaymentStatus;
  method?: PaymentMethod;
  search?: string;
}): Promise<Paged<EnrichedPaymentDTO>> {
  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 20, 100);
  const filter: Record<string, unknown> = {};
  if (params.status) filter.status = params.status;
  if (params.method) filter.method = params.method;
  if (params.search?.trim()) {
    const rawSearch = params.search.trim();
    const handleSearch = rawSearch.replace(/^@+/, '');
    const escaped = rawSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedHandle = handleSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(escaped, 'i');
    const handleRx = new RegExp(escapedHandle || escaped, 'i');
    const matchingUsers = await User.find({
      $or: [
        { email: rx },
        { fullName: rx },
        { phone: rx },
        { telegramUserId: handleRx },
        { telegramUsername: handleRx },
      ],
    })
      .select('clerkUserId')
      .limit(50)
      .lean();
    const userIds = matchingUsers.map((u) => u.clerkUserId);
    filter.$or = [
      { paymentCode: rx },
      { orderCode: rx },
      { reference: rx },
      { providerSid: rx },
      { payerPhone: rx },
      { userClerkId: rx },
      ...(userIds.length > 0 ? [{ userClerkId: { $in: userIds } }] : []),
    ];
  }

  const [rawItems, total] = await Promise.all([
    Payment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Payment.countDocuments(filter),
  ]);

  const items = await enrichPaymentRecords(rawItems);
  return { items, total, page, limit, hasMore: skip + items.length < total };
}
