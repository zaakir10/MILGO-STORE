import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/errors.js';
import { toMinor } from '../utils/money.js';
import type { PaymentStatus, TopUpPaymentMethod, WalletTransactionType } from '../utils/domain.js';
import {
  adminAdjustWalletBalance,
  adminSetWalletFreezeState,
  getAdminCustomerWalletDetails,
  getCustomerWalletOverview,
  listAdminWalletDeposits,
  listAdminWallets,
  listAdminWalletTransactions,
  listCustomerWalletDeposits,
  listCustomerWalletTransactions,
} from '../services/walletService.js';
import {
  adminReviewWalletDeposit,
  cancelWalletTopUp,
  getAdminWalletDepositDiagnostics,
  initiateWalletTopUp,
  reconcileSifaloWalletDeposits,
  submitWalletTopUpClaim,
  verifyWalletTopUpSifalo,
} from '../services/paymentService.js';

function requireCustomerActor(req: Request) {
  if (!req.actor?.clerkUserId) {
    throw AppError.unauthorized('Authentication required', 'UNAUTHENTICATED');
  }
  return req.actor;
}

function requireAdminActor(req: Request) {
  if (!req.actor?.clerkUserId) {
    throw AppError.unauthorized('Authentication required', 'UNAUTHENTICATED');
  }
  return req.actor;
}

function resolveMinorAmount(body: { amountMinor?: number; amountUsd?: number | string }): number {
  if (body.amountMinor !== undefined) {
    return body.amountMinor;
  }
  if (body.amountUsd !== undefined) {
    return toMinor(body.amountUsd, 2);
  }
  throw AppError.badRequest('Monetary amount is required', 'INVALID_AMOUNT');
}

// --- Customer Wallet Endpoints ----------------------------------------------

export async function getMyWalletHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireCustomerActor(req);
    const data = await getCustomerWalletOverview(actor.clerkUserId);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function listMyWalletTransactionsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireCustomerActor(req);
    const q = (req.validatedQuery ?? req.query) as {
      page?: number;
      limit?: number;
      type?: WalletTransactionType;
    };
    const paged = await listCustomerWalletTransactions({
      userClerkId: actor.clerkUserId,
      page: q.page,
      limit: q.limit,
      type: q.type,
    });
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function listMyWalletDepositsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireCustomerActor(req);
    const q = (req.validatedQuery ?? req.query) as {
      page?: number;
      limit?: number;
      status?: PaymentStatus;
    };
    const paged = await listCustomerWalletDeposits({
      userClerkId: actor.clerkUserId,
      page: q.page,
      limit: q.limit,
      status: q.status,
    });
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function initiateWalletTopUpHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireCustomerActor(req);
    const idempHeader = req.header('X-Idempotency-Key')?.trim() || undefined;
    const amountMinor = resolveMinorAmount(req.body);
    const result = await initiateWalletTopUp({
      userClerkId: actor.clerkUserId,
      amountMinor,
      method: req.body.method as TopUpPaymentMethod,
      payerPhone: req.body.payerPhone,
      sifaloGateway: req.body.sifaloGateway,
      idempotencyKey: idempHeader || req.body.idempotencyKey,
    });
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function submitWalletTopUpClaimHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireCustomerActor(req);
    const result = await submitWalletTopUpClaim({
      userClerkId: actor.clerkUserId,
      depositCode: req.body.depositCode,
      reference: req.body.reference,
      payerPhone: req.body.payerPhone,
      txHash: req.body.txHash,
      network: req.body.network,
      sid: req.body.sid,
      proofNote: req.body.proofNote,
      proofUrl: req.body.proofUrl,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function verifyWalletTopUpSifaloHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireCustomerActor(req);
    const result = await verifyWalletTopUpSifalo({
      userClerkId: actor.clerkUserId,
      depositId: req.body.depositId,
      depositCode: req.body.depositCode || req.body.depositId,
      paymentCode: req.body.paymentCode,
      sid: req.body.sid,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function cancelWalletTopUpHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireCustomerActor(req);
    const result = await cancelWalletTopUp({
      userClerkId: actor.clerkUserId,
      depositCode: String(req.body.depositCode || req.body.depositId || ''),
      sid: req.body.sid,
      reason: req.body.reason,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

// --- Admin & SUPER_ADMIN Wallet Endpoints -----------------------------------

export async function listAdminWalletsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const q = (req.validatedQuery ?? req.query) as {
      page?: number;
      limit?: number;
      search?: string;
    };
    const data = await listAdminWallets(q);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function listAdminWalletDepositsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const q = (req.validatedQuery ?? req.query) as {
      page?: number;
      limit?: number;
      status?: PaymentStatus;
      method?: TopUpPaymentMethod;
      search?: string;
    };
    const data = await listAdminWalletDeposits(q);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function listAdminWalletTransactionsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const q = (req.validatedQuery ?? req.query) as {
      page?: number;
      limit?: number;
      type?: WalletTransactionType;
      userClerkId?: string;
      search?: string;
    };
    const data = await listAdminWalletTransactions(q);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getAdminCustomerWalletDetailsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const data = await getAdminCustomerWalletDetails(String(req.params.userClerkId ?? ''));
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function adminReviewWalletDepositHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const data = await adminReviewWalletDeposit({
      adminActor: `admin:${actor.clerkUserId}`,
      adminRole: actor.role,
      depositCode: String(req.params.depositCode ?? ''),
      decision: req.body.decision,
      reviewNote: req.body.reviewNote,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function adminVerifyWalletDepositSifaloHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    requireAdminActor(req);
    const depositCode = String(req.params.depositCode ?? '');
    const sid = typeof req.body?.sid === 'string' ? req.body.sid : undefined;
    const data = await verifyWalletTopUpSifalo({
      isAdmin: true,
      depositId: depositCode,
      depositCode,
      sid,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getAdminWalletDepositDiagnosticsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    requireAdminActor(req);
    const depositCode = String(req.params.depositCode ?? '');
    const data = await getAdminWalletDepositDiagnostics(depositCode);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function adminReconcileSifaloWalletDepositsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const depositCode =
      typeof req.body?.depositCode === 'string'
        ? req.body.depositCode
        : typeof req.body?.depositId === 'string'
          ? req.body.depositId
          : undefined;
    const limit = typeof req.body?.limit === 'number' ? req.body.limit : undefined;
    const data = await reconcileSifaloWalletDeposits({
      depositCode,
      limit,
      actor: `admin:${actor.clerkUserId}`,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function adminAdjustWalletBalanceHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const amountMinor = resolveMinorAmount(req.body);
    const idempHeader = req.header('X-Idempotency-Key')?.trim() || undefined;
    const data = await adminAdjustWalletBalance({
      adminActor: `admin:${actor.clerkUserId}`,
      adminRole: actor.role,
      userClerkId: String(req.params.userClerkId ?? ''),
      direction: req.body.direction,
      amountMinor,
      reason: req.body.reason,
      idempotencyKey: idempHeader || req.body.idempotencyKey,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function adminFreezeWalletHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const data = await adminSetWalletFreezeState({
      adminActor: `admin:${actor.clerkUserId}`,
      adminRole: actor.role,
      userClerkId: String(req.params.userClerkId ?? ''),
      isFrozen: req.body.isFrozen,
      reason: req.body.reason,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}
