import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/errors.js';
import { updateOwnProfile } from '../services/userService.js';
import {
  createCustomerOrder,
  getCustomerOrder,
  getProtectedDeliveryForCustomer,
  listCustomerOrders,
  toCustomerOrderSummary,
} from '../services/orderService.js';
import {
  cancelCustomerPayment,
  initiatePayment,
  listCustomerPayments,
  submitCustomerPaymentClaim,
  verifySifaloPayment,
} from '../services/paymentService.js';
import {
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/notificationService.js';
import {
  getLinkedTelegramStatus,
  issueTelegramLinkToken,
  unlinkTelegramAccount,
} from '../services/telegramService.js';
import type { OrderStatus } from '../utils/domain.js';

function requireActor(req: Request) {
  if (!req.actor) throw AppError.unauthorized();
  return req.actor;
}

export async function getMe(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const tg = await getLinkedTelegramStatus(actor.clerkUserId);
    res.json({
      success: true,
      data: {
        clerkUserId: actor.user.clerkUserId,
        email: actor.user.email ?? null,
        fullName: actor.user.fullName ?? null,
        phone: actor.user.phone ?? null,
        avatarUrl: actor.user.avatarUrl ?? null,
        role: actor.role,
        createdAt: actor.user.createdAt,
        telegram: tg,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function patchMe(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const updated = await updateOwnProfile(actor.clerkUserId, req.body);
    res.json({
      success: true,
      data: {
        clerkUserId: updated.clerkUserId,
        email: updated.email ?? null,
        fullName: updated.fullName ?? null,
        phone: updated.phone ?? null,
        role: updated.role,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function createOrderHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const idempHeader = req.header('X-Idempotency-Key')?.trim() || undefined;
    const order = await createCustomerOrder({
      userClerkId: actor.clerkUserId,
      customerEmail: actor.user.email ?? undefined,
      productIdOrSlug: req.body.productIdOrSlug,
      quantity: req.body.quantity,
      paymentMethod: req.body.paymentMethod,
      notes: req.body.notes,
      idempotencyKey: idempHeader || req.body.idempotencyKey,
    });
    res.status(201).json({
      success: true,
      data: toCustomerOrderSummary(order),
    });
  } catch (err) {
    next(err);
  }
}

export async function listMyOrdersHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 15);
    const status = typeof req.query.status === 'string' ? (req.query.status as OrderStatus) : undefined;
    const paged = await listCustomerOrders({
      userClerkId: actor.clerkUserId,
      page,
      limit,
      status,
    });
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function getMyOrderHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const order = await getCustomerOrder(actor.clerkUserId, String(req.params.orderCode ?? ''));
    res.json({ success: true, data: order });
  } catch (err) {
    next(err);
  }
}

export async function getMyOrderDeliveryHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const delivery = await getProtectedDeliveryForCustomer({
      userClerkId: actor.clerkUserId,
      orderCode: String(req.params.orderCode ?? ''),
      channel: 'website',
    });
    res.json({ success: true, data: delivery });
  } catch (err) {
    next(err);
  }
}

export async function initiatePaymentHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const result = await initiatePayment({
      userClerkId: actor.clerkUserId,
      orderCode: req.body.orderCode,
      method: req.body.method,
      payerPhone: req.body.payerPhone,
      sifaloGateway: req.body.sifaloGateway,
    });
    res.status(200).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function verifySifaloPaymentHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const result = await verifySifaloPayment({
      userClerkId: actor.clerkUserId,
      orderCode: req.body.orderCode,
      paymentCode: req.body.paymentCode,
      sid: req.body.sid,
    });
    res.status(200).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function cancelPaymentHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const result = await cancelCustomerPayment({
      userClerkId: actor.clerkUserId,
      orderCode: req.body.orderCode,
      sid: req.body.sid,
      reason: req.body.reason,
    });
    res.status(200).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function submitPaymentClaimHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const result = await submitCustomerPaymentClaim({
      userClerkId: actor.clerkUserId,
      orderCode: req.body.orderCode,
      reference: req.body.reference,
      payerPhone: req.body.payerPhone,
      txHash: req.body.txHash,
      network: req.body.network,
      sid: req.body.sid,
      proofNote: req.body.proofNote,
    });
    res.status(200).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function listMyPaymentsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 15);
    const paged = await listCustomerPayments(actor.clerkUserId, page, limit);
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function listMyNotificationsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 20);
    const result = await listUserNotifications(actor.clerkUserId, page, limit);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function markNotificationReadHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const ok = await markNotificationRead(actor.clerkUserId, String(req.params.id ?? ''));
    res.json({ success: true, data: { updated: ok } });
  } catch (err) {
    next(err);
  }
}

export async function markAllNotificationsReadHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const count = await markAllNotificationsRead(actor.clerkUserId);
    res.json({ success: true, data: { modifiedCount: count } });
  } catch (err) {
    next(err);
  }
}

export async function getTelegramStatusHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const status = await getLinkedTelegramStatus(actor.clerkUserId);
    res.json({ success: true, data: status });
  } catch (err) {
    next(err);
  }
}

export async function createTelegramLinkTokenHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const issued = await issueTelegramLinkToken(actor.clerkUserId, {
      expectedTgUserId:
        typeof req.body?.expectedTgUserId === 'string'
          ? req.body.expectedTgUserId
          : undefined,
      purpose: 'CUSTOMER_LINK',
    });
    res.status(201).json({ success: true, data: issued });
  } catch (err) {
    next(err);
  }
}

export async function unlinkTelegramHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireActor(req);
    const unlinked = await unlinkTelegramAccount(actor.clerkUserId);
    res.json({ success: true, data: { unlinked } });
  } catch (err) {
    next(err);
  }
}
