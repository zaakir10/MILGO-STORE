import mongoose, { type ClientSession } from 'mongoose';
import {
  Order,
  Payment,
  Transaction,
  User,
  Wallet,
  WalletDeposit,
  WalletTransaction,
  WebhookEvent,
  getSettings,
  type PaymentDoc,
  type VerificationSource,
  type WalletDepositDoc,
  type WalletDoc,
  type WalletTransactionDoc,
} from '../models/index.js';
import {
  pageParams,
  type Paged,
  type PaymentStatus,
  type TopUpPaymentMethod,
  type WalletTransactionType,
} from '../utils/domain.js';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { fromMinor } from '../utils/money.js';
import { generatePaymentCode } from '../utils/security.js';
import { dispatchNotification } from './notificationService.js';
import { recordAudit } from './auditService.js';

export interface WalletSummaryDTO {
  id: string;
  userClerkId: string;
  currency: string;
  availableBalanceMinor: number;
  pendingBalanceMinor: number;
  pendingDepositsMinor: number;
  pendingDepositsCount: number;
  totalDepositedMinor: number;
  totalSpentMinor: number;
  totalRefundedMinor: number;
  isFrozen: boolean;
  frozenReason: string;
  lastActivityAt?: Date | null;
}

export function toWalletSummary(
  w: WalletDoc,
  pendingStats?: { pendingDepositsMinor: number; pendingDepositsCount: number },
): WalletSummaryDTO {
  return {
    id: String(w._id),
    userClerkId: w.userClerkId,
    currency: w.currency ?? 'USD',
    availableBalanceMinor: Number(w.availableBalanceMinor ?? 0),
    pendingBalanceMinor: Number(w.pendingBalanceMinor ?? 0),
    pendingDepositsMinor: pendingStats?.pendingDepositsMinor ?? 0,
    pendingDepositsCount: pendingStats?.pendingDepositsCount ?? 0,
    totalDepositedMinor: Number(w.totalDepositedMinor ?? 0),
    totalSpentMinor: Number(w.totalSpentMinor ?? 0),
    totalRefundedMinor: Number(w.totalRefundedMinor ?? 0),
    isFrozen: Boolean(w.isFrozen),
    frozenReason: w.frozenReason ?? '',
    lastActivityAt: w.lastActivityAt ?? null,
  };
}

export function generateDepositCode(): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return generatePaymentCode(`DEP-${date}`);
}

export function generateWalletTxCode(): string {
  return generatePaymentCode('WTX');
}

let cachedReplicaSetSupport: boolean | null = null;

async function supportsMongoTransactions(): Promise<boolean> {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return false;
  }
  if (cachedReplicaSetSupport !== null) {
    return cachedReplicaSetSupport;
  }
  try {
    const info = await mongoose.connection.db.admin().command({ hello: 1 });
    cachedReplicaSetSupport = Boolean(info?.setName || info?.msg === 'isdbgrid');
  } catch {
    cachedReplicaSetSupport = false;
  }
  return cachedReplicaSetSupport;
}

/**
 * Runs `work` inside a MongoDB ACID multi-document transaction when connected to a
 * replica set / Atlas / mongos, and falls back gracefully to standalone atomic CAS
 * when running against a local standalone `mongod`.
 */
export async function runWithWalletTransaction<T>(
  work: (session: ClientSession | undefined) => Promise<T>,
): Promise<T> {
  if (!(await supportsMongoTransactions())) {
    return work(undefined);
  }
  const session = await mongoose.startSession();
  try {
    let outcome!: T;
    await session.withTransaction(async () => {
      outcome = await work(session);
    });
    return outcome;
  } catch (err: unknown) {
    const code = (err as { code?: number; codeName?: string })?.code;
    const msg = err instanceof Error ? err.message : '';
    if (
      code === 20 ||
      msg.includes('Transaction numbers are only allowed on a replica set member')
    ) {
      cachedReplicaSetSupport = false;
      return work(undefined);
    }
    throw err;
  } finally {
    await session.endSession().catch(() => undefined);
  }
}

export async function ensureCustomerWallet(
  userClerkId: string,
  session?: ClientSession,
): Promise<WalletDoc> {
  const cleanId = userClerkId.trim();
  if (!cleanId) {
    throw AppError.badRequest('Customer identity is required for wallet operations');
  }
  const doc = await Wallet.findOneAndUpdate(
    { userClerkId: cleanId },
    {
      $setOnInsert: {
        userClerkId: cleanId,
        currency: 'USD',
        availableBalanceMinor: 0,
        pendingBalanceMinor: 0,
        totalDepositedMinor: 0,
        totalSpentMinor: 0,
        totalRefundedMinor: 0,
      },
    },
    { upsert: true, returnDocument: 'after', ...(session ? { session } : {}) },
  );
  if (!doc) {
    throw new AppError('Failed to initialize customer wallet', 500, 'WALLET_INIT_FAILED');
  }
  return doc;
}

async function acquireWalletLedgerLock(dedupeKey: string, eventType: string): Promise<boolean> {
  try {
    await WebhookEvent.create({
      eventKey: `wtx_lock:${dedupeKey}`,
      provider: 'SSOMA_WALLET',
      eventType,
    });
    return true;
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
      return false;
    }
    throw err;
  }
}

async function releaseWalletLedgerLock(dedupeKey: string): Promise<void> {
  await WebhookEvent.deleteOne({ eventKey: `wtx_lock:${dedupeKey}` }).catch(() => undefined);
}

/**
 * Atomically credits a customer's wallet and appends an immutable ledger record.
 * Guaranteed strictly once-only per `dedupeKey` across duplicate webhooks, retries, or concurrent requests.
 */
export async function creditWalletAtomic(params: {
  userClerkId: string;
  amountMinor: number;
  type: Extract<WalletTransactionType, 'DEPOSIT' | 'REFUND' | 'ADJUSTMENT_CREDIT'>;
  dedupeKey: string;
  actor: string;
  reference?: string;
  orderCode?: string;
  depositCode?: string;
  paymentCode?: string;
  note?: string;
  session?: ClientSession;
}): Promise<{
  wallet: WalletDoc;
  transaction: WalletTransactionDoc;
  duplicate: boolean;
}> {
  if (!Number.isSafeInteger(params.amountMinor) || params.amountMinor <= 0) {
    throw AppError.badRequest('Wallet credit amount must be a positive integer minor amount', 'INVALID_AMOUNT');
  }

  const cleanUser = params.userClerkId.trim();
  const cleanDedupe = params.dedupeKey.trim();
  if (!cleanUser || !cleanDedupe) {
    throw AppError.badRequest('userClerkId and dedupeKey are required for wallet credits');
  }

  const execCredit = async (session: ClientSession | undefined) => {
    const existingTx = await WalletTransaction.findOne({ dedupeKey: cleanDedupe }).session(
      session ?? null,
    );
    if (existingTx) {
      const wallet = await ensureCustomerWallet(cleanUser, session);
      return { wallet, transaction: existingTx, duplicate: true };
    }

    if (!session) {
      const lockAcquired = await acquireWalletLedgerLock(cleanDedupe, params.type);
      if (!lockAcquired) {
        const settledTx = await WalletTransaction.findOne({ dedupeKey: cleanDedupe });
        if (settledTx) {
          const wallet = await ensureCustomerWallet(cleanUser);
          return { wallet, transaction: settledTx, duplicate: true };
        }
        throw AppError.conflict('Concurrent wallet credit in progress; please retry.', 'WALLET_CONCURRENCY');
      }
    }

    await ensureCustomerWallet(cleanUser, session);
    const now = new Date();
    const incPayload: Record<string, number> = {
      availableBalanceMinor: params.amountMinor,
    };
    if (params.type === 'DEPOSIT') {
      incPayload.totalDepositedMinor = params.amountMinor;
    } else if (params.type === 'REFUND') {
      incPayload.totalRefundedMinor = params.amountMinor;
    }

    const updatedWallet = await Wallet.findOneAndUpdate(
      { userClerkId: cleanUser },
      {
        $inc: incPayload,
        $set: { lastActivityAt: now },
      },
      { returnDocument: 'after', ...(session ? { session } : {}) },
    );

    if (!updatedWallet) {
      if (!session) await releaseWalletLedgerLock(cleanDedupe);
      throw new AppError('Unable to credit customer wallet', 500, 'WALLET_CREDIT_FAILED');
    }

    const balanceAfter = Number(updatedWallet.availableBalanceMinor);
    const balanceBefore = Math.max(0, balanceAfter - params.amountMinor);

    try {
      const [tx] = await WalletTransaction.create(
        [
          {
            transactionCode: generateWalletTxCode(),
            walletId: updatedWallet._id,
            userClerkId: cleanUser,
            type: params.type,
            direction: 'CREDIT',
            amount: params.amountMinor,
            balanceBefore,
            balanceAfter,
            currency: updatedWallet.currency ?? 'USD',
            status: 'COMPLETED',
            reference: params.reference ?? params.depositCode ?? params.orderCode,
            orderCode: params.orderCode,
            depositCode: params.depositCode,
            paymentCode: params.paymentCode,
            dedupeKey: cleanDedupe,
            actor: params.actor,
            note: params.note,
          },
        ],
        session ? { session } : undefined,
      );

      if (!tx) {
        throw new AppError('Unable to create wallet credit ledger entry', 500, 'WALLET_CREDIT_FAILED');
      }
      return { wallet: updatedWallet, transaction: tx, duplicate: false };
    } catch (err: unknown) {
      if (!session && typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
        await Wallet.updateOne(
          { userClerkId: cleanUser },
          {
            $inc: {
              availableBalanceMinor: -params.amountMinor,
              ...(params.type === 'DEPOSIT' ? { totalDepositedMinor: -params.amountMinor } : {}),
              ...(params.type === 'REFUND' ? { totalRefundedMinor: -params.amountMinor } : {}),
            },
          },
        );
        const existing = await WalletTransaction.findOne({ dedupeKey: cleanDedupe });
        const reloaded = await ensureCustomerWallet(cleanUser);
        if (existing) {
          return { wallet: reloaded, transaction: existing, duplicate: true };
        }
      }
      if (!session) await releaseWalletLedgerLock(cleanDedupe);
      throw err;
    }
  };

  if (params.session) {
    return execCredit(params.session);
  }
  return runWithWalletTransaction(execCredit);
}

/**
 * Atomically debits a customer's available wallet balance using MongoDB conditional
 * `availableBalanceMinor >= amountMinor` CAS so concurrent requests can NEVER overspend
 * or drive the balance negative.
 */
export async function debitWalletAtomic(params: {
  userClerkId: string;
  amountMinor: number;
  type: Extract<WalletTransactionType, 'PURCHASE' | 'ADJUSTMENT_DEBIT'>;
  dedupeKey: string;
  actor: string;
  reference?: string;
  orderCode?: string;
  note?: string;
  session?: ClientSession;
}): Promise<{
  wallet: WalletDoc;
  transaction: WalletTransactionDoc;
  duplicate: boolean;
}> {
  if (!Number.isSafeInteger(params.amountMinor) || params.amountMinor <= 0) {
    throw AppError.badRequest('Wallet debit amount must be a positive integer minor amount', 'INVALID_AMOUNT');
  }

  const cleanUser = params.userClerkId.trim();
  const cleanDedupe = params.dedupeKey.trim();
  if (!cleanUser || !cleanDedupe) {
    throw AppError.badRequest('userClerkId and dedupeKey are required for wallet debits');
  }

  const execDebit = async (session: ClientSession | undefined) => {
    const existingTx = await WalletTransaction.findOne({ dedupeKey: cleanDedupe }).session(
      session ?? null,
    );
    if (existingTx) {
      const wallet = await ensureCustomerWallet(cleanUser, session);
      return { wallet, transaction: existingTx, duplicate: true };
    }

    if (!session) {
      const lockAcquired = await acquireWalletLedgerLock(cleanDedupe, params.type);
      if (!lockAcquired) {
        const settledTx = await WalletTransaction.findOne({ dedupeKey: cleanDedupe });
        if (settledTx) {
          const wallet = await ensureCustomerWallet(cleanUser);
          return { wallet, transaction: settledTx, duplicate: true };
        }
        throw AppError.conflict('Duplicate wallet transaction is already in progress.', 'WALLET_CONCURRENCY');
      }
    }

    const currentWallet = await ensureCustomerWallet(cleanUser, session);
    if (currentWallet.isFrozen) {
      if (!session) await releaseWalletLedgerLock(cleanDedupe);
      throw AppError.forbidden(
        currentWallet.frozenReason
          ? `Wallet is temporarily frozen: ${currentWallet.frozenReason}`
          : 'Your wallet is temporarily frozen. Please contact support.',
        'WALLET_FROZEN',
      );
    }

    const now = new Date();
    const updatedWallet = await Wallet.findOneAndUpdate(
      {
        userClerkId: cleanUser,
        isFrozen: { $ne: true },
        availableBalanceMinor: { $gte: params.amountMinor },
      },
      {
        $inc: {
          availableBalanceMinor: -params.amountMinor,
          ...(params.type === 'PURCHASE' ? { totalSpentMinor: params.amountMinor } : {}),
        },
        $set: { lastActivityAt: now },
      },
      { returnDocument: 'after', ...(session ? { session } : {}) },
    );

    if (!updatedWallet) {
      if (!session) await releaseWalletLedgerLock(cleanDedupe);
      const latest = await ensureCustomerWallet(cleanUser, session);
      if (latest.isFrozen) {
        throw AppError.forbidden('Your wallet is temporarily frozen. Please contact support.', 'WALLET_FROZEN');
      }
      throw AppError.unprocessable(
        'Insufficient balance. Please top up your wallet to continue.',
        'INSUFFICIENT_WALLET_BALANCE',
        {
          requiredMinor: params.amountMinor,
          availableBalanceMinor: latest.availableBalanceMinor,
        },
      );
    }

    const balanceAfter = Number(updatedWallet.availableBalanceMinor);
    const balanceBefore = balanceAfter + params.amountMinor;

    try {
      const [tx] = await WalletTransaction.create(
        [
          {
            transactionCode: generateWalletTxCode(),
            walletId: updatedWallet._id,
            userClerkId: cleanUser,
            type: params.type,
            direction: 'DEBIT',
            amount: params.amountMinor,
            balanceBefore,
            balanceAfter,
            currency: updatedWallet.currency ?? 'USD',
            status: 'COMPLETED',
            reference: params.reference ?? params.orderCode,
            orderCode: params.orderCode,
            dedupeKey: cleanDedupe,
            actor: params.actor,
            note: params.note,
          },
        ],
        session ? { session } : undefined,
      );

      if (!tx) {
        throw new AppError('Unable to create wallet debit ledger entry', 500, 'WALLET_DEBIT_FAILED');
      }
      return { wallet: updatedWallet, transaction: tx, duplicate: false };
    } catch (err: unknown) {
      if (!session) {
        await Wallet.updateOne(
          { userClerkId: cleanUser },
          {
            $inc: {
              availableBalanceMinor: params.amountMinor,
              ...(params.type === 'PURCHASE' ? { totalSpentMinor: -params.amountMinor } : {}),
            },
          },
        );
        await releaseWalletLedgerLock(cleanDedupe);
        if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
          const existing = await WalletTransaction.findOne({ dedupeKey: cleanDedupe });
          const reloaded = await ensureCustomerWallet(cleanUser);
          if (existing) {
            return { wallet: reloaded, transaction: existing, duplicate: true };
          }
        }
      }
      throw err;
    }
  };

  if (params.session) {
    return execDebit(params.session);
  }
  return runWithWalletTransaction(execDebit);
}

export async function getCustomerWalletOverview(userClerkId: string) {
  const wallet = await ensureCustomerWallet(userClerkId);
  const [pendingDeposits, recentDeposits, recentTransactions] = await Promise.all([
    WalletDeposit.find({
      userClerkId,
      status: { $in: ['PENDING', 'PROCESSING', 'REVIEW'] },
    }).lean(),
    WalletDeposit.find({ userClerkId }).sort({ createdAt: -1 }).limit(25).lean(),
    WalletTransaction.find({ userClerkId }).sort({ createdAt: -1 }).limit(30).lean(),
  ]);

  const paymentCodes = recentDeposits
    .map((d) => d.paymentCode)
    .filter((code): code is string => Boolean(code));
  const payments =
    paymentCodes.length > 0
      ? await Payment.find({ paymentCode: { $in: paymentCodes } })
          .select('paymentCode providerSid sifaloPaymentType providerResponseCode providerResponseMessage')
          .lean()
      : [];
  const payMap = new Map(payments.map((p) => [p.paymentCode, p]));

  const deposits = recentDeposits.map((d) => {
    const p = d.paymentCode ? payMap.get(d.paymentCode) : undefined;
    const resolvedSid = d.sifaloSid ?? p?.providerSid ?? null;
    return {
      ...d,
      depositId: d.depositId ?? d.depositCode,
      userId: d.userId ?? d.userClerkId,
      paymentProvider: d.paymentProvider ?? d.method,
      paymentStatus: d.paymentStatus ?? d.status,
      sifaloSid: resolvedSid,
      providerSid: resolvedSid,
      transactionReference: d.transactionReference ?? d.providerReference ?? resolvedSid,
      providerReference: d.providerReference ?? d.transactionReference ?? resolvedSid,
      confirmedAt: d.confirmedAt ?? d.creditedAt ?? null,
      sifaloPaymentType: d.sifaloPaymentType ?? p?.sifaloPaymentType ?? null,
      providerResponseCode: d.providerResponseCode ?? p?.providerResponseCode ?? null,
      providerResponseMessage: d.providerResponseMessage ?? p?.providerResponseMessage ?? null,
    };
  });

  const pendingDepositsMinor = pendingDeposits.reduce((acc, d) => acc + Number(d.amount ?? 0), 0);

  return {
    wallet: toWalletSummary(wallet, {
      pendingDepositsMinor,
      pendingDepositsCount: pendingDeposits.length,
    }),
    deposits,
    transactions: recentTransactions,
  };
}

export async function listCustomerWalletTransactions(params: {
  userClerkId: string;
  page?: number;
  limit?: number;
  type?: WalletTransactionType;
}): Promise<Paged<WalletTransactionDoc>> {
  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 20, 100);
  const filter: Record<string, unknown> = { userClerkId: params.userClerkId };
  if (params.type) filter.type = params.type;

  const [items, total] = await Promise.all([
    WalletTransaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    WalletTransaction.countDocuments(filter),
  ]);

  return {
    items,
    total,
    page,
    limit,
    hasMore: skip + items.length < total,
  };
}

export async function listCustomerWalletDeposits(params: {
  userClerkId: string;
  page?: number;
  limit?: number;
  status?: PaymentStatus;
}): Promise<Paged<WalletDepositDoc>> {
  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 20, 100);
  const filter: Record<string, unknown> = { userClerkId: params.userClerkId };
  if (params.status) filter.status = params.status;

  const [items, total] = await Promise.all([
    WalletDeposit.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    WalletDeposit.countDocuments(filter),
  ]);

  return {
    items,
    total,
    page,
    limit,
    hasMore: skip + items.length < total,
  };
}

/**
 * Credits a customer wallet upon verified `WALLET_TOPUP` Payment completion.
 * Called ONLY from verified server-side pipelines (`finalizeVerifiedPayment`).
 */
export async function creditWalletFromVerifiedTopUpPayment(params: {
  payment: PaymentDoc;
  providerReference: string;
  verifiedAmountMinor: number;
  verificationSource: VerificationSource;
  verifiedBy: string;
}): Promise<{
  deposit: WalletDepositDoc | null;
  credited: boolean;
}> {
  const depositCode = params.payment.depositCode || params.payment.orderCode;
  const deposit = await WalletDeposit.findOne({
    $or: [{ depositCode }, { paymentCode: params.payment.paymentCode }],
  });

  if (!deposit) {
    return { deposit: null, credited: false };
  }

  // Never credit more than the deposit record unless provider verified exact/higher minor amount,
  // and credit the verified amount (must be >= deposit.amount per finalizeVerifiedPayment).
  const creditMinor = deposit.amount;
  const now = new Date();

  const { updatedDeposit, creditRes } = await runWithWalletTransaction(async (session) => {
    const depUpdate = await WalletDeposit.findOneAndUpdate(
      {
        depositCode: deposit.depositCode,
        status: { $ne: 'COMPLETED' },
      },
      {
        $set: {
          status: 'COMPLETED',
          providerReference: params.providerReference,
          verificationSource: params.verificationSource,
          verifiedBy: params.verifiedBy,
          creditedAt: now,
        },
      },
      { returnDocument: 'after', ...(session ? { session } : {}) },
    );

    const creditResult = await creditWalletAtomic({
      userClerkId: deposit.userClerkId,
      amountMinor: creditMinor,
      type: 'DEPOSIT',
      dedupeKey: `wallet_deposit:${deposit.depositCode}`,
      actor: params.verifiedBy,
      reference: params.providerReference || deposit.depositCode,
      depositCode: deposit.depositCode,
      paymentCode: params.payment.paymentCode,
      note: `Wallet deposit verified via ${params.verificationSource} (${deposit.method})`,
      session,
    });

    return { updatedDeposit: depUpdate, creditRes: creditResult };
  });

  if (!creditRes.duplicate) {
    await recordAudit({
      actor: params.verifiedBy,
      action: 'wallet.deposit_credited',
      entityType: 'WalletDeposit',
      entityId: deposit.depositCode,
      meta: {
        userClerkId: deposit.userClerkId,
        amountMinor: creditMinor,
        paymentCode: params.payment.paymentCode,
        method: deposit.method,
        verificationSource: params.verificationSource,
        balanceAfterMinor: creditRes.wallet.availableBalanceMinor,
      },
    });

    await dispatchNotification({
      userClerkId: deposit.userClerkId,
      type: 'WALLET_CREDITED',
      title: 'Wallet Top-Up Confirmed',
      body: `$${fromMinor(creditMinor)} USD has been credited to your SSoma wallet (Ref: ${deposit.depositCode}). Available balance: $${fromMinor(creditRes.wallet.availableBalanceMinor)}.`,
    });
  }

  return {
    deposit: updatedDeposit ?? deposit,
    credited: !creditRes.duplicate,
  };
}

export async function syncWalletDepositStatusFromPayment(params: {
  payment: PaymentDoc;
  status: PaymentStatus;
  providerReference?: string;
  reviewNote?: string;
  verifiedBy?: string;
  customerClaim?: {
    reference?: string;
    payerPhone?: string;
    txHash?: string;
    network?: string;
    proofNote?: string;
    proofUrl?: string;
    submittedAt?: Date;
  };
}) {
  const depositCode = params.payment.depositCode || params.payment.orderCode;
  await WalletDeposit.updateOne(
    {
      $or: [{ depositCode }, { paymentCode: params.payment.paymentCode }],
      status: { $ne: 'COMPLETED' },
    },
    {
      $set: {
        status: params.status,
        ...(params.providerReference ? { providerReference: params.providerReference } : {}),
        ...(params.reviewNote !== undefined ? { reviewNote: params.reviewNote } : {}),
        ...(params.verifiedBy ? { verifiedBy: params.verifiedBy } : {}),
        ...(params.customerClaim ? { customerClaim: params.customerClaim } : {}),
      },
    },
  );
}

/**
 * Refunds an order back to the customer's SSoma wallet idempotently.
 * Enforces `wallet_refund:${orderCode}` deduplication so duplicate refunds are impossible.
 */
export async function refundOrderToWallet(params: {
  orderCode: string;
  userClerkId: string;
  amountMinor: number;
  actor: string;
  reason: string;
  paymentCode?: string | null;
}) {
  const res = await creditWalletAtomic({
    userClerkId: params.userClerkId,
    amountMinor: params.amountMinor,
    type: 'REFUND',
    dedupeKey: `wallet_refund:${params.orderCode}`,
    actor: params.actor,
    reference: params.orderCode,
    orderCode: params.orderCode,
    paymentCode: params.paymentCode ?? undefined,
    note: params.reason,
  });

  if (!res.duplicate) {
    await Transaction.create({
      orderCode: params.orderCode,
      paymentCode: params.paymentCode ?? undefined,
      userClerkId: params.userClerkId,
      type: 'REFUND',
      method: 'WALLET',
      reference: res.transaction.transactionCode,
      amount: params.amountMinor,
      currency: 'USD',
      dedupeKey: `refund:${params.orderCode}`,
      note: params.reason,
    }).catch((e: unknown) => {
      if (typeof e === 'object' && e !== null && (e as { code?: number }).code === 11000) return;
      throw e;
    });

    await dispatchNotification({
      userClerkId: params.userClerkId,
      orderCode: params.orderCode,
      type: 'WALLET_REFUNDED',
      title: 'Order Refunded to Wallet',
      body: `$${fromMinor(params.amountMinor)} USD for order ${params.orderCode} has been refunded to your SSoma wallet. Available balance: $${fromMinor(res.wallet.availableBalanceMinor)}.`,
    });
  }

  return res;
}

/**
 * Merges a standalone Telegram customer wallet (`tg:<tgId>`) into their linked Clerk account
 * safely if Telegram account linking runs.
 */
export async function mergeCustomerWallets(fromClerkId: string, toClerkId: string): Promise<void> {
  if (!fromClerkId || !toClerkId || fromClerkId === toClerkId) return;

  const sourceWallet = await Wallet.findOne({ userClerkId: fromClerkId });
  await Promise.all([
    WalletDeposit.updateMany({ userClerkId: fromClerkId }, { $set: { userClerkId: toClerkId } }),
    WalletTransaction.updateMany({ userClerkId: fromClerkId }, { $set: { userClerkId: toClerkId } }),
  ]);

  if (!sourceWallet) return;

  const targetWallet = await ensureCustomerWallet(toClerkId);
  if (sourceWallet.availableBalanceMinor > 0) {
    await Wallet.updateOne(
      { _id: targetWallet._id },
      {
        $inc: {
          availableBalanceMinor: sourceWallet.availableBalanceMinor,
          totalDepositedMinor: sourceWallet.totalDepositedMinor,
          totalSpentMinor: sourceWallet.totalSpentMinor,
          totalRefundedMinor: sourceWallet.totalRefundedMinor,
        },
        $set: { lastActivityAt: new Date() },
      },
    );
    await WalletTransaction.updateMany(
      { walletId: sourceWallet._id },
      { $set: { walletId: targetWallet._id, userClerkId: toClerkId } },
    );
  }
  await Wallet.deleteOne({ _id: sourceWallet._id });
}

// --- Admin Wallet Queries & SUPER_ADMIN Adjustments -------------------------

export async function listAdminWallets(params: {
  page?: number;
  limit?: number;
  search?: string;
}) {
  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 20, 100);
  const filter: Record<string, unknown> = {};

  if (params.search?.trim()) {
    const q = params.search.trim();
    const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(esc, 'i');
    const matchingUsers = await User.find({
      $or: [
        { clerkUserId: rx },
        { email: rx },
        { fullName: rx },
        { telegramUsername: rx },
        { telegramUserId: rx },
      ],
    })
      .select('clerkUserId')
      .limit(100)
      .lean();
    const userIds = matchingUsers.map((u) => u.clerkUserId);
    filter.$or = [
      { userClerkId: rx },
      ...(userIds.length > 0 ? [{ userClerkId: { $in: userIds } }] : []),
    ];
  }

  const [wallets, total, summaryAgg, pendingAgg] = await Promise.all([
    Wallet.find(filter)
      .sort({ availableBalanceMinor: -1, updatedAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Wallet.countDocuments(filter),
    Wallet.aggregate([
      {
        $group: {
          _id: null,
          totalWallets: { $sum: 1 },
          totalAvailableMinor: { $sum: '$availableBalanceMinor' },
          totalDepositedMinor: { $sum: '$totalDepositedMinor' },
          totalSpentMinor: { $sum: '$totalSpentMinor' },
          totalRefundedMinor: { $sum: '$totalRefundedMinor' },
          frozenCount: { $sum: { $cond: ['$isFrozen', 1, 0] } },
        },
      },
    ]),
    WalletDeposit.aggregate([
      { $match: { status: { $in: ['PENDING', 'PROCESSING', 'REVIEW'] } } },
      {
        $group: {
          _id: null,
          pendingCount: { $sum: 1 },
          pendingMinor: { $sum: '$amount' },
          reviewCount: { $sum: { $cond: [{ $eq: ['$status', 'REVIEW'] }, 1, 0] } },
        },
      },
    ]),
  ]);

  const clerkIds = wallets.map((w) => w.userClerkId);
  const [users, userPendingDeposits] = await Promise.all([
    clerkIds.length > 0
      ? User.find({ clerkUserId: { $in: clerkIds } })
          .select('clerkUserId email fullName phone telegramUserId telegramUsername role')
          .lean()
      : Promise.resolve([]),
    clerkIds.length > 0
      ? WalletDeposit.aggregate([
          {
            $match: {
              userClerkId: { $in: clerkIds },
              status: { $in: ['PENDING', 'PROCESSING', 'REVIEW'] },
            },
          },
          {
            $group: {
              _id: '$userClerkId',
              count: { $sum: 1 },
              minor: { $sum: '$amount' },
            },
          },
        ])
      : Promise.resolve([]),
  ]);

  const userMap = new Map(users.map((u) => [u.clerkUserId, u]));
  const pendingMap = new Map(
    userPendingDeposits.map((p) => [String(p._id), { count: Number(p.count), minor: Number(p.minor) }]),
  );

  const items = wallets.map((w) => {
    const u = userMap.get(w.userClerkId);
    const pend = pendingMap.get(w.userClerkId);
    return {
      ...toWalletSummary(w as unknown as WalletDoc, {
        pendingDepositsCount: pend?.count ?? 0,
        pendingDepositsMinor: pend?.minor ?? 0,
      }),
      customer: u
        ? {
            clerkUserId: u.clerkUserId,
            email: u.email ?? null,
            fullName: u.fullName ?? null,
            phone: u.phone ?? null,
            telegramUserId: u.telegramUserId ?? null,
            telegramUsername: u.telegramUsername ?? null,
            role: u.role,
          }
        : {
            clerkUserId: w.userClerkId,
            email: null,
            fullName: null,
            phone: null,
            telegramUserId: null,
            telegramUsername: null,
            role: 'CUSTOMER',
          },
    };
  });

  const s = (summaryAgg[0] ?? {}) as Record<string, number>;
  const p = (pendingAgg[0] ?? {}) as Record<string, number>;

  return {
    items,
    total,
    page,
    limit,
    hasMore: skip + items.length < total,
    summary: {
      totalWallets: Number(s.totalWallets ?? 0),
      totalAvailableMinor: Number(s.totalAvailableMinor ?? 0),
      totalDepositedMinor: Number(s.totalDepositedMinor ?? 0),
      totalSpentMinor: Number(s.totalSpentMinor ?? 0),
      totalRefundedMinor: Number(s.totalRefundedMinor ?? 0),
      frozenCount: Number(s.frozenCount ?? 0),
      pendingDepositsCount: Number(p.pendingCount ?? 0),
      pendingDepositsMinor: Number(p.pendingMinor ?? 0),
      reviewDepositsCount: Number(p.reviewCount ?? 0),
    },
  };
}

export async function listAdminWalletDeposits(params: {
  page?: number;
  limit?: number;
  status?: PaymentStatus;
  method?: TopUpPaymentMethod;
  search?: string;
}) {
  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 20, 100);
  const filter: Record<string, unknown> = {};
  if (params.status) filter.status = params.status;
  if (params.method) filter.method = params.method;

  if (params.search?.trim()) {
    const q = params.search.trim();
    const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(esc, 'i');
    const [matchingUsers, matchingPayments] = await Promise.all([
      User.find({
        $or: [{ email: rx }, { fullName: rx }, { clerkUserId: rx }, { telegramUsername: rx }],
      })
        .select('clerkUserId')
        .limit(100)
        .lean(),
      Payment.find({
        purpose: 'WALLET_TOPUP',
        $or: [{ providerSid: rx }, { reference: rx }, { paymentCode: rx }],
      })
        .select('paymentCode')
        .limit(100)
        .lean(),
    ]);
    const userIds = matchingUsers.map((u) => u.clerkUserId);
    const matchingPayCodes = matchingPayments.map((p) => p.paymentCode);
    filter.$or = [
      { depositId: rx },
      { depositCode: rx },
      { paymentCode: rx },
      { sifaloSid: rx },
      { transactionReference: rx },
      { providerReference: rx },
      { 'customerClaim.reference': rx },
      { 'customerClaim.txHash': rx },
      { 'customerClaim.payerPhone': rx },
      { userId: rx },
      { userClerkId: rx },
      ...(userIds.length > 0 ? [{ userClerkId: { $in: userIds } }] : []),
      ...(matchingPayCodes.length > 0 ? [{ paymentCode: { $in: matchingPayCodes } }] : []),
    ];
  }

  const [deposits, total] = await Promise.all([
    WalletDeposit.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    WalletDeposit.countDocuments(filter),
  ]);

  const clerkIds = [...new Set(deposits.map((d) => d.userClerkId))];
  const paymentCodes = deposits
    .map((d) => d.paymentCode)
    .filter((code): code is string => Boolean(code));
  const [users, payments] = await Promise.all([
    clerkIds.length > 0
      ? User.find({ clerkUserId: { $in: clerkIds } })
          .select('clerkUserId email fullName phone telegramUserId telegramUsername')
          .lean()
      : Promise.resolve([]),
    paymentCodes.length > 0
      ? Payment.find({ paymentCode: { $in: paymentCodes } })
          .select(
            'paymentCode reference providerSid sifaloPaymentType providerResponseCode providerResponseMessage status',
          )
          .lean()
      : Promise.resolve([]),
  ]);

  const userMap = new Map(users.map((u) => [u.clerkUserId, u]));
  const payMap = new Map(payments.map((p) => [p.paymentCode, p]));

  const items = deposits.map((d) => {
    const u = userMap.get(d.userClerkId);
    const p = d.paymentCode ? payMap.get(d.paymentCode) : undefined;
    const resolvedSid = d.sifaloSid ?? p?.providerSid ?? null;
    const resolvedRef =
      d.transactionReference ?? d.providerReference ?? p?.reference ?? resolvedSid;
    return {
      ...d,
      depositId: d.depositId ?? d.depositCode,
      userId: d.userId ?? d.userClerkId,
      paymentProvider: d.paymentProvider ?? d.method,
      paymentStatus: d.paymentStatus ?? d.status,
      sifaloSid: resolvedSid,
      providerSid: resolvedSid,
      transactionReference: resolvedRef,
      providerReference: resolvedRef,
      confirmedAt: d.confirmedAt ?? d.creditedAt ?? null,
      sifaloPaymentType: d.sifaloPaymentType ?? p?.sifaloPaymentType ?? null,
      providerResponseCode: d.providerResponseCode ?? p?.providerResponseCode ?? null,
      providerResponseMessage: d.providerResponseMessage ?? p?.providerResponseMessage ?? null,
      customer: u
        ? {
            clerkUserId: u.clerkUserId,
            email: u.email ?? null,
            fullName: u.fullName ?? null,
            phone: u.phone ?? null,
            telegramUserId: u.telegramUserId ?? null,
            telegramUsername: u.telegramUsername ?? null,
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

export async function listAdminWalletTransactions(params: {
  page?: number;
  limit?: number;
  type?: WalletTransactionType;
  userClerkId?: string;
  search?: string;
}) {
  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 30, 100);
  const filter: Record<string, unknown> = {};
  if (params.type) filter.type = params.type;
  if (params.userClerkId?.trim()) filter.userClerkId = params.userClerkId.trim();

  if (params.search?.trim()) {
    const q = params.search.trim();
    const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(esc, 'i');
    const matchingUsers = await User.find({
      $or: [{ email: rx }, { fullName: rx }, { clerkUserId: rx }],
    })
      .select('clerkUserId')
      .limit(100)
      .lean();
    const userIds = matchingUsers.map((u) => u.clerkUserId);
    filter.$or = [
      { transactionCode: rx },
      { reference: rx },
      { orderCode: rx },
      { depositCode: rx },
      { paymentCode: rx },
      { userClerkId: rx },
      ...(userIds.length > 0 ? [{ userClerkId: { $in: userIds } }] : []),
    ];
  }

  const [txs, total] = await Promise.all([
    WalletTransaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    WalletTransaction.countDocuments(filter),
  ]);

  const clerkIds = [...new Set(txs.map((t) => t.userClerkId))];
  const users =
    clerkIds.length > 0
      ? await User.find({ clerkUserId: { $in: clerkIds } })
          .select('clerkUserId email fullName')
          .lean()
      : [];
  const userMap = new Map(users.map((u) => [u.clerkUserId, u]));

  return {
    items: txs.map((t) => ({
      ...t,
      customer: userMap.get(t.userClerkId) ?? null,
    })),
    total,
    page,
    limit,
    hasMore: skip + txs.length < total,
  };
}

export async function getAdminCustomerWalletDetails(userClerkId: string) {
  const cleanId = userClerkId.trim();
  const user = await User.findOne({ clerkUserId: cleanId })
    .select('clerkUserId email fullName phone telegramUserId telegramUsername role isActive')
    .lean();
  if (!user) {
    throw AppError.notFound('Customer account not found', 'USER_NOT_FOUND');
  }

  const overview = await getCustomerWalletOverview(cleanId);
  const walletOrders = await Order.find({
    userClerkId: cleanId,
    paymentMethod: 'WALLET',
  })
    .select('orderCode productName quantity amount status failureReason createdAt')
    .sort({ createdAt: -1 })
    .limit(20)
    .lean();

  return {
    customer: user,
    ...overview,
    recentDeposits: overview.deposits,
    recentTransactions: overview.transactions,
    walletOrders,
  };
}

export async function adminAdjustWalletBalance(params: {
  adminActor: string;
  adminRole: string;
  userClerkId: string;
  direction: 'CREDIT' | 'DEBIT';
  amountMinor: number;
  reason: string;
  idempotencyKey?: string;
}) {
  if (params.adminRole !== 'SUPER_ADMIN') {
    throw AppError.forbidden(
      'Only SUPER_ADMIN may perform direct wallet balance adjustments.',
      'SUPER_ADMIN_REQUIRED',
    );
  }

  const reason = params.reason.trim();
  if (reason.length < 5) {
    throw AppError.badRequest(
      'A clear audit reason (at least 5 characters) is required for wallet adjustments.',
      'REASON_REQUIRED',
    );
  }

  const user = await User.findOne({ clerkUserId: params.userClerkId.trim() }).lean();
  if (!user) {
    throw AppError.notFound('Target customer account not found', 'USER_NOT_FOUND');
  }

  if (!Number.isSafeInteger(params.amountMinor) || params.amountMinor <= 0) {
    throw AppError.badRequest('Adjustment amount must be a positive integer minor USD amount');
  }

  const dedupeKey = params.idempotencyKey?.trim()
    ? `wallet_adj:${params.userClerkId}:${params.idempotencyKey.trim()}`
    : `wallet_adj:${params.userClerkId}:${generateWalletTxCode()}`;

  const result =
    params.direction === 'CREDIT'
      ? await creditWalletAtomic({
          userClerkId: user.clerkUserId,
          amountMinor: params.amountMinor,
          type: 'ADJUSTMENT_CREDIT',
          dedupeKey,
          actor: params.adminActor,
          reference: dedupeKey,
          note: reason,
        })
      : await debitWalletAtomic({
          userClerkId: user.clerkUserId,
          amountMinor: params.amountMinor,
          type: 'ADJUSTMENT_DEBIT',
          dedupeKey,
          actor: params.adminActor,
          reference: dedupeKey,
          note: reason,
        });

  if (!result.duplicate) {
    await recordAudit({
      actor: params.adminActor,
      actorRole: params.adminRole,
      action: 'wallet.admin_adjustment',
      entityType: 'Wallet',
      entityId: user.clerkUserId,
      meta: {
        direction: params.direction,
        amountMinor: params.amountMinor,
        balanceBefore: result.transaction.balanceBefore,
        balanceAfter: result.transaction.balanceAfter,
        transactionCode: result.transaction.transactionCode,
        reason,
      },
    });

    await dispatchNotification({
      userClerkId: user.clerkUserId,
      type: 'WALLET_ADJUSTMENT',
      title: params.direction === 'CREDIT' ? 'Wallet Credited' : 'Wallet Adjusted',
      body: `An administrator ${
        params.direction === 'CREDIT' ? 'credited' : 'debited'
      } $${fromMinor(params.amountMinor)} USD on your SSoma wallet (${reason}). Current balance: $${fromMinor(result.wallet.availableBalanceMinor)}.`,
    });

    logger.info(
      {
        adminActor: params.adminActor,
        userClerkId: user.clerkUserId,
        direction: params.direction,
        amountMinor: params.amountMinor,
        transactionCode: result.transaction.transactionCode,
      },
      'Admin wallet balance adjustment recorded',
    );
  }

  return result;
}

export async function adminSetWalletFreezeState(params: {
  adminActor: string;
  adminRole: string;
  userClerkId: string;
  isFrozen: boolean;
  reason?: string;
}) {
  if (params.adminRole !== 'SUPER_ADMIN') {
    throw AppError.forbidden(
      'Only SUPER_ADMIN may freeze or unfreeze customer wallets.',
      'SUPER_ADMIN_REQUIRED',
    );
  }
  const wallet = await ensureCustomerWallet(params.userClerkId);
  wallet.isFrozen = params.isFrozen;
  wallet.frozenReason = params.isFrozen ? (params.reason?.trim() || 'Frozen by Super Admin') : '';
  await wallet.save();

  await recordAudit({
    actor: params.adminActor,
    actorRole: params.adminRole,
    action: params.isFrozen ? 'wallet.frozen' : 'wallet.unfrozen',
    entityType: 'Wallet',
    entityId: wallet.userClerkId,
    meta: { reason: wallet.frozenReason },
  });

  return wallet;
}

export async function getWalletTopUpMinMaxSettings() {
  const settings = await getSettings();
  return {
    minTopUpMinor: 100, // $1.00 USD
    maxTopUpMinor: 500_000, // $5,000.00 USD
    maintenanceMode: settings.maintenanceMode,
  };
}
