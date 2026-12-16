import { env } from '../config/env.js';
import {
  AuditLog,
  Payment,
  Transaction,
  WalletDeposit,
  WebhookEvent,
  getSettings,
  type PaymentMethod,
  type PaymentStatus,
  type TopUpPaymentMethod,
  type VerificationSource,
  type WalletDepositDoc,
} from '../models/index.js';
import { TOPUP_PAYMENT_METHODS } from '../utils/domain.js';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { fromMinor, toMinor } from '../utils/money.js';
import { fingerprint, sha256Hex } from '../utils/security.js';
import { evcClient } from '../integrations/evc/evcClient.js';
import {
  binanceClient,
  OFFICIAL_USDT_CONTRACTS,
  type UsdtNetwork,
} from '../integrations/binance/binanceClient.js';
import {
  classifySifaloOutcome,
  maskSifaloAccount,
  scrubSensitiveMessage,
  sifaloClient,
  type SifaloDiagnosticCategory,
  type SifaloGatewayChannel,
  type SifaloVerifyResult,
} from '../integrations/sifalo/sifaloClient.js';
import { recordAudit } from './auditService.js';
import { dispatchNotification } from './notificationService.js';
import {
  creditWalletAtomic,
  ensureCustomerWallet,
  generateDepositCode,
  runWithWalletTransaction,
} from './walletService.js';

const SIFALO_DEPOSIT_INLINE_GRACE_MS = 4_000;
const inFlightDepositCharges = new Map<string, Promise<void>>();

export function isWalletDepositChargeInFlight(depositId: string): boolean {
  return inFlightDepositCharges.has(depositId);
}

export interface SifaloDiagnosticEventInput {
  source: 'GATEWAY_INIT' | 'GATEWAY_CHARGE' | 'VERIFY_API' | 'WEBHOOK' | 'TIMEOUT_RECOVERY';
  httpStatus?: number | null;
  durationMs?: number | null;
  providerCode?: string | null;
  providerStatus?: string | null;
  category?: SifaloDiagnosticCategory | string | null;
  sid?: string | null;
  orderId?: string | null;
  paymentType?: string | null;
  maskedAccount?: string | null;
  amount?: string | null;
  currency?: string | null;
  message?: string | null;
  webhookEventKey?: string | null;
}

export async function recordWalletDepositDiagnosticEvent(
  depositRef: string,
  ev: SifaloDiagnosticEventInput,
): Promise<void> {
  const now = new Date();
  const cleanMessage = scrubSensitiveMessage(ev.message);
  const category =
    ev.category ||
    classifySifaloOutcome({
      code: ev.providerCode,
      rawStatus: ev.providerStatus,
      responseMessage: cleanMessage,
    });

  const setUpdate: Record<string, unknown> = {
    diagnosticCategory: category,
  };
  if (typeof ev.httpStatus === 'number') {
    setUpdate.lastHttpStatus = ev.httpStatus;
  }
  if (ev.source === 'VERIFY_API') {
    setUpdate.lastVerifiedAt = now;
  }
  if (ev.source === 'WEBHOOK') {
    setUpdate.lastWebhookAt = now;
    if (ev.webhookEventKey) {
      setUpdate.lastWebhookEventKey = ev.webhookEventKey;
    }
  }

  await WalletDeposit.updateOne(
    { $or: [{ depositId: depositRef }, { depositCode: depositRef }] },
    {
      $set: setUpdate,
      ...(ev.source === 'VERIFY_API' ? { $inc: { verificationAttempts: 1 } } : {}),
      $push: {
        diagnosticEvents: {
          $each: [
            {
              at: now,
              source: ev.source,
              ...(typeof ev.httpStatus === 'number' ? { httpStatus: ev.httpStatus } : {}),
              ...(typeof ev.durationMs === 'number' ? { durationMs: ev.durationMs } : {}),
              ...(ev.providerCode ? { providerCode: String(ev.providerCode) } : {}),
              ...(ev.providerStatus ? { providerStatus: String(ev.providerStatus) } : {}),
              ...(category ? { category } : {}),
              ...(ev.sid ? { sid: String(ev.sid) } : {}),
              ...(ev.orderId ? { orderId: String(ev.orderId) } : {}),
              ...(ev.paymentType ? { paymentType: String(ev.paymentType) } : {}),
              ...(ev.maskedAccount ? { maskedAccount: String(ev.maskedAccount) } : {}),
              ...(ev.amount ? { amount: String(ev.amount) } : {}),
              ...(ev.currency ? { currency: String(ev.currency) } : {}),
              ...(cleanMessage ? { message: cleanMessage } : {}),
            },
          ],
          $slice: -25,
        },
      },
    },
  ).catch(() => undefined);
}

/**
 * Requirement 6: Do not initiate another direct mobile-money charge until any previous
 * unresolved Sifalo e-Wallet transaction for this customer/phone is resolved.
 */
async function assertNoUnresolvedSifaloDepositCharge(params: {
  userClerkId: string;
  payerPhone?: string;
  channel: SifaloGatewayChannel;
  currentIdempotencyKey?: string;
}): Promise<void> {
  if (params.channel === 'checkout') return;

  const normalizedPhone = params.payerPhone?.trim()
    ? sifaloClient.normalizeWalletAccount(params.payerPhone, params.channel)
    : undefined;

  const recentCutoff = new Date(Date.now() - 15 * 60_000);
  const ownerOrPhone: Record<string, unknown>[] = [
    { userId: params.userClerkId },
    { userClerkId: params.userClerkId },
  ];
  if (normalizedPhone) {
    ownerOrPhone.push({ payerPhone: normalizedPhone });
  }

  const unresolvedCandidates = await WalletDeposit.find({
    ...(params.currentIdempotencyKey ? { idempotencyKey: { $ne: params.currentIdempotencyKey } } : {}),
    $and: [
      { $or: ownerOrPhone },
      { $or: [{ paymentProvider: 'SIFALO_PAY' }, { method: 'SIFALO_PAY' }] },
      { $or: [{ paymentStatus: 'PROCESSING' }, { status: 'PROCESSING' }] },
    ],
    sifaloGateway: { $in: ['waafi', 'edahab', 'pbwallet'] },
    createdAt: { $gte: recentCutoff },
  })
    .sort({ createdAt: -1 })
    .limit(3);

  for (const prev of unresolvedCandidates) {
    const prevRef = prev.depositId || prev.depositCode;
    if (inFlightDepositCharges.has(prevRef)) {
      throw AppError.conflict(
        `A Sifalo Pay mobile approval prompt is already active on your phone (Deposit ${prevRef}). Please approve or verify that transaction before starting another charge.`,
        'SIFALO_CHARGE_ALREADY_PENDING',
      );
    }

    // Reconcile the previous PROCESSING deposit via Sifalo verify.php before allowing a new charge
    try {
      const checked = await verifyCustomerWalletDepositSifalo({
        isAdmin: true,
        depositCode: prevRef,
      });
      if (checked.status === 'COMPLETED' || checked.status === 'FAILED') {
        continue;
      }
      if (checked.providerCode === '603') {
        throw AppError.conflict(
          `Previous Sifalo Pay deposit (${prevRef}) is still awaiting mobile phone approval (code 603). Complete or cancel it before starting a new charge.`,
          'SIFALO_CHARGE_ALREADY_PENDING',
        );
      }
      // If not in-flight and verify.php returned notFoundYet (no active 603 session at Sifalo), expire stale lock
      prev.paymentStatus = 'EXPIRED';
      prev.status = 'EXPIRED';
      prev.reviewNote = 'Superseded after verifying no pending session existed on Sifalo Pay.';
      await prev.save();
    } catch (err) {
      if (err instanceof AppError && err.code === 'SIFALO_CHARGE_ALREADY_PENDING') {
        throw err;
      }
      // If verify.php is unreachable while a recent deposit with a known SID is unresolved, fail safe!
      if (prev.sifaloSid) {
        throw AppError.conflict(
          `Unable to confirm whether previous Sifalo Pay transaction (${prevRef}, SID ${prev.sifaloSid}) settled. Please click Verify on ${prevRef} before initiating another charge.`,
          'SIFALO_PREVIOUS_STATUS_UNCERTAIN',
        );
      }
    }
  }
}

/**
 * Projects a dedicated `WalletDeposit` record into a backward-compatible payment view
 * WITHOUT creating or depending on a product `Order` or `Payment` document.
 */
export function buildDepositPaymentView(deposit: WalletDepositDoc) {
  const depositRef = deposit.depositId || deposit.depositCode;
  return {
    _id: String(deposit._id),
    paymentCode: deposit.paymentCode || depositRef,
    transactionId:
      deposit.sifaloSid ||
      deposit.transactionReference ||
      deposit.providerReference ||
      deposit.customerClaim?.reference ||
      deposit.customerClaim?.txHash ||
      depositRef,
    purpose: 'WALLET_TOPUP' as const,
    orderCode: depositRef,
    depositId: depositRef,
    depositCode: depositRef,
    userId: deposit.userId || deposit.userClerkId,
    userClerkId: deposit.userClerkId || deposit.userId,
    method: (deposit.paymentProvider || deposit.method) as TopUpPaymentMethod,
    paymentProvider: (deposit.paymentProvider || deposit.method) as TopUpPaymentMethod,
    binanceMode: deposit.binanceMode ?? null,
    sifaloGateway: deposit.sifaloGateway ?? null,
    sifaloPaymentType: deposit.sifaloPaymentType ?? null,
    sifaloSid: deposit.sifaloSid ?? null,
    providerSid: deposit.sifaloSid ?? null,
    providerCheckoutUrl: deposit.providerCheckoutUrl ?? null,
    providerResponseCode: deposit.providerResponseCode ?? null,
    providerResponseMessage: deposit.providerResponseMessage ?? null,
    status: (deposit.paymentStatus || deposit.status) as PaymentStatus,
    paymentStatus: (deposit.paymentStatus || deposit.status) as PaymentStatus,
    amount: deposit.amount,
    currency: deposit.currency ?? 'USD',
    reference: deposit.transactionReference || deposit.providerReference || null,
    payerPhone: deposit.payerPhone ?? null,
    network: deposit.network ?? null,
    verifiedBy: deposit.verifiedBy ?? null,
    verificationSource: deposit.verificationSource ?? null,
    reviewNote: deposit.reviewNote ?? null,
    verifiedAt: deposit.confirmedAt || deposit.creditedAt || null,
    paidAt: deposit.confirmedAt || deposit.creditedAt || null,
    confirmedAt: deposit.confirmedAt || deposit.creditedAt || null,
    cancelledAt: deposit.cancelledAt ?? null,
    createdAt: deposit.createdAt,
    updatedAt: deposit.updatedAt,
  };
}

/**
 * Cross-flow anti-replay check across BOTH `WalletDeposit` (Flow B) and `Payment` (Flow A)
 * so a Sifalo `sid`, EVC SMS reference, or blockchain `txHash` can NEVER be used twice
 * across deposits or product orders.
 */
export async function assertDepositReferenceNotReused(params: {
  provider: PaymentMethod;
  reference: string;
  currentDepositId: string;
  legacyPaymentCode?: string | null;
}): Promise<void> {
  const cleanRef = params.reference.trim();
  if (!cleanRef) return;

  const [otherDeposit, otherOrderPayment] = await Promise.all([
    WalletDeposit.findOne({
      depositCode: { $ne: params.currentDepositId },
      depositId: { $ne: params.currentDepositId },
      $or: [
        { sifaloSid: cleanRef },
        { transactionReference: cleanRef },
        { providerReference: cleanRef },
      ],
    }).lean(),
    Payment.findOne({
      method: params.provider,
      ...(params.legacyPaymentCode ? { paymentCode: { $ne: params.legacyPaymentCode } } : {}),
      orderCode: { $ne: params.currentDepositId },
      depositCode: { $ne: params.currentDepositId },
      $or: [{ reference: cleanRef }, { providerSid: cleanRef }],
    }).lean(),
  ]);

  if (otherDeposit || otherOrderPayment) {
    throw AppError.conflict(
      'This transaction reference or Sifalo SID has already been processed or claimed on another transaction.',
      'DUPLICATE_PAYMENT_REFERENCE',
    );
  }
}

/**
 * Atomically marks a verified `WalletDeposit` as `COMPLETED`, sets `confirmedAt`,
 * credits the owning customer's `Wallet`, and appends an immutable `WalletTransaction`
 * inside a MongoDB transaction (or atomic CAS lock on standalone MongoDB).
 */
export async function confirmAndCreditWalletDeposit(params: {
  depositId: string;
  transactionReference: string;
  sifaloSid?: string;
  sifaloPaymentType?: string;
  providerResponseCode?: string;
  providerResponseMessage?: string;
  payerAccount?: string;
  verifiedAmountMinor: number;
  verifiedCurrency: string;
  verificationSource: VerificationSource;
  verifiedBy: string;
  webhookFingerprint?: string;
  reviewNote?: string;
}): Promise<{ deposit: WalletDepositDoc; credited: boolean }> {
  const current = await WalletDeposit.findOne({
    $or: [{ depositId: params.depositId }, { depositCode: params.depositId }],
  });
  if (!current) {
    throw AppError.notFound('Wallet deposit record not found', 'DEPOSIT_NOT_FOUND');
  }

  const depositRef = current.depositId || current.depositCode;
  const ownerUserId = (current.userId || current.userClerkId || '').trim();
  if (!ownerUserId) {
    throw AppError.conflict('Wallet deposit has no valid owning customer ID', 'INVALID_DEPOSIT_OWNER');
  }

  if (current.paymentStatus === 'COMPLETED' || current.status === 'COMPLETED') {
    // Ensure wallet credit ledger exists idempotently even if a prior crash happened mid-flight
    const ensured = await creditWalletAtomic({
      userClerkId: ownerUserId,
      amountMinor: current.amount,
      type: 'DEPOSIT',
      dedupeKey: `wallet_deposit:${depositRef}`,
      actor: params.verifiedBy,
      reference: params.transactionReference || depositRef,
      depositCode: depositRef,
      paymentCode: current.paymentCode || undefined,
      note: `Wallet deposit verified via ${params.verificationSource} (${current.paymentProvider || current.method})`,
    });
    return { deposit: current, credited: !ensured.duplicate };
  }

  const normalizedCurrency = params.verifiedCurrency.trim().toUpperCase();
  const provider = (current.paymentProvider || current.method) as TopUpPaymentMethod;
  if (provider === 'SIFALO_PAY' && normalizedCurrency !== 'USD') {
    await recordAudit({
      actor: params.verifiedBy,
      action: 'security.sifalo_currency_mismatch',
      entityType: 'WalletDeposit',
      entityId: depositRef,
      meta: {
        depositId: depositRef,
        expectedCurrency: 'USD',
        receivedCurrency: normalizedCurrency,
        sid: params.sifaloSid ?? null,
      },
    });
    throw AppError.unprocessable(
      `Sifalo Pay currency mismatch (expected USD, received ${normalizedCurrency}).`,
      'SIFALO_CURRENCY_MISMATCH',
    );
  }
  if (normalizedCurrency !== 'USD' && normalizedCurrency !== 'USDT') {
    throw AppError.unprocessable(
      `Unsupported deposit settlement currency ${params.verifiedCurrency}`,
      'CURRENCY_MISMATCH',
    );
  }

  if (params.verifiedAmountMinor < current.amount) {
    await recordAudit({
      actor: params.verifiedBy,
      action: 'security.payment_amount_mismatch',
      entityType: 'WalletDeposit',
      entityId: depositRef,
      meta: {
        depositId: depositRef,
        expectedMinor: current.amount,
        receivedMinor: params.verifiedAmountMinor,
      },
    });
    throw AppError.unprocessable(
      `Verified payment amount ($${fromMinor(params.verifiedAmountMinor)}) is less than deposit amount ($${fromMinor(current.amount)}).`,
      'PAYMENT_AMOUNT_MISMATCH',
    );
  }

  const cleanTxRef = params.transactionReference.trim() || params.sifaloSid?.trim() || depositRef;
  const cleanSid = params.sifaloSid?.trim() || undefined;

  await assertDepositReferenceNotReused({
    provider,
    reference: cleanTxRef,
    currentDepositId: depositRef,
    legacyPaymentCode: current.paymentCode,
  });
  if (cleanSid && cleanSid !== cleanTxRef) {
    await assertDepositReferenceNotReused({
      provider: 'SIFALO_PAY',
      reference: cleanSid,
      currentDepositId: depositRef,
      legacyPaymentCode: current.paymentCode,
    });
  }

  const now = new Date();
  const { updatedDeposit, creditRes } = await runWithWalletTransaction(async (session) => {
    const depDoc = await WalletDeposit.findOneAndUpdate(
      {
        $or: [{ depositId: depositRef }, { depositCode: depositRef }],
      },
      {
        $set: {
          depositId: depositRef,
          depositCode: depositRef,
          userId: ownerUserId,
          userClerkId: ownerUserId,
          paymentProvider: provider,
          method: provider,
          paymentStatus: 'COMPLETED',
          status: 'COMPLETED',
          transactionReference: cleanTxRef,
          providerReference: cleanTxRef,
          ...(cleanSid ? { sifaloSid: cleanSid } : {}),
          ...(params.sifaloPaymentType ? { sifaloPaymentType: params.sifaloPaymentType } : {}),
          ...(params.providerResponseCode ? { providerResponseCode: params.providerResponseCode } : {}),
          ...(params.providerResponseMessage
            ? { providerResponseMessage: params.providerResponseMessage.slice(0, 400) }
            : {}),
          ...(params.payerAccount && !current.payerPhone ? { payerPhone: params.payerAccount } : {}),
          ...(params.webhookFingerprint ? { webhookFingerprint: params.webhookFingerprint } : {}),
          ...(params.reviewNote ? { reviewNote: params.reviewNote } : {}),
          verificationSource: params.verificationSource,
          verifiedBy: params.verifiedBy,
          confirmedAt: now,
          creditedAt: now,
        },
      },
      { returnDocument: 'after', ...(session ? { session } : {}) },
    );

    if (!depDoc) {
      throw AppError.notFound('Wallet deposit record not found during confirmation', 'DEPOSIT_NOT_FOUND');
    }

    const creditResult = await creditWalletAtomic({
      userClerkId: ownerUserId,
      amountMinor: depDoc.amount,
      type: 'DEPOSIT',
      dedupeKey: `wallet_deposit:${depositRef}`,
      actor: params.verifiedBy,
      reference: cleanTxRef,
      depositCode: depositRef,
      paymentCode: depDoc.paymentCode || undefined,
      note: `Wallet deposit verified via ${params.verificationSource} (${provider})`,
      session,
    });

    return { updatedDeposit: depDoc, creditRes: creditResult };
  });

  // Also keep legacy Payment row synced if this deposit originated prior to separation
  if (updatedDeposit.paymentCode) {
    await Payment.updateOne(
      { paymentCode: updatedDeposit.paymentCode, status: { $ne: 'COMPLETED' } },
      {
        $set: {
          status: 'COMPLETED',
          reference: cleanTxRef,
          ...(cleanSid ? { providerSid: cleanSid } : {}),
          ...(params.sifaloPaymentType ? { sifaloPaymentType: params.sifaloPaymentType } : {}),
          ...(params.providerResponseCode ? { providerResponseCode: params.providerResponseCode } : {}),
          ...(params.providerResponseMessage
            ? { providerResponseMessage: params.providerResponseMessage.slice(0, 400) }
            : {}),
          verificationSource: params.verificationSource,
          verifiedBy: params.verifiedBy,
          verifiedAt: now,
          paidAt: now,
        },
      },
    ).catch(() => undefined);
  }

  // Immutable platform financial transaction capture record
  await Transaction.create({
    orderCode: depositRef,
    paymentCode: updatedDeposit.paymentCode || depositRef,
    userClerkId: ownerUserId,
    type: 'PAYMENT_CAPTURED',
    method: provider,
    reference: cleanTxRef,
    amount: updatedDeposit.amount,
    currency: 'USD',
    dedupeKey: `capture:${depositRef}`,
    note: `Wallet deposit verified via ${params.verificationSource} (${params.verifiedBy})`,
  }).catch((err: unknown) => {
    if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
      return;
    }
    throw err;
  });

  if (!creditRes.duplicate) {
    await recordAudit({
      actor: params.verifiedBy,
      action: 'wallet.deposit_credited',
      entityType: 'WalletDeposit',
      entityId: depositRef,
      meta: {
        depositId: depositRef,
        userId: ownerUserId,
        amountMinor: updatedDeposit.amount,
        sifaloSid: cleanSid ?? null,
        transactionReference: cleanTxRef,
        paymentProvider: provider,
        verificationSource: params.verificationSource,
        balanceAfterMinor: creditRes.wallet.availableBalanceMinor,
      },
    });

    await dispatchNotification({
      userClerkId: ownerUserId,
      type: 'WALLET_CREDITED',
      title: 'Wallet Top-Up Confirmed',
      body: `$${fromMinor(updatedDeposit.amount)} USD has been credited to your SSoma wallet (Deposit: ${depositRef}). Available balance: $${fromMinor(creditRes.wallet.availableBalanceMinor)}.`,
    });
  }

  return { deposit: updatedDeposit, credited: !creditRes.duplicate };
}

/**
 * Applies Sifalo Pay status updates (`PAID` | `PROCESSING` | `FAILED` | `PENDING`)
 * directly to a dedicated `WalletDeposit` record without requiring any product `Order`.
 */
export async function applySifaloDepositTransition(params: {
  deposit: WalletDepositDoc;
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
}): Promise<WalletDepositDoc> {
  const { deposit } = params;
  const depositRef = deposit.depositId || deposit.depositCode;
  const cleanSid = params.sid?.trim() || undefined;
  const cleanProviderOrderId = params.orderIdFromProvider?.trim() || undefined;

  if (cleanSid) {
    await assertDepositReferenceNotReused({
      provider: 'SIFALO_PAY',
      reference: cleanSid,
      currentDepositId: depositRef,
      legacyPaymentCode: deposit.paymentCode,
    });
  }

  if (
    cleanProviderOrderId &&
    cleanProviderOrderId !== depositRef &&
    cleanProviderOrderId !== deposit.depositCode &&
    cleanProviderOrderId !== deposit.paymentCode
  ) {
    await recordAudit({
      actor: params.verifiedBy,
      action: 'security.sifalo_reference_mismatch',
      entityType: 'WalletDeposit',
      entityId: depositRef,
      meta: {
        expectedDepositId: depositRef,
        receivedOrderId: cleanProviderOrderId,
        sid: cleanSid ?? null,
      },
    });
    throw AppError.conflict(
      'Sifalo Pay transaction belongs to a different reference.',
      'SIFALO_ORDER_MISMATCH',
    );
  }

  // CRITICAL: If Sifalo verify.php reports "order_id not found" (`notFoundYet`),
  // no transaction record exists at Sifalo yet (e.g. Hosted Checkout still open or USSD PIN prompt active).
  // NEVER mark the deposit FAILED!
  if (params.notFoundYet) {
    let dirtyRecovery = false;
    if (
      (deposit.paymentStatus === 'FAILED' || deposit.status === 'FAILED') &&
      /order_id\s+not\s+found/i.test(deposit.reviewNote || deposit.providerResponseMessage || '')
    ) {
      const targetStatus: PaymentStatus =
        deposit.sifaloGateway && deposit.sifaloGateway !== 'checkout' ? 'PROCESSING' : 'PENDING';
      deposit.paymentStatus = targetStatus;
      deposit.status = targetStatus;
      deposit.reviewNote = undefined;
      deposit.providerResponseMessage =
        'Waiting for customer payment confirmation on Sifalo Pay.';
      dirtyRecovery = true;
    }
    if (dirtyRecovery) {
      await deposit.save();
    }
    return deposit;
  }

  if (params.verifiedCurrency) {
    const gotCurr = params.verifiedCurrency.trim().toUpperCase();
    const expectedCurr = (deposit.currency ?? 'USD').toUpperCase();
    if (gotCurr !== expectedCurr) {
      await recordAudit({
        actor: params.verifiedBy,
        action: 'security.sifalo_currency_mismatch',
        entityType: 'WalletDeposit',
        entityId: depositRef,
        meta: {
          depositId: depositRef,
          expectedCurrency: expectedCurr,
          receivedCurrency: gotCurr,
          sid: cleanSid ?? null,
        },
      });
      throw AppError.unprocessable(
        `Sifalo Pay currency mismatch (expected ${expectedCurr}, received ${gotCurr}).`,
        'SIFALO_CURRENCY_MISMATCH',
      );
    }
  }

  let dirtyMeta = false;
  if (cleanSid && deposit.sifaloSid !== cleanSid) {
    deposit.sifaloSid = cleanSid;
    dirtyMeta = true;
  }
  if (params.paymentType && deposit.sifaloPaymentType !== params.paymentType) {
    deposit.sifaloPaymentType = params.paymentType;
    dirtyMeta = true;
  }
  if (params.codeStr && deposit.providerResponseCode !== params.codeStr) {
    deposit.providerResponseCode = params.codeStr;
    dirtyMeta = true;
  }
  if (params.responseMessage && deposit.providerResponseMessage !== params.responseMessage) {
    deposit.providerResponseMessage = params.responseMessage.slice(0, 400);
    dirtyMeta = true;
  }
  if (params.account && !deposit.payerPhone) {
    deposit.payerPhone = params.account;
    dirtyMeta = true;
  }
  if (dirtyMeta) {
    await deposit.save();
  }

  if (params.status === 'PAID') {
    const providerRef = cleanSid || deposit.sifaloSid || depositRef;
    const confirmed = await confirmAndCreditWalletDeposit({
      depositId: depositRef,
      transactionReference: providerRef,
      sifaloSid: cleanSid || deposit.sifaloSid || undefined,
      sifaloPaymentType: params.paymentType || deposit.sifaloPaymentType || undefined,
      providerResponseCode: params.codeStr || '601',
      providerResponseMessage: params.responseMessage,
      payerAccount: params.account,
      verifiedAmountMinor: params.verifiedAmountMinor ?? -1,
      verifiedCurrency: params.verifiedCurrency ?? deposit.currency ?? 'USD',
      verificationSource: params.verificationSource,
      verifiedBy: params.verifiedBy,
      webhookFingerprint: params.webhookFingerprint,
    });
    return confirmed.deposit;
  }

  if (params.status === 'PROCESSING') {
    if (deposit.paymentStatus === 'PENDING' || deposit.status === 'PENDING') {
      deposit.paymentStatus = 'PROCESSING';
      deposit.status = 'PROCESSING';
      await deposit.save();
    }
    return deposit;
  }

  if (params.status === 'FAILED') {
    if (
      deposit.paymentStatus === 'COMPLETED' ||
      deposit.status === 'COMPLETED' ||
      deposit.paymentStatus === 'REFUNDED' ||
      deposit.status === 'REFUNDED'
    ) {
      return deposit;
    }
    const reason =
      params.responseMessage?.trim() && params.responseMessage.trim() !== ':'
        ? params.responseMessage.trim()
        : `Sifalo Pay declined deposit (${params.codeStr || '600'})`;

    if (deposit.paymentStatus !== 'FAILED' || deposit.status !== 'FAILED') {
      deposit.paymentStatus = 'FAILED';
      deposit.status = 'FAILED';
      deposit.reviewNote = reason;
      deposit.verifiedBy = params.verifiedBy;
      deposit.verificationSource = params.verificationSource;
      if (cleanSid) {
        deposit.transactionReference = cleanSid;
        deposit.providerReference = cleanSid;
      }
      await deposit.save();

      if (deposit.paymentCode) {
        await Payment.updateOne(
          { paymentCode: deposit.paymentCode, status: { $nin: ['COMPLETED', 'REFUNDED'] } },
          {
            $set: {
              status: 'FAILED',
              ...(cleanSid ? { providerSid: cleanSid } : {}),
              providerResponseCode: params.codeStr || '600',
              providerResponseMessage: reason,
              reviewNote: reason,
              verifiedBy: params.verifiedBy,
              verificationSource: params.verificationSource,
            },
          },
        ).catch(() => undefined);
      }

      await recordAudit({
        actor: params.verifiedBy,
        action: 'wallet.deposit_sifalo_failed',
        entityType: 'WalletDeposit',
        entityId: depositRef,
        meta: {
          depositId: depositRef,
          sid: cleanSid ?? deposit.sifaloSid ?? null,
          code: params.codeStr ?? null,
          reason,
        },
      });

      await dispatchNotification({
        userClerkId: deposit.userId || deposit.userClerkId,
        type: 'PAYMENT_FAILED',
        title: 'Wallet Deposit Not Completed',
        body: `Your Sifalo Pay wallet deposit (${depositRef}) was not completed: ${reason}`,
      });
    } else if (/order_id\s+not\s+found/i.test(deposit.reviewNote || '')) {
      // Replace stale premature "order_id not found" note with Sifalo's actual authoritative status
      deposit.reviewNote = reason;
      if (cleanSid) {
        deposit.transactionReference = cleanSid;
        deposit.providerReference = cleanSid;
      }
      await deposit.save();

      if (deposit.paymentCode) {
        await Payment.updateOne(
          { paymentCode: deposit.paymentCode, status: { $nin: ['COMPLETED', 'REFUNDED'] } },
          {
            $set: {
              ...(cleanSid ? { providerSid: cleanSid } : {}),
              providerResponseCode: params.codeStr || '600',
              providerResponseMessage: reason,
              reviewNote: reason,
            },
          },
        ).catch(() => undefined);
      }
    }
    return deposit;
  }

  if (
    (deposit.paymentStatus === 'PENDING' || deposit.status === 'PENDING') &&
    deposit.expiresAt &&
    deposit.expiresAt.getTime() < Date.now()
  ) {
    deposit.paymentStatus = 'EXPIRED';
    deposit.status = 'EXPIRED';
    await deposit.save();
  }

  return deposit;
}

export interface InitiateWalletTopUpInput {
  userClerkId: string;
  amountMinor: number;
  method: TopUpPaymentMethod;
  payerPhone?: string;
  sifaloGateway?: SifaloGatewayChannel;
  idempotencyKey?: string;
}

/**
 * Flow B — Dedicated Wallet Deposit Initialization (independent of Product Orders).
 */
export async function initiateCustomerWalletDeposit(input: InitiateWalletTopUpInput) {
  const settings = await getSettings();
  if ((settings as { walletEnabled?: boolean }).walletEnabled === false) {
    throw AppError.serviceUnavailable(
      'Customer wallet top-ups are temporarily disabled by the administrator.',
      'WALLET_DISABLED',
    );
  }

  if (!TOPUP_PAYMENT_METHODS.includes(input.method)) {
    throw AppError.badRequest('Unsupported wallet top-up payment method', 'INVALID_PAYMENT_METHOD');
  }

  const enabledMethods = settings.enabledPaymentMethods ?? ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY'];
  if (!enabledMethods.includes(input.method)) {
    throw AppError.badRequest(
      `${input.method} is currently disabled by the platform administrator`,
      'PAYMENT_METHOD_DISABLED',
    );
  }

  if (
    !Number.isSafeInteger(input.amountMinor) ||
    input.amountMinor < 100 ||
    input.amountMinor > 500_000
  ) {
    throw AppError.badRequest(
      'Top-up amount must be between $1.00 and $5,000.00 USD.',
      'INVALID_TOPUP_AMOUNT',
    );
  }

  const wallet = await ensureCustomerWallet(input.userClerkId);
  if (wallet.isFrozen) {
    throw AppError.forbidden(
      wallet.frozenReason
        ? `Wallet is temporarily frozen: ${wallet.frozenReason}`
        : 'Your wallet is temporarily frozen. Please contact support.',
      'WALLET_FROZEN',
    );
  }

  const cleanIdempotencyKey = input.idempotencyKey?.trim().slice(0, 120) || undefined;
  let deposit: WalletDepositDoc | null = cleanIdempotencyKey
    ? await WalletDeposit.findOne({
        $or: [{ userId: input.userClerkId }, { userClerkId: input.userClerkId }],
        idempotencyKey: cleanIdempotencyKey,
      })
    : null;

  if (!deposit && input.method === 'SIFALO_PAY') {
    const requestedChannel = (input.sifaloGateway ?? 'checkout') as SifaloGatewayChannel;
    if (requestedChannel !== 'checkout' && sifaloClient.isConfigured) {
      await assertNoUnresolvedSifaloDepositCharge({
        userClerkId: input.userClerkId,
        payerPhone: input.payerPhone,
        channel: requestedChannel,
        currentIdempotencyKey: cleanIdempotencyKey,
      });
    }
  }

  if (!deposit) {
    const depositId = generateDepositCode();
    const idempKey = cleanIdempotencyKey || `topup_${depositId}`;
    const binanceMode =
      input.method === 'BINANCE'
        ? binanceClient.isBinancePayConfigured
          ? 'BINANCE_PAY'
          : 'USDT_WALLET'
        : undefined;
    const usdtNetwork: UsdtNetwork =
      (settings.usdtNetwork as UsdtNetwork | undefined) || env.BINANCE_USDT_NETWORK;
    const usdtRecipient = settings.usdtWalletAddress || env.BINANCE_USDT_WALLET;

    try {
      deposit = await WalletDeposit.create({
        depositId,
        depositCode: depositId,
        userId: input.userClerkId,
        userClerkId: input.userClerkId,
        idempotencyKey: idempKey,
        paymentProvider: input.method,
        method: input.method,
        ...(input.method === 'SIFALO_PAY'
          ? { sifaloGateway: input.sifaloGateway ?? 'checkout' }
          : {}),
        ...(binanceMode ? { binanceMode } : {}),
        ...(input.method === 'BINANCE' && binanceMode === 'USDT_WALLET'
          ? {
              network: usdtNetwork,
              token: 'USDT',
              recipient: usdtRecipient,
            }
          : {}),
        paymentStatus: 'PENDING',
        status: 'PENDING',
        amount: input.amountMinor,
        currency: 'USD',
        expiresAt: new Date(Date.now() + 45 * 60_000),
      });
    } catch (err: unknown) {
      if (
        cleanIdempotencyKey &&
        typeof err === 'object' &&
        err !== null &&
        (err as { code?: number }).code === 11000
      ) {
        deposit = await WalletDeposit.findOne({
          $or: [{ userId: input.userClerkId }, { userClerkId: input.userClerkId }],
          idempotencyKey: cleanIdempotencyKey,
        });
      } else {
        throw err;
      }
    }
  }

  if (!deposit) {
    throw new AppError('Unable to initialize wallet deposit', 500, 'DEPOSIT_INIT_FAILED');
  }

  const depositRef = deposit.depositId || deposit.depositCode;
  const currentStatus = deposit.paymentStatus || deposit.status;

  if (currentStatus === 'COMPLETED') {
    return {
      deposit,
      payment: buildDepositPaymentView(deposit),
      instructions: {
        mode: 'GATEWAY_COMPLETED' as const,
        gateway: deposit.sifaloGateway ?? undefined,
        sid: deposit.sifaloSid ?? undefined,
        amountUsd: fromMinor(deposit.amount, 2),
        paymentReference: depositRef,
        message: 'Wallet deposit has already been verified and credited.',
      },
    };
  }

  if (currentStatus === 'REVIEW') {
    throw AppError.conflict(
      'This wallet deposit is already awaiting administrator verification.',
      'PAYMENT_ALREADY_IN_PROGRESS',
    );
  }

  // --- Provider 1: Sifalo Pay (Dedicated Deposit Flow B) --------------------
  if (deposit.method === 'SIFALO_PAY' || deposit.paymentProvider === 'SIFALO_PAY') {
    const channel: SifaloGatewayChannel =
      (input.sifaloGateway ?? deposit.sifaloGateway ?? 'checkout') as SifaloGatewayChannel;

    if (!sifaloClient.isConfigured) {
      throw AppError.serviceUnavailable(
        'Sifalo Pay API credentials (SIFALO_API_USER and SIFALO_API_KEY) are not configured on the backend.',
        'SIFALO_UNCONFIGURED',
      );
    }

    if (inFlightDepositCharges.has(depositRef)) {
      return {
        deposit,
        payment: buildDepositPaymentView(deposit),
        instructions: {
          mode: 'SIFALO_WALLET_PENDING' as const,
          gateway: deposit.sifaloGateway ?? channel,
          sid: deposit.sifaloSid ?? undefined,
          amountUsd: fromMinor(deposit.amount, 2),
          paymentReference: depositRef,
          message:
            deposit.providerResponseMessage ||
            'Confirmation prompt is active on your phone/wallet. Approve it while SSOM monitors settlement.',
        },
      };
    }

    // If an earlier attempt already has a Sifalo SID or is PROCESSING, verify status first
    if (currentStatus === 'PROCESSING' || Boolean(deposit.sifaloSid)) {
      const checked = await verifyCustomerWalletDepositSifalo({
        userClerkId: input.userClerkId,
        depositCode: depositRef,
      });
      if (checked.status === 'COMPLETED') {
        return {
          deposit: checked.deposit,
          payment: checked.payment,
          instructions: {
            mode: 'GATEWAY_COMPLETED' as const,
            gateway: checked.deposit.sifaloGateway ?? channel,
            sid: checked.deposit.sifaloSid ?? undefined,
            amountUsd: fromMinor(checked.deposit.amount, 2),
            paymentReference: depositRef,
            message: 'Wallet deposit has already been verified and credited.',
          },
        };
      }
      if (checked.status === 'PROCESSING') {
        if (channel === 'checkout' && checked.deposit.providerCheckoutUrl) {
          return {
            deposit: checked.deposit,
            payment: checked.payment,
            instructions: {
              mode: 'SIFALO_HOSTED_CHECKOUT' as const,
              checkoutUrl: checked.deposit.providerCheckoutUrl,
              gateway: 'checkout' as const,
              environment: sifaloClient.environment,
              amountUsd: fromMinor(checked.deposit.amount, 2),
              paymentReference: depositRef,
              steps: [
                'Proceed to Sifalo Pay official encrypted checkout.',
                'Choose Visa/Mastercard, Waafi (EVC Plus / ZAAD / SAHAL), eDahab, or Premier Wallet.',
                'Once payment succeeds, Sifalo redirects you back to SSoma for automatic wallet credit.',
              ],
            },
          };
        }
        return {
          deposit: checked.deposit,
          payment: checked.payment,
          instructions: {
            mode: 'SIFALO_WALLET_PENDING' as const,
            gateway: checked.deposit.sifaloGateway ?? channel,
            sid: checked.deposit.sifaloSid ?? undefined,
            amountUsd: fromMinor(checked.deposit.amount, 2),
            paymentReference: depositRef,
            message:
              checked.deposit.providerResponseMessage ||
              'Deposit is still processing on Sifalo Pay. Approve the prompt on your phone, then verify status.',
          },
        };
      }
    }

    if (channel === 'checkout') {
      if (!deposit.providerCheckoutUrl) {
        const session = await sifaloClient.createHostedCheckoutSession({
          referenceId: depositRef,
          depositId: depositRef,
          amountMinor: deposit.amount,
          currency: deposit.currency ?? 'USD',
        });
        deposit.sifaloGateway = 'checkout';
        deposit.providerPrepayId = session.key;
        deposit.providerCheckoutUrl = session.checkoutUrl;
        deposit.lastHttpStatus = session.httpStatus;
        deposit.diagnosticCategory = session.sanitizedProvider.category;
        await deposit.save();

        await recordWalletDepositDiagnosticEvent(depositRef, {
          source: 'GATEWAY_INIT',
          httpStatus: session.httpStatus,
          durationMs: session.durationMs,
          category: session.sanitizedProvider.category,
          orderId: depositRef,
          amount: fromMinor(deposit.amount, 2),
          currency: 'USD',
          message: 'Hosted Checkout session initialized with Sifalo Pay.',
        });

        await recordAudit({
          actor: `customer:${input.userClerkId}`,
          action: 'payment.sifalo_checkout_initiated',
          entityType: 'WalletDeposit',
          entityId: depositRef,
          meta: {
            depositId: depositRef,
            purpose: 'WALLET_TOPUP',
            amountMinor: deposit.amount,
            environment: session.environment,
          },
        });
      }

      await recordAudit({
        actor: `customer:${input.userClerkId}`,
        action: 'wallet.topup_initiated',
        entityType: 'WalletDeposit',
        entityId: depositRef,
        meta: {
          depositId: depositRef,
          method: 'SIFALO_PAY',
          sifaloGateway: 'checkout',
          amountMinor: deposit.amount,
        },
      });

      return {
        deposit,
        payment: buildDepositPaymentView(deposit),
        instructions: {
          mode: 'SIFALO_HOSTED_CHECKOUT' as const,
          checkoutUrl: deposit.providerCheckoutUrl,
          gateway: 'checkout' as const,
          environment: sifaloClient.environment,
          amountUsd: fromMinor(deposit.amount, 2),
          paymentReference: depositRef,
          steps: [
            'Proceed to Sifalo Pay official encrypted checkout.',
            'Choose Visa/Mastercard, Waafi (EVC Plus / ZAAD / SAHAL), eDahab, or Premier Wallet.',
            'Once payment succeeds, Sifalo redirects you back to SSoma for automatic server-side verification and wallet credit.',
          ],
        },
      };
    }

    // Direct e-Wallet charge (`waafi` | `edahab` | `pbwallet`)
    if (!input.payerPhone?.trim()) {
      throw AppError.badRequest(
        'Enter your wallet phone number or Premier Wallet account to initiate direct Sifalo wallet deposit.',
        'MISSING_SIFALO_ACCOUNT',
      );
    }
    const normalizedWalletAccount = sifaloClient.normalizeWalletAccount(input.payerPhone, channel);

    deposit.sifaloGateway = channel;
    deposit.payerPhone = normalizedWalletAccount;
    deposit.paymentStatus = 'PROCESSING';
    deposit.status = 'PROCESSING';
    deposit.providerResponseMessage =
      'Confirmation prompt dispatched to your phone/wallet. Approve it while SSOM monitors settlement.';
    await deposit.save();

    await recordAudit({
      actor: `customer:${input.userClerkId}`,
      action: 'wallet.topup_initiated',
      entityType: 'WalletDeposit',
      entityId: depositRef,
      meta: {
        depositId: depositRef,
        method: 'SIFALO_PAY',
        sifaloGateway: channel,
        amountMinor: deposit.amount,
      },
    });

    let dispatchPromise = inFlightDepositCharges.get(depositRef);
    if (!dispatchPromise) {
      const targetAmountMinor = deposit.amount;
      const targetCurrency = deposit.currency ?? 'USD';
      dispatchPromise = (async () => {
        try {
          const charge = await sifaloClient.chargeWallet({
            account: normalizedWalletAccount,
            gateway: channel,
            referenceId: depositRef,
            amountMinor: targetAmountMinor,
            currency: targetCurrency,
          });

          await recordWalletDepositDiagnosticEvent(depositRef, {
            source: 'GATEWAY_CHARGE',
            httpStatus: charge.httpStatus,
            durationMs: charge.durationMs,
            providerCode: charge.code,
            providerStatus: charge.sanitizedProvider.status ?? charge.status.toLowerCase(),
            category: charge.sanitizedProvider.category,
            sid: charge.sid ?? null,
            orderId: depositRef,
            paymentType: charge.sanitizedProvider.paymentType ?? channel.toUpperCase(),
            maskedAccount: maskSifaloAccount(normalizedWalletAccount),
            amount: fromMinor(targetAmountMinor, 2),
            currency: targetCurrency,
            message: charge.responseMessage,
          });

          const fresh = await WalletDeposit.findOne({
            $or: [{ depositId: depositRef }, { depositCode: depositRef }],
          });
          if (!fresh || fresh.paymentStatus === 'COMPLETED' || fresh.status === 'COMPLETED') {
            return;
          }

          // Always save returned SID immediately per official Sifalo Pay docs
          if (charge.sid && fresh.sifaloSid !== charge.sid) {
            fresh.sifaloSid = charge.sid;
            await fresh.save();
          }

          if (charge.status === 'PAID') {
            // Confirm amount & currency via verify.php when SID is available
            let verifiedAmount = targetAmountMinor;
            let verifiedCurr = targetCurrency;
            let verifiedType: string = channel.toUpperCase();
            let verifiedAccount = normalizedWalletAccount;
            if (charge.sid) {
              try {
                const v = await sifaloClient.verifyTransaction({ sid: charge.sid });
                await recordWalletDepositDiagnosticEvent(depositRef, {
                  source: 'VERIFY_API',
                  httpStatus: v.httpStatus,
                  durationMs: v.durationMs,
                  providerCode: v.code ? String(v.code) : null,
                  providerStatus: v.rawStatus,
                  category: v.sanitizedProvider.category,
                  sid: v.sid || charge.sid,
                  orderId: v.orderId ?? depositRef,
                  paymentType: v.paymentType ?? verifiedType,
                  maskedAccount: v.sanitizedProvider.maskedAccount,
                  amount: v.amountMajor ?? null,
                  currency: v.currency ?? targetCurrency,
                  message: v.responseMessage,
                });
                if (v.status === 'PAID' && v.amountMajor) {
                  verifiedAmount = toMinor(v.amountMajor, 2);
                  verifiedCurr = v.currency ?? targetCurrency;
                  verifiedType = v.paymentType ?? verifiedType;
                  verifiedAccount = v.account ?? verifiedAccount;
                }
              } catch {
                // Gateway Basic-Auth 601 response is authoritative if verify.php has a transient blip
              }
            }

            await applySifaloDepositTransition({
              deposit: fresh,
              status: 'PAID',
              sid: charge.sid,
              verifiedAmountMinor: verifiedAmount,
              verifiedCurrency: verifiedCurr,
              paymentType: verifiedType,
              account: verifiedAccount,
              codeStr: charge.code,
              responseMessage: charge.responseMessage,
              verificationSource: 'PROVIDER_API',
              verifiedBy: `sifalo_gateway:${channel}`,
            });
            return;
          }

          // Requirement 4 & 5: When charge response is UNCERTAIN or reports FAILED (600/604),
          // cross-verify against official `verify.php` using original SID/order_id before finalizing!
          if (charge.status === 'UNCERTAIN' || charge.status === 'FAILED') {
            try {
              const v = await sifaloClient.verifyTransaction(
                charge.sid ? { sid: charge.sid } : { orderId: depositRef },
              );
              await recordWalletDepositDiagnosticEvent(depositRef, {
                source: 'VERIFY_API',
                httpStatus: v.httpStatus,
                durationMs: v.durationMs,
                providerCode: v.code ? String(v.code) : null,
                providerStatus: v.rawStatus,
                category: v.sanitizedProvider.category,
                sid: v.sid || charge.sid || null,
                orderId: v.orderId ?? depositRef,
                paymentType: v.paymentType ?? channel.toUpperCase(),
                maskedAccount: v.sanitizedProvider.maskedAccount ?? maskSifaloAccount(normalizedWalletAccount),
                amount: v.amountMajor ?? null,
                currency: v.currency ?? targetCurrency,
                message: v.responseMessage,
              });

              const reloaded =
                (await WalletDeposit.findOne({
                  $or: [{ depositId: depositRef }, { depositCode: depositRef }],
                })) ?? fresh;

              if (v.status === 'PAID') {
                await applySifaloDepositTransition({
                  deposit: reloaded,
                  status: 'PAID',
                  sid: v.sid || charge.sid,
                  orderIdFromProvider: v.orderId,
                  verifiedAmountMinor: v.amountMajor ? toMinor(v.amountMajor, 2) : -1,
                  verifiedCurrency: v.currency ?? targetCurrency,
                  paymentType: v.paymentType ?? channel.toUpperCase(),
                  account: v.account ?? normalizedWalletAccount,
                  codeStr: String(v.code || 601),
                  responseMessage: v.responseMessage,
                  verificationSource: 'PROVIDER_API',
                  verifiedBy: `sifalo_verify:${channel}`,
                });
                return;
              }

              if (v.status === 'PROCESSING' || (charge.status === 'UNCERTAIN' && v.status !== 'FAILED')) {
                // Keep PROCESSING safely — never mark uncertain or 603-pending transactions FAILED!
                await applySifaloDepositTransition({
                  deposit: reloaded,
                  status: 'PROCESSING',
                  sid: v.sid || charge.sid,
                  orderIdFromProvider: v.orderId,
                  verifiedCurrency: v.currency ?? targetCurrency,
                  paymentType: v.paymentType ?? channel.toUpperCase(),
                  account: v.account ?? normalizedWalletAccount,
                  codeStr: v.code && !v.notFoundYet ? String(v.code) : '603',
                  responseMessage: v.notFoundYet
                    ? 'Awaiting final Sifalo Pay settlement confirmation.'
                    : v.responseMessage,
                  verificationSource: 'PROVIDER_API',
                  verifiedBy: `sifalo_verify:${channel}`,
                });
                return;
              }

              if (v.status === 'FAILED') {
                await applySifaloDepositTransition({
                  deposit: reloaded,
                  status: 'FAILED',
                  sid: v.sid || charge.sid,
                  orderIdFromProvider: v.orderId,
                  verifiedCurrency: v.currency ?? targetCurrency,
                  paymentType: v.paymentType ?? channel.toUpperCase(),
                  account: v.account ?? normalizedWalletAccount,
                  codeStr: String(v.code || charge.code || '600'),
                  responseMessage:
                    v.responseMessage && v.responseMessage !== ':'
                      ? v.responseMessage
                      : charge.responseMessage,
                  verificationSource: 'PROVIDER_API',
                  verifiedBy: `sifalo_verify:${channel}`,
                });
                return;
              }
            } catch (verifyErr) {
              if (charge.status === 'UNCERTAIN') {
                logger.warn(
                  {
                    depositId: depositRef,
                    err: verifyErr instanceof Error ? verifyErr.message : String(verifyErr),
                  },
                  'Sifalo verify.php unavailable after uncertain charge response; keeping PROCESSING',
                );
                return;
              }
              // If charge.status === 'FAILED' (explicit 600/604 from Basic-Auth /gateway/) and verify.php is unreachable,
              // fall through to apply the explicit /gateway/ 600/604 response.
            }
          }

          const latestFresh =
            (await WalletDeposit.findOne({
              $or: [{ depositId: depositRef }, { depositCode: depositRef }],
            })) ?? fresh;

          await applySifaloDepositTransition({
            deposit: latestFresh,
            status: charge.status === 'UNCERTAIN' ? 'PROCESSING' : charge.status,
            sid: charge.sid,
            verifiedCurrency: targetCurrency,
            paymentType: channel.toUpperCase(),
            account: normalizedWalletAccount,
            codeStr: charge.code,
            responseMessage: charge.responseMessage,
            verificationSource: 'PROVIDER_API',
            verifiedBy: `sifalo_gateway:${channel}`,
          });
        } catch (err) {
          // NEVER mark unpaid deposit FAILED due to a timeout or network drop!
          logger.warn(
            {
              depositId: depositRef,
              gateway: channel,
              err: err instanceof Error ? err.message : String(err),
            },
            'Sifalo e-Wallet deposit charge ended without response; keeping PROCESSING for verify/webhook reconciliation',
          );
          await recordWalletDepositDiagnosticEvent(depositRef, {
            source: 'TIMEOUT_RECOVERY',
            category: 'UNCERTAIN_NEEDS_VERIFY',
            orderId: depositRef,
            maskedAccount: maskSifaloAccount(normalizedWalletAccount),
            amount: fromMinor(targetAmountMinor, 2),
            currency: targetCurrency,
            message:
              err instanceof Error
                ? `Gateway charge request interrupted (${err.message}); probing verify.php.`
                : 'Gateway charge request interrupted; probing verify.php.',
          });
          try {
            const probe = await sifaloClient.verifyTransaction({ orderId: depositRef });
            await recordWalletDepositDiagnosticEvent(depositRef, {
              source: 'VERIFY_API',
              httpStatus: probe.httpStatus,
              durationMs: probe.durationMs,
              providerCode: probe.code ? String(probe.code) : null,
              providerStatus: probe.rawStatus,
              category: probe.sanitizedProvider.category,
              sid: probe.sid || null,
              orderId: probe.orderId ?? depositRef,
              paymentType: probe.paymentType ?? channel.toUpperCase(),
              maskedAccount: probe.sanitizedProvider.maskedAccount ?? maskSifaloAccount(normalizedWalletAccount),
              amount: probe.amountMajor ?? null,
              currency: probe.currency ?? targetCurrency,
              message: probe.responseMessage,
            });
            const fresh = await WalletDeposit.findOne({
              $or: [{ depositId: depositRef }, { depositCode: depositRef }],
            });
            if (fresh && fresh.paymentStatus !== 'COMPLETED' && fresh.status !== 'COMPLETED') {
              await applySifaloDepositTransition({
                deposit: fresh,
                status: probe.status === 'PENDING' ? 'PROCESSING' : probe.status,
                notFoundYet: probe.notFoundYet,
                sid: probe.sid || undefined,
                orderIdFromProvider: probe.orderId,
                verifiedAmountMinor: probe.amountMajor ? toMinor(probe.amountMajor, 2) : undefined,
                verifiedCurrency: probe.currency ?? targetCurrency,
                paymentType: probe.paymentType ?? channel.toUpperCase(),
                account: probe.account ?? normalizedWalletAccount,
                codeStr: probe.code ? String(probe.code) : undefined,
                responseMessage: probe.responseMessage,
                verificationSource: 'PROVIDER_API',
                verifiedBy: `sifalo_gateway:${channel}`,
              });
            }
          } catch {
            // Leave PROCESSING cleanly
          }
        }
      })().finally(() => {
        inFlightDepositCharges.delete(depositRef);
      });
      inFlightDepositCharges.set(depositRef, dispatchPromise);
    }

    const raceOutcome = await Promise.race<'settled' | 'grace_elapsed'>([
      dispatchPromise.then(() => 'settled' as const),
      new Promise<'grace_elapsed'>((resolve) => {
        const timer = setTimeout(() => resolve('grace_elapsed'), SIFALO_DEPOSIT_INLINE_GRACE_MS);
        timer.unref?.();
      }),
    ]);

    const updated =
      (raceOutcome === 'settled'
        ? await WalletDeposit.findOne({
            $or: [{ depositId: depositRef }, { depositCode: depositRef }],
          })
        : deposit) ?? deposit;
    const finalStatus = updated.paymentStatus || updated.status;

    if (finalStatus === 'COMPLETED') {
      return {
        deposit: updated,
        payment: buildDepositPaymentView(updated),
        instructions: {
          mode: 'GATEWAY_COMPLETED' as const,
          gateway: channel,
          sid: updated.sifaloSid ?? undefined,
          amountUsd: fromMinor(updated.amount, 2),
          paymentReference: depositRef,
          message:
            updated.providerResponseMessage ||
            'Wallet deposit confirmed and credited via Sifalo Pay.',
        },
      };
    }

    if (finalStatus === 'FAILED') {
      return {
        deposit: updated,
        payment: buildDepositPaymentView(updated),
        instructions: {
          mode: 'SIFALO_FAILED' as const,
          gateway: channel,
          sid: updated.sifaloSid ?? undefined,
          code: updated.providerResponseCode ?? undefined,
          amountUsd: fromMinor(updated.amount, 2),
          paymentReference: depositRef,
          message: updated.providerResponseMessage || 'Sifalo Pay declined this deposit.',
        },
      };
    }

    return {
      deposit: updated,
      payment: buildDepositPaymentView(updated),
      instructions: {
        mode: 'SIFALO_WALLET_PENDING' as const,
        gateway: channel,
        sid: updated.sifaloSid ?? undefined,
        code: updated.providerResponseCode ?? undefined,
        amountUsd: fromMinor(updated.amount, 2),
        paymentReference: depositRef,
        message:
          updated.providerResponseMessage ||
          'Confirmation prompt sent to your phone/wallet. Approve it while SSOM monitors Sifalo Pay automatically.',
        steps: [
          'Check your mobile phone for the USSD/wallet PIN confirmation prompt.',
          'Approve the exact SSoma deposit amount.',
          'Keep this screen open — your wallet credits automatically once Sifalo Pay confirms.',
        ],
      },
    };
  }

  // --- Provider 2: EVC Plus (Manual / Gateway) ------------------------------
  if (deposit.method === 'EVC_PLUS' || deposit.paymentProvider === 'EVC_PLUS') {
    await recordAudit({
      actor: `customer:${input.userClerkId}`,
      action: 'wallet.topup_initiated',
      entityType: 'WalletDeposit',
      entityId: depositRef,
      meta: { depositId: depositRef, method: 'EVC_PLUS', amountMinor: deposit.amount },
    });

    if (evcClient.isGatewayConfigured && input.payerPhone) {
      const normalizedPhone = evcClient.normalizeSomaliPhone(input.payerPhone);
      deposit.payerPhone = normalizedPhone;
      await deposit.save();

      const gwResult = await evcClient.initiateGatewayPayment({
        paymentCode: depositRef,
        orderCode: depositRef,
        amountMinor: deposit.amount,
        currency: deposit.currency ?? 'USD',
        payerPhone: normalizedPhone,
      });

      if (gwResult.status === 'COMPLETED' && gwResult.providerReference) {
        const confirmed = await confirmAndCreditWalletDeposit({
          depositId: depositRef,
          transactionReference: gwResult.providerReference,
          verifiedAmountMinor: deposit.amount,
          verifiedCurrency: deposit.currency ?? 'USD',
          verificationSource: 'PROVIDER_API',
          verifiedBy: 'evc_gateway',
        });
        return {
          deposit: confirmed.deposit,
          payment: buildDepositPaymentView(confirmed.deposit),
          instructions: {
            mode: 'GATEWAY_COMPLETED' as const,
            message: gwResult.message,
          },
        };
      }

      return {
        deposit,
        payment: buildDepositPaymentView(deposit),
        instructions: {
          mode: 'GATEWAY_PENDING' as const,
          message: gwResult.message,
          paymentReference: depositRef,
        },
      };
    }

    const displayTemplate =
      settings.evcDisplayNumber || env.EVC_DISPLAY_NUMBER || '*712*MERCHANT*AMOUNT#';
    return {
      deposit,
      payment: buildDepositPaymentView(deposit),
      instructions: evcClient.buildManualInstructions({
        paymentCode: depositRef,
        amountMinor: deposit.amount,
        displayTemplate,
      }),
    };
  }

  // --- Provider 3: Binance (Binance Pay or USDT Wallet) ---------------------
  await recordAudit({
    actor: `customer:${input.userClerkId}`,
    action: 'wallet.topup_initiated',
    entityType: 'WalletDeposit',
    entityId: depositRef,
    meta: { depositId: depositRef, method: 'BINANCE', amountMinor: deposit.amount },
  });

  if (deposit.binanceMode === 'BINANCE_PAY') {
    if (!deposit.providerCheckoutUrl) {
      const bp = await binanceClient.createBinancePayOrder({
        merchantTradeNo: depositRef,
        amountMinor: deposit.amount,
        productName: `SSoma Wallet Deposit (${depositRef})`,
        orderCode: depositRef,
      });
      deposit.providerPrepayId = bp.prepayId;
      deposit.providerCheckoutUrl = bp.checkoutUrl;
      await deposit.save();
    }
    return {
      deposit,
      payment: buildDepositPaymentView(deposit),
      instructions: {
        mode: 'BINANCE_PAY' as const,
        checkoutUrl: deposit.providerCheckoutUrl,
        prepayId: deposit.providerPrepayId,
        amountUsd: fromMinor(deposit.amount, 2),
        paymentReference: depositRef,
        steps: [
          'Open the official Binance Pay checkout link or scan QR inside the Binance App.',
          `Confirm payment of $${fromMinor(deposit.amount, 2)} USDT to SSoma.`,
          'Once paid, click Verify Status (or wait for automatic webhook confirmation).',
        ],
      },
    };
  }

  const usdtNetwork: UsdtNetwork =
    (deposit.network as UsdtNetwork | undefined) ||
    (settings.usdtNetwork as UsdtNetwork | undefined) ||
    env.BINANCE_USDT_NETWORK;
  const usdtRecipient =
    deposit.recipient || settings.usdtWalletAddress || env.BINANCE_USDT_WALLET;
  const contractInfo = OFFICIAL_USDT_CONTRACTS[usdtNetwork];

  return {
    deposit,
    payment: buildDepositPaymentView(deposit),
    instructions: {
      mode: 'USDT_WALLET' as const,
      network: usdtNetwork,
      token: 'USDT',
      tokenContract: contractInfo.contract,
      recipientWallet: usdtRecipient || 'UNCONFIGURED_SET_BINANCE_USDT_WALLET_IN_ENV',
      walletConfigured: Boolean(usdtRecipient),
      automatedVerificationEnabled: binanceClient.isUsdtRpcConfigured,
      amountUsdt: fromMinor(deposit.amount, 2),
      paymentReference: depositRef,
      steps: [
        `Send strictly USDT on the ${usdtNetwork} network (Contract: ${contractInfo.contract}).`,
        `Send at least ${fromMinor(deposit.amount, 2)} USDT to the SSoma ${usdtNetwork} wallet address.`,
        'Paste the confirmed blockchain transaction hash (TxID) below.',
      ],
    },
  };
}

/**
 * Flow B — Dedicated Server-Side Sifalo Pay Verification for Wallet Deposits.
 */
export async function verifyCustomerWalletDepositSifalo(params: {
  userClerkId?: string;
  isAdmin?: boolean;
  depositId?: string;
  depositCode?: string;
  paymentCode?: string;
  sid?: string;
}) {
  const orLookup: Record<string, unknown>[] = [];
  const targetRef = (params.depositId || params.depositCode || '').trim();
  if (targetRef) {
    orLookup.push({ depositId: targetRef }, { depositCode: targetRef });
  }
  if (params.paymentCode?.trim()) {
    const pc = params.paymentCode.trim();
    orLookup.push({ paymentCode: pc }, { depositId: pc }, { depositCode: pc });
  }
  if (orLookup.length === 0 && params.sid?.trim()) {
    orLookup.push({ sifaloSid: params.sid.trim() });
  }
  if (orLookup.length === 0) {
    throw AppError.badRequest('depositId / depositCode or sid is required for wallet verification');
  }

  const filter: Record<string, unknown> = { $or: orLookup };
  if (!params.isAdmin) {
    if (!params.userClerkId) throw AppError.unauthorized();
    filter.userClerkId = params.userClerkId;
  }

  const deposit = await WalletDeposit.findOne(filter).sort({ createdAt: -1 });
  if (!deposit) {
    throw AppError.notFound('Wallet deposit request not found', 'DEPOSIT_NOT_FOUND');
  }

  const depositRef = deposit.depositId || deposit.depositCode;
  const currentStatus = (deposit.paymentStatus || deposit.status) as PaymentStatus;
  if (currentStatus === 'COMPLETED') {
    return {
      deposit,
      payment: buildDepositPaymentView(deposit),
      status: 'COMPLETED' as PaymentStatus,
      orderStatus: 'COMPLETED',
      autoVerified: true,
      providerCode: deposit.providerResponseCode ?? '601',
      providerMessage: deposit.providerResponseMessage ?? 'Wallet deposit already verified and credited.',
    };
  }

  const requestedSid = params.sid?.trim() || undefined;
  if (requestedSid) {
    await assertDepositReferenceNotReused({
      provider: 'SIFALO_PAY',
      reference: requestedSid,
      currentDepositId: depositRef,
      legacyPaymentCode: deposit.paymentCode,
    });
  }

  // Also inspect legacy Payment row if deposit predates separation and has no sifaloSid stored yet
  let legacySid: string | undefined;
  if (!deposit.sifaloSid && deposit.paymentCode) {
    const legacyPay = await Payment.findOne({ paymentCode: deposit.paymentCode })
      .select('providerSid')
      .lean();
    legacySid = legacyPay?.providerSid?.trim() || undefined;
  }

  const lookupSid = requestedSid || deposit.sifaloSid?.trim() || legacySid;
  const isChargeInFlight = inFlightDepositCharges.has(depositRef);

  // CRITICAL: While e-Wallet USSD charge is actively awaiting PIN entry and no SID exists yet,
  // do NOT poll verify.php by uncommitted order_id (which returns "order_id not found")!
  if (isChargeInFlight && !lookupSid) {
    return {
      deposit,
      payment: buildDepositPaymentView(deposit),
      status: 'PROCESSING' as PaymentStatus,
      orderStatus: 'PROCESSING',
      autoVerified: false,
      providerCode: deposit.providerResponseCode ?? '603',
      providerMessage:
        'Confirmation prompt is active on your phone/wallet. Approve the prompt while SSOM checks settlement.',
    };
  }

  let verified: SifaloVerifyResult;
  try {
    if (lookupSid) {
      verified = await sifaloClient.verifyTransaction({ sid: lookupSid });
    } else {
      verified = await sifaloClient.verifyTransaction({ orderId: depositRef });
      if (verified.notFoundYet && deposit.paymentCode && deposit.paymentCode !== depositRef) {
        verified = await sifaloClient.verifyTransaction({ orderId: deposit.paymentCode });
      }
    }
    await recordWalletDepositDiagnosticEvent(depositRef, {
      source: 'VERIFY_API',
      httpStatus: verified.httpStatus,
      durationMs: verified.durationMs,
      providerCode: verified.code ? String(verified.code) : null,
      providerStatus: verified.rawStatus,
      category: verified.sanitizedProvider.category,
      sid: verified.sid || lookupSid || null,
      orderId: verified.orderId ?? depositRef,
      paymentType: verified.paymentType ?? deposit.sifaloPaymentType ?? null,
      maskedAccount: verified.sanitizedProvider.maskedAccount ?? maskSifaloAccount(deposit.payerPhone),
      amount: verified.amountMajor ?? null,
      currency: verified.currency ?? deposit.currency ?? 'USD',
      message: verified.notFoundYet
        ? 'Reference not yet recorded on Sifalo verify.php (order_id not found).'
        : verified.responseMessage,
    });
  } catch (err) {
    logger.warn(
      {
        depositId: depositRef,
        isChargeInFlight,
        err: err instanceof Error ? err.message : String(err),
      },
      'Sifalo Pay wallet deposit verify call deferred',
    );
    await recordWalletDepositDiagnosticEvent(depositRef, {
      source: 'VERIFY_API',
      category: 'UNCERTAIN_NEEDS_VERIFY',
      sid: lookupSid ?? null,
      orderId: depositRef,
      maskedAccount: maskSifaloAccount(deposit.payerPhone),
      message:
        err instanceof Error
          ? `Verification API temporarily unreachable (${err.message}). Status preserved.`
          : 'Verification API temporarily unreachable. Status preserved.',
    });
    if (isChargeInFlight) {
      return {
        deposit,
        payment: buildDepositPaymentView(deposit),
        status: 'PROCESSING' as PaymentStatus,
        orderStatus: 'PROCESSING',
        autoVerified: false,
        providerCode: deposit.providerResponseCode ?? '603',
        providerMessage:
          'Awaiting confirmation from Sifalo Pay. Approve the prompt on your device and keep this page open.',
      };
    }
    throw err;
  }

  const refreshedDeposit =
    (await WalletDeposit.findOne({
      $or: [{ depositId: depositRef }, { depositCode: depositRef }],
    })) ?? deposit;

  let verifiedAmountMinor: number | undefined;
  if (verified.amountMajor) {
    try {
      verifiedAmountMinor = toMinor(verified.amountMajor, 2);
    } catch {
      verifiedAmountMinor = undefined;
    }
  }

  const updated = await applySifaloDepositTransition({
    deposit: refreshedDeposit,
    status: verified.status,
    notFoundYet: verified.notFoundYet,
    sid: verified.sid || lookupSid,
    orderIdFromProvider: verified.orderId,
    verifiedAmountMinor: verified.status === 'PAID' ? (verifiedAmountMinor ?? -1) : verifiedAmountMinor,
    verifiedCurrency: verified.currency ?? 'USD',
    paymentType: verified.paymentType,
    account: verified.account,
    codeStr: verified.code ? String(verified.code) : undefined,
    responseMessage: verified.responseMessage,
    verificationSource: 'PROVIDER_API',
    verifiedBy: params.isAdmin ? 'admin:sifalo_verify' : `sifalo_verify:${deposit.userId || deposit.userClerkId}`,
  });

  const finalStatus = (updated.paymentStatus || updated.status) as PaymentStatus;
  return {
    deposit: updated,
    payment: buildDepositPaymentView(updated),
    status: finalStatus,
    orderStatus: finalStatus,
    autoVerified: finalStatus === 'COMPLETED',
    providerCode:
      updated.providerResponseCode ?? (verified.code && !verified.notFoundYet ? String(verified.code) : undefined),
    providerMessage: verified.notFoundYet
      ? 'Waiting for payment completion on Sifalo Pay. Complete the prompt on your phone or checkout tab.'
      : (updated.providerResponseMessage ?? verified.responseMessage),
  };
}

/**
 * Manual / Blockchain claim submission for dedicated Wallet Deposits (EVC Plus / Binance).
 */
export async function submitCustomerWalletDepositClaim(input: {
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
  const deposit = await WalletDeposit.findOne({
    $or: [{ depositId: input.depositCode.trim() }, { depositCode: input.depositCode.trim() }],
    userClerkId: input.userClerkId,
  });
  if (!deposit) {
    throw AppError.notFound('Wallet deposit request not found', 'DEPOSIT_NOT_FOUND');
  }

  const depositRef = deposit.depositId || deposit.depositCode;
  const provider = (deposit.paymentProvider || deposit.method) as TopUpPaymentMethod;
  const currentStatus = deposit.paymentStatus || deposit.status;

  if (currentStatus === 'COMPLETED') {
    return {
      deposit,
      payment: buildDepositPaymentView(deposit),
      autoVerified: true,
      status: 'COMPLETED' as const,
    };
  }

  if (provider === 'SIFALO_PAY') {
    const res = await verifyCustomerWalletDepositSifalo({
      userClerkId: input.userClerkId,
      depositCode: depositRef,
      sid: input.sid || input.reference,
    });
    return {
      deposit: res.deposit,
      payment: res.payment,
      autoVerified: res.status === 'COMPLETED',
      status: res.status,
    };
  }

  if (deposit.expiresAt && deposit.expiresAt.getTime() < Date.now() && currentStatus === 'PENDING') {
    deposit.paymentStatus = 'EXPIRED';
    deposit.status = 'EXPIRED';
    await deposit.save();
    throw AppError.unprocessable(
      'Deposit session has expired. Please start a new top-up request.',
      'PAYMENT_EXPIRED',
    );
  }

  if (provider === 'BINANCE' && deposit.binanceMode === 'BINANCE_PAY') {
    if (binanceClient.isBinancePayConfigured) {
      const queried = await binanceClient.queryBinancePayOrder(depositRef);
      if (queried.paid && queried.transactionId && queried.amountMinor !== undefined) {
        const confirmed = await confirmAndCreditWalletDeposit({
          depositId: depositRef,
          transactionReference: queried.transactionId,
          verifiedAmountMinor: queried.amountMinor,
          verifiedCurrency: queried.currency ?? 'USDT',
          verificationSource: 'PROVIDER_API',
          verifiedBy: 'binance_pay_api',
        });
        return {
          deposit: confirmed.deposit,
          payment: buildDepositPaymentView(confirmed.deposit),
          autoVerified: true,
          status: 'COMPLETED' as const,
        };
      }
    }
    return {
      deposit,
      payment: buildDepositPaymentView(deposit),
      autoVerified: false,
      status: currentStatus as PaymentStatus,
    };
  }

  if (provider === 'EVC_PLUS') {
    const rawRef = input.reference?.trim();
    if (!rawRef || rawRef.length < 4 || rawRef.length > 64) {
      throw AppError.badRequest(
        'Enter the valid EVC Plus SMS transaction reference ID (4-64 characters)',
        'INVALID_EVC_REFERENCE',
      );
    }

    if (evcClient.isGatewayConfigured) {
      const gw = await evcClient.verifyGatewayTransaction(depositRef);
      if (gw.verified && gw.providerReference && gw.amountMinor !== undefined) {
        const confirmed = await confirmAndCreditWalletDeposit({
          depositId: depositRef,
          transactionReference: gw.providerReference,
          verifiedAmountMinor: gw.amountMinor,
          verifiedCurrency: gw.currency ?? 'USD',
          verificationSource: 'PROVIDER_API',
          verifiedBy: 'evc_gateway_api',
        });
        return {
          deposit: confirmed.deposit,
          payment: buildDepositPaymentView(confirmed.deposit),
          autoVerified: true,
          status: 'COMPLETED' as const,
        };
      }
    }

    const normalizedPhone = input.payerPhone
      ? evcClient.normalizeSomaliPhone(input.payerPhone)
      : deposit.payerPhone;

    await assertDepositReferenceNotReused({
      provider: 'EVC_PLUS',
      reference: rawRef,
      currentDepositId: depositRef,
      legacyPaymentCode: deposit.paymentCode,
    });

    deposit.transactionReference = rawRef;
    deposit.providerReference = rawRef;
    if (normalizedPhone) deposit.payerPhone = normalizedPhone;
    deposit.paymentStatus = 'REVIEW';
    deposit.status = 'REVIEW';
    deposit.customerClaim = {
      reference: rawRef,
      payerPhone: normalizedPhone ?? undefined,
      proofNote: input.proofNote?.slice(0, 300),
      ...(input.proofUrl?.trim() ? { proofUrl: input.proofUrl.trim().slice(0, 500) } : {}),
      submittedAt: new Date(),
    };
    await deposit.save();
  } else {
    // Binance USDT on-chain TxHash
    const settings = await getSettings();
    const network: UsdtNetwork =
      input.network ||
      (deposit.network as UsdtNetwork | undefined) ||
      (settings.usdtNetwork as UsdtNetwork | undefined) ||
      env.BINANCE_USDT_NETWORK;
    const rawTxHash = input.txHash?.trim() || input.reference?.trim();
    if (!rawTxHash) {
      throw AppError.badRequest(
        `Submit your confirmed ${network} USDT blockchain transaction hash (TxID).`,
        'MISSING_TX_HASH',
      );
    }

    const normalizedHash = binanceClient.validateTxHashFormat(rawTxHash, network);
    await assertDepositReferenceNotReused({
      provider: 'BINANCE',
      reference: normalizedHash,
      currentDepositId: depositRef,
      legacyPaymentCode: deposit.paymentCode,
    });

    const expectedWallet =
      deposit.recipient || settings.usdtWalletAddress || env.BINANCE_USDT_WALLET;
    if (binanceClient.isUsdtRpcConfigured && expectedWallet) {
      const chainCheck = await binanceClient.verifyOnChainUsdtTransfer({
        txHash: normalizedHash,
        network,
        expectedRecipient: expectedWallet,
        expectedAmountMinor: deposit.amount,
      });

      if (chainCheck.verified && chainCheck.amountMinor !== undefined) {
        const confirmed = await confirmAndCreditWalletDeposit({
          depositId: depositRef,
          transactionReference: normalizedHash,
          verifiedAmountMinor: chainCheck.amountMinor,
          verifiedCurrency: 'USDT',
          verificationSource: 'PROVIDER_API',
          verifiedBy: `usdt_rpc:${network}`,
          webhookFingerprint: sha256Hex(`${network}:${normalizedHash}`),
        });
        return {
          deposit: confirmed.deposit,
          payment: buildDepositPaymentView(confirmed.deposit),
          autoVerified: true,
          status: 'COMPLETED' as const,
        };
      }
      throw AppError.unprocessable(
        `On-chain verification failed: ${chainCheck.reason ?? 'Transfer not confirmed'}`,
        'BLOCKCHAIN_VERIFICATION_FAILED',
      );
    }

    deposit.transactionReference = normalizedHash;
    deposit.providerReference = normalizedHash;
    deposit.network = network;
    deposit.paymentStatus = 'REVIEW';
    deposit.status = 'REVIEW';
    deposit.customerClaim = {
      txHash: normalizedHash,
      network,
      proofNote: input.proofNote?.slice(0, 300),
      ...(input.proofUrl?.trim() ? { proofUrl: input.proofUrl.trim().slice(0, 500) } : {}),
      submittedAt: new Date(),
    };
    await deposit.save();
  }

  await recordAudit({
    actor: `customer:${input.userClerkId}`,
    action: 'wallet.deposit_claim_submitted',
    entityType: 'WalletDeposit',
    entityId: depositRef,
    meta: { depositId: depositRef, method: provider },
  });

  await dispatchNotification({
    userClerkId: input.userClerkId,
    type: 'PAYMENT_REVIEW',
    title: 'Wallet Deposit Under Verification',
    body: `Your ${provider.replace('_', ' ')} deposit (${depositRef}) has been received and is pending verification.`,
  });

  await dispatchNotification({
    userClerkId: 'ADMIN',
    type: 'PAYMENT_REVIEW',
    title: `Manual Wallet Deposit Review — ${depositRef}`,
    body: `Wallet deposit ${depositRef} (${provider}) requires verification in the Admin Dashboard.`,
  });

  return {
    deposit,
    payment: buildDepositPaymentView(deposit),
    autoVerified: false,
    status: 'REVIEW' as const,
  };
}

export async function cancelCustomerWalletDeposit(params: {
  userClerkId: string;
  depositCode: string;
  sid?: string;
  reason?: string;
}) {
  const deposit = await WalletDeposit.findOne({
    $or: [{ depositId: params.depositCode.trim() }, { depositCode: params.depositCode.trim() }],
    userClerkId: params.userClerkId,
  });
  if (!deposit) {
    throw AppError.notFound('Wallet deposit request not found', 'DEPOSIT_NOT_FOUND');
  }
  const depositRef = deposit.depositId || deposit.depositCode;
  if (deposit.paymentStatus === 'COMPLETED' || deposit.status === 'COMPLETED') {
    return { deposit, status: 'COMPLETED' as PaymentStatus, alreadyCredited: true };
  }

  const provider = deposit.paymentProvider || deposit.method;
  if (provider === 'SIFALO_PAY' && (params.sid?.trim() || deposit.sifaloSid?.trim())) {
    const check = await verifyCustomerWalletDepositSifalo({
      userClerkId: params.userClerkId,
      depositCode: depositRef,
      sid: params.sid?.trim() || deposit.sifaloSid?.trim(),
    });
    if (check.status === 'COMPLETED') {
      return { deposit: check.deposit, status: 'COMPLETED' as PaymentStatus, alreadyCredited: true };
    }
  }

  deposit.paymentStatus = 'CANCELLED';
  deposit.status = 'CANCELLED';
  deposit.cancelledAt = new Date();
  deposit.reviewNote = params.reason?.slice(0, 240) || 'Cancelled by customer';
  await deposit.save();

  if (deposit.paymentCode) {
    await Payment.updateOne(
      { paymentCode: deposit.paymentCode, status: { $nin: ['COMPLETED', 'REFUNDED'] } },
      { $set: { status: 'CANCELLED', cancelledAt: deposit.cancelledAt, reviewNote: deposit.reviewNote } },
    ).catch(() => undefined);
  }

  return { deposit, status: 'CANCELLED' as PaymentStatus, alreadyCredited: false };
}

export async function adminReviewCustomerWalletDeposit(params: {
  adminActor: string;
  adminRole: string;
  depositCode: string;
  decision: 'APPROVE' | 'REJECT';
  reviewNote?: string;
}) {
  const deposit = await WalletDeposit.findOne({
    $or: [{ depositId: params.depositCode.trim() }, { depositCode: params.depositCode.trim() }],
  });
  if (!deposit) {
    throw AppError.notFound('Wallet deposit request not found', 'DEPOSIT_NOT_FOUND');
  }

  const depositRef = deposit.depositId || deposit.depositCode;
  const currentStatus = deposit.paymentStatus || deposit.status;
  if (currentStatus === 'COMPLETED' && params.decision === 'APPROVE') {
    return { deposit, payment: buildDepositPaymentView(deposit) };
  }

  if (!['REVIEW', 'PENDING', 'PROCESSING'].includes(currentStatus)) {
    throw AppError.unprocessable(
      `Deposit in state ${currentStatus} cannot be manually reviewed`,
      'INVALID_PAYMENT_REVIEW_STATE',
    );
  }

  if (params.decision === 'APPROVE') {
    const referenceToRecord =
      deposit.sifaloSid ||
      deposit.transactionReference ||
      deposit.providerReference ||
      deposit.customerClaim?.reference ||
      deposit.customerClaim?.txHash ||
      `MANUAL-${depositRef}`;

    const confirmed = await confirmAndCreditWalletDeposit({
      depositId: depositRef,
      transactionReference: referenceToRecord,
      sifaloSid: deposit.sifaloSid || undefined,
      verifiedAmountMinor: deposit.amount,
      verifiedCurrency: deposit.currency ?? 'USD',
      verificationSource: 'ADMIN_MANUAL',
      verifiedBy: params.adminActor,
      reviewNote: params.reviewNote,
    });

    await recordAudit({
      actor: params.adminActor,
      actorRole: params.adminRole,
      action: 'payment.manual_approve',
      entityType: 'WalletDeposit',
      entityId: depositRef,
      meta: {
        depositId: depositRef,
        amount: confirmed.deposit.amount,
        reference: referenceToRecord,
        reviewNote: params.reviewNote,
      },
    });

    return { deposit: confirmed.deposit, payment: buildDepositPaymentView(confirmed.deposit) };
  }

  const rejectNote = params.reviewNote || 'Deposit reference rejected during admin review';
  deposit.paymentStatus = 'FAILED';
  deposit.status = 'FAILED';
  deposit.reviewNote = rejectNote;
  deposit.verifiedBy = params.adminActor;
  deposit.verificationSource = 'ADMIN_MANUAL';
  await deposit.save();

  if (deposit.paymentCode) {
    await Payment.updateOne(
      { paymentCode: deposit.paymentCode, status: { $nin: ['COMPLETED', 'REFUNDED'] } },
      { $set: { status: 'FAILED', reviewNote: rejectNote, verifiedBy: params.adminActor } },
    ).catch(() => undefined);
  }

  await recordAudit({
    actor: params.adminActor,
    actorRole: params.adminRole,
    action: 'wallet.deposit_rejected',
    entityType: 'WalletDeposit',
    entityId: depositRef,
    meta: { depositId: depositRef, reviewNote: rejectNote },
  });

  await dispatchNotification({
    userClerkId: deposit.userId || deposit.userClerkId,
    type: 'PAYMENT_REJECTED',
    title: 'Wallet Deposit Verification Failed',
    body: `Your wallet top-up submission (${depositRef}) could not be verified: ${rejectNote}`,
  });

  return { deposit, payment: buildDepositPaymentView(deposit) };
}

/**
 * Reconciles existing / failed / pending Sifalo Pay wallet deposits against Sifalo's
 * authoritative `verify.php` API — recovering any completed customer payments (`601`),
 * backfilling missing `sifaloSid` and canonical fields, and cleaning false `"order_id not found"` states.
 */
export async function reconcileSifaloWalletDeposits(params?: {
  depositCode?: string;
  limit?: number;
  actor?: string;
}) {
  const actor = params?.actor ?? 'system:sifalo_reconcile';
  const query: Record<string, unknown> = {
    $or: [{ paymentProvider: 'SIFALO_PAY' }, { method: 'SIFALO_PAY' }],
  };
  if (params?.depositCode?.trim()) {
    const code = params.depositCode.trim();
    query.$and = [{ $or: [{ depositId: code }, { depositCode: code }, { paymentCode: code }] }];
  }

  const deposits = await WalletDeposit.find(query)
    .sort({ createdAt: -1 })
    .limit(Math.min(params?.limit ?? 50, 200));

  const results: Array<{
    depositId: string;
    previousStatus: string;
    finalStatus: string;
    sifaloSid: string | null;
    credited: boolean;
    message: string;
  }> = [];

  for (const dep of deposits) {
    const depId = dep.depositId || dep.depositCode;
    const prevStatus = dep.paymentStatus || dep.status;

    // Backfill canonical fields on legacy records
    let backfilled = false;
    if (!dep.depositId) {
      dep.depositId = dep.depositCode;
      backfilled = true;
    }
    if (!dep.userId) {
      dep.userId = dep.userClerkId;
      backfilled = true;
    }
    if (!dep.paymentProvider) {
      dep.paymentProvider = dep.method;
      backfilled = true;
    }
    if (!dep.paymentStatus) {
      dep.paymentStatus = dep.status;
      backfilled = true;
    }
    if (backfilled) {
      await dep.save();
    }

    if (prevStatus === 'COMPLETED') {
      results.push({
        depositId: depId,
        previousStatus: prevStatus,
        finalStatus: 'COMPLETED',
        sifaloSid: dep.sifaloSid ?? null,
        credited: false,
        message: 'Already completed',
      });
      continue;
    }

    try {
      const check = await verifyCustomerWalletDepositSifalo({
        isAdmin: true,
        depositCode: depId,
      });
      results.push({
        depositId: depId,
        previousStatus: prevStatus,
        finalStatus: check.status,
        sifaloSid: check.deposit.sifaloSid ?? null,
        credited: check.status === 'COMPLETED',
        message: check.providerMessage ?? '',
      });
    } catch (err) {
      results.push({
        depositId: depId,
        previousStatus: prevStatus,
        finalStatus: prevStatus,
        sifaloSid: dep.sifaloSid ?? null,
        credited: false,
        message: err instanceof Error ? err.message : 'Verification error',
      });
    }
  }

  await recordAudit({
    actor,
    action: 'wallet.sifalo_deposits_reconciled',
    entityType: 'WalletDeposit',
    entityId: params?.depositCode?.trim() || 'batch',
    meta: {
      checkedCount: results.length,
      creditedCount: results.filter((r) => r.credited).length,
    },
  });

  return {
    checkedCount: results.length,
    creditedCount: results.filter((r) => r.credited).length,
    results,
  };
}

export function buildSifaloDiagnosticGuidance(params: {
  paymentStatus: string;
  providerCode?: string | null;
  providerMessage?: string | null;
  paymentType?: string | null;
  sifaloGateway?: string | null;
  sifaloSid?: string | null;
  diagnosticCategory?: string | null;
}) {
  const category =
    (params.diagnosticCategory as SifaloDiagnosticCategory | undefined) ||
    classifySifaloOutcome({
      code: params.providerCode,
      rawStatus:
        params.paymentStatus === 'COMPLETED'
          ? 'success'
          : params.paymentStatus === 'PROCESSING'
            ? 'pending'
            : params.paymentStatus === 'FAILED'
              ? 'failed'
              : undefined,
      responseMessage: params.providerMessage,
    });

  switch (category) {
    case 'PAID_VERIFIED':
      return {
        category,
        title: 'Payment Verified & Settled (Code 601)',
        summary:
          'Sifalo Pay confirmed code 601 (status: success) and the customer wallet was credited atomically.',
        operatorGuidance:
          'No action required. Verify immutable wallet ledger entry if customer asks for balance confirmation.',
        canRetryCharge: false,
        shouldVerifyFirst: false,
      };
    case 'PENDING_MOBILE_APPROVAL':
      return {
        category,
        title: 'Awaiting Mobile Phone Approval (Code 603)',
        summary:
          'Sifalo Pay dispatched the mobile-money prompt and is waiting for subscriber approval.',
        operatorGuidance:
          'Do NOT initiate another charge while code 603 is active. Click "Live Re-Verify with Sifalo" to poll verify.php by SID/order_id.',
        canRetryCharge: false,
        shouldVerifyFirst: true,
      };
    case 'AWAITING_SESSION_COMMIT':
      return {
        category,
        title: 'Session Created — No Carrier Settlement Committed Yet',
        summary:
          'Sifalo verify.php has not recorded a completed/declined SID yet (Hosted Checkout still open or USSD prompt not yet submitted).',
        operatorGuidance:
          'Keep pending until the customer completes checkout or USSD PIN entry, then re-verify.',
        canRetryCharge: false,
        shouldVerifyFirst: true,
      };
    case 'PIN_VERIFICATION_FAILED':
      return {
        category,
        title: 'Upstream Carrier PIN Verification Rejected (Code 600)',
        summary:
          'Sifalo Pay and the upstream mobile-money switch (Waafi / Hormuud EVC Plus / ZAAD) returned HTTP 200 with code 600: "Payment Failed (failed to verify pin)". No funds were captured by Sifalo Pay.',
        operatorGuidance:
          '1) Click "Live Re-Verify with Sifalo" first to confirm verify.php still reports code 600/failed for this SID. 2) Advise the customer to enter their 4-digit EVC Plus / mobile-money wallet PIN (not SIM lock or bank PIN), wait for any previous USSD dialog to close completely, and ensure USD merchant debit is enabled on their line — or use Sifalo Hosted Checkout / Premier Wallet.',
        canRetryCharge: true,
        shouldVerifyFirst: true,
      };
    case 'PUSH_DELIVERY_FAILED':
      return {
        category,
        title: 'Mobile USSD Push Delivery Failed (Code 600)',
        summary:
          'Upstream telecom carrier could not deliver the USSD push prompt to the handset (phone offline, busy on another USSD session, or roaming).',
        operatorGuidance:
          'Ask the customer to ensure cellular signal is active with no open USSD menu, then start a new top-up.',
        canRetryCharge: true,
        shouldVerifyFirst: false,
      };
    case 'INSUFFICIENT_BALANCE':
      return {
        category,
        title: 'Insufficient Mobile Wallet Balance (Code 604)',
        summary:
          'Customer authenticated the prompt, but the mobile-money wallet lacked sufficient USD balance.',
        operatorGuidance:
          'Customer must top up their mobile-money wallet or select a smaller deposit amount before starting a new deposit.',
        canRetryCharge: true,
        shouldVerifyFirst: false,
      };
    case 'REFUNDED':
      return {
        category,
        title: 'Transaction Refunded on Sifalo Pay (Code 605)',
        summary: 'Sifalo Pay reported code 605 (refunded).',
        operatorGuidance: 'Audit customer wallet ledger for matching refund/adjustment.',
        canRetryCharge: false,
        shouldVerifyFirst: false,
      };
    case 'PROVIDER_DECLINED':
      return {
        category,
        title: 'Declined by Payment Provider (Code 600)',
        summary:
          params.providerMessage ||
          'Sifalo Pay returned code 600 (status: failed) without settling funds.',
        operatorGuidance:
          'Re-verify once against verify.php using the recorded SID; if still failed, customer may safely initiate a new deposit.',
        canRetryCharge: true,
        shouldVerifyFirst: true,
      };
    default:
      return {
        category: 'UNCERTAIN_NEEDS_VERIFY' as const,
        title: 'Uncertain Gateway Outcome — Server Verification Required',
        summary:
          'Gateway request timed out or returned an ambiguous payload. SSOM preserved the transaction without marking it failed.',
        operatorGuidance:
          'Click "Live Re-Verify with Sifalo" to query verify.php using the original SID / deposit reference before allowing a new charge.',
        canRetryCharge: false,
        shouldVerifyFirst: true,
      };
  }
}

/**
 * Requirement 9: Detailed Admin Diagnostics for wallet deposit status, sanitized Sifalo Pay
 * response fields, verification attempt timeline, webhook deliveries, and audit trail.
 */
export async function getAdminWalletDepositDiagnostics(depositCodeOrId: string) {
  const cleanRef = depositCodeOrId.trim();
  if (!cleanRef) {
    throw AppError.badRequest('depositCode is required', 'MISSING_DEPOSIT_CODE');
  }

  const deposit = await WalletDeposit.findOne({
    $or: [{ depositId: cleanRef }, { depositCode: cleanRef }, { paymentCode: cleanRef }],
  }).lean();

  if (!deposit) {
    throw AppError.notFound('Wallet deposit record not found', 'DEPOSIT_NOT_FOUND');
  }

  const depositRef = deposit.depositId || deposit.depositCode;
  const legacyPayment = deposit.paymentCode
    ? await Payment.findOne({ paymentCode: deposit.paymentCode }).lean()
    : null;

  const effectiveSid = deposit.sifaloSid || legacyPayment?.providerSid || null;
  const effectiveCode = deposit.providerResponseCode || legacyPayment?.providerResponseCode || null;
  const effectiveMsg =
    deposit.providerResponseMessage ||
    deposit.reviewNote ||
    legacyPayment?.providerResponseMessage ||
    null;
  const effectivePaymentType =
    deposit.sifaloPaymentType || legacyPayment?.sifaloPaymentType || null;
  const effectiveStatus = deposit.paymentStatus || deposit.status;

  // Match webhook deliveries recorded for this deposit or Sifalo SID
  const webhookOr: Record<string, unknown>[] = [{ referenceId: depositRef }];
  if (deposit.paymentCode) webhookOr.push({ referenceId: deposit.paymentCode });
  if (effectiveSid) webhookOr.push({ sid: effectiveSid });

  const [webhookDeliveries, auditTrail] = await Promise.all([
    WebhookEvent.find({
      provider: 'SIFALO_PAY',
      $or: webhookOr,
    })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
    AuditLog.find({
      $or: [
        { entityId: depositRef },
        ...(deposit.paymentCode ? [{ entityId: deposit.paymentCode }] : []),
      ],
    })
      .sort({ createdAt: -1 })
      .limit(25)
      .lean(),
  ]);

  const guidance = buildSifaloDiagnosticGuidance({
    paymentStatus: effectiveStatus,
    providerCode: effectiveCode,
    providerMessage: effectiveMsg,
    paymentType: effectivePaymentType,
    sifaloGateway: deposit.sifaloGateway,
    sifaloSid: effectiveSid,
    diagnosticCategory: deposit.diagnosticCategory,
  });

  const publicWebhookConfigured = Boolean(
    env.BACKEND_PUBLIC_URL &&
      /^https:\/\//i.test(env.BACKEND_PUBLIC_URL) &&
      !env.BACKEND_PUBLIC_URL.includes('localhost') &&
      !env.BACKEND_PUBLIC_URL.includes('127.0.0.1'),
  );

  return {
    deposit: {
      depositId: depositRef,
      depositCode: deposit.depositCode,
      paymentCode: deposit.paymentCode ?? null,
      userId: deposit.userId || deposit.userClerkId,
      amount: deposit.amount,
      amountUsd: fromMinor(deposit.amount, 2),
      currency: deposit.currency ?? 'USD',
      paymentProvider: deposit.paymentProvider || deposit.method,
      paymentStatus: effectiveStatus,
      isChargeInFlight: inFlightDepositCharges.has(depositRef),
      sifaloGateway: deposit.sifaloGateway ?? null,
      sifaloPaymentType: effectivePaymentType,
      sifaloSid: effectiveSid,
      transactionReference: deposit.transactionReference || deposit.providerReference || null,
      maskedPayerPhone: maskSifaloAccount(deposit.payerPhone || legacyPayment?.payerPhone),
      providerResponseCode: effectiveCode,
      providerResponseMessage: scrubSensitiveMessage(effectiveMsg),
      reviewNote: scrubSensitiveMessage(deposit.reviewNote),
      verificationSource: deposit.verificationSource ?? null,
      verifiedBy: deposit.verifiedBy ?? null,
      verificationAttempts: deposit.verificationAttempts ?? 0,
      lastVerifiedAt: deposit.lastVerifiedAt ?? null,
      lastHttpStatus: deposit.lastHttpStatus ?? null,
      lastWebhookAt: deposit.lastWebhookAt ?? null,
      lastWebhookEventKey: deposit.lastWebhookEventKey ?? null,
      confirmedAt: deposit.confirmedAt || deposit.creditedAt || null,
      createdAt: deposit.createdAt,
      updatedAt: deposit.updatedAt,
    },
    environment: {
      mode: sifaloClient.environment,
      gatewayUrl: sifaloClient.getGatewayUrl(),
      verifyUrl: sifaloClient.getVerifyUrl(),
      credentialsConfigured: sifaloClient.isConfigured,
      webhookSecretConfigured: sifaloClient.isWebhookSecretConfigured,
      publicWebhookReachable: publicWebhookConfigured,
    },
    classification: guidance,
    diagnosticEvents: (deposit.diagnosticEvents ?? []).slice().reverse(),
    webhookDeliveries: webhookDeliveries.map((w) => ({
      eventKey: w.eventKey,
      eventType: w.eventType ?? null,
      referenceId: w.referenceId ?? null,
      sid: w.sid ?? null,
      providerCode: w.providerCode ?? null,
      providerStatus: w.providerStatus ?? null,
      providerMessage: scrubSensitiveMessage(w.providerMessage),
      signatureVerified: w.signatureVerified ?? null,
      receivedAt: w.createdAt,
    })),
    auditTrail: auditTrail.map((a) => ({
      action: a.action,
      actor: a.actor,
      actorRole: a.actorRole ?? null,
      entityType: a.entityType,
      entityId: a.entityId,
      meta: a.meta ?? {},
      createdAt: a.createdAt,
    })),
  };
}
