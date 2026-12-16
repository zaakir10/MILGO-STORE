import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/errors.js';
import { isDbConnected } from '../config/db.js';
import { consumeTelegramLinkToken } from '../services/telegramService.js';
import {
  createCustomerOrder,
  getCustomerOrder,
  getProtectedDeliveryForCustomer,
  listAdminOrders,
  listCustomerOrders,
  toCustomerOrderSummary,
} from '../services/orderService.js';
import {
  adminReviewPayment,
  initiatePayment,
  listAdminPayments,
  submitCustomerPaymentClaim,
} from '../services/paymentService.js';
import {
  getAdminDashboardOverview,
  listAdminAlerts,
  listAdminAuditLogs,
  listAdminTransactions,
  updatePlatformSettingsByAdmin,
} from '../services/adminService.js';
import { getSupplierStatusOverview } from '../services/ggSomaService.js';
import { listUsersForAdmin } from '../services/userService.js';
import {
  getBotCatalogSnapshot,
  getPublicProductBySlugOrId,
  listAdminProducts,
  listPublicCategories,
  listPublicProducts,
  type PublicProductFilter,
} from '../services/catalogService.js';
import { readUploadedProductImage } from '../services/uploadService.js';
import { Order } from '../models/index.js';
import type { OrderStatus, PaymentStatus } from '../utils/domain.js';

function requireBotActor(req: Request) {
  if (!req.actor) throw AppError.unauthorized();
  return req.actor;
}

// --- Bot Auth Health Check --------------------------------------------------

export async function botAuthHealthHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    res.json({
      success: true,
      data: {
        authenticated: true,
        service: 'ssoma-backend',
        database: isDbConnected() ? 'connected' : 'disconnected',
        timestamp: new Date().toISOString(),
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Provides real-time published catalog synchronization for the Customer Telegram Bot.
 * Strictly returns public product fields (never supplier cost/refs or internal stock).
 */
export async function botGetCatalogSnapshotHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!isDbConnected()) {
      throw AppError.serviceUnavailable('Catalog database temporarily unavailable', 'DB_UNAVAILABLE');
    }
    const knownVersion =
      typeof req.query.knownVersion === 'string' ? req.query.knownVersion.trim() : undefined;
    const snapshot = await getBotCatalogSnapshot(knownVersion);
    res.json({ success: true, data: snapshot });
  } catch (err) {
    next(err);
  }
}

export async function botListTelegramProductsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!isDbConnected()) {
      throw AppError.serviceUnavailable('Catalog database temporarily unavailable', 'DB_UNAVAILABLE');
    }
    const q = (req.validatedQuery ?? req.query) as PublicProductFilter;
    const paged = await listPublicProducts({ ...q, channel: 'telegram' });
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function botListTelegramCategoriesHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!isDbConnected()) {
      res.json({ success: true, data: [] });
      return;
    }
    const categories = await listPublicCategories('telegram');
    res.json({ success: true, data: categories });
  } catch (err) {
    next(err);
  }
}

export async function botGetTelegramProductDetailHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!isDbConnected()) {
      throw AppError.serviceUnavailable('Catalog database temporarily unavailable', 'DB_UNAVAILABLE');
    }
    const slugOrId = String(req.params.slugOrId ?? '');
    const product = await getPublicProductBySlugOrId(slugOrId, 'telegram');
    res.json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
}

export async function botGetProductMediaHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const media = readUploadedProductImage(String(req.params.filename ?? ''));
    res.setHeader('Content-Type', media.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(media.buffer);
  } catch (err) {
    next(err);
  }
}

// --- Customer Bot Handlers --------------------------------------------------

export async function botLinkAccountHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await consumeTelegramLinkToken({
      rawToken: req.body.token,
      tgUserId: req.body.tgUserId,
      tgUsername: req.body.tgUsername,
      tgFirstName: req.body.tgFirstName,
    });
    res.status(200).json({
      success: true,
      data: {
        linked: true,
        tgUserId: result.account.tgUserId,
        email: result.email,
        role: result.role,
        isAdminAllowed: result.account.isAdminAllowed,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function botGetCustomerMeHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireBotActor(req);
    const tgUserIdHeader = req.header('x-ssoma-telegram-user-id')?.trim() || null;
    const isStandaloneTg =
      actor.user.authSource === 'TELEGRAM' || actor.clerkUserId.startsWith('tg:');
    const orderCount = await Order.countDocuments({ userClerkId: actor.clerkUserId });
    res.json({
      success: true,
      data: {
        clerkUserId: actor.clerkUserId,
        tgUserId: actor.user.telegramUserId ?? tgUserIdHeader,
        tgUsername: actor.user.telegramUsername ?? null,
        email: actor.user.email ?? null,
        fullName: actor.user.fullName ?? null,
        role: actor.role,
        authSource: isStandaloneTg ? 'TELEGRAM' : 'CLERK',
        websiteLinked: !isStandaloneTg,
        registeredAt: actor.user.createdAt ?? null,
        orderCount,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function botCreateOrderHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireBotActor(req);
    const idempHeader = req.header('X-Idempotency-Key')?.trim() || undefined;
    const tgUserId =
      req.header('x-ssoma-telegram-user-id')?.trim() || actor.user.telegramUserId || undefined;
    const tgUsername =
      req.header('x-ssoma-telegram-username')?.trim() || actor.user.telegramUsername || undefined;
    const order = await createCustomerOrder({
      userClerkId: actor.clerkUserId,
      customerEmail: actor.user.email ?? undefined,
      telegramUserId: tgUserId,
      telegramUsername: tgUsername,
      channel: 'telegram',
      productIdOrSlug: req.body.productIdOrSlug,
      quantity: req.body.quantity,
      paymentMethod: req.body.paymentMethod,
      notes: req.body.notes,
      idempotencyKey: idempHeader || req.body.idempotencyKey,
    });
    res.status(201).json({ success: true, data: toCustomerOrderSummary(order) });
  } catch (err) {
    next(err);
  }
}

export async function botInitiatePaymentHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireBotActor(req);
    const result = await initiatePayment({
      userClerkId: actor.clerkUserId,
      orderCode: req.body.orderCode,
      method: req.body.method,
      payerPhone: req.body.payerPhone,
      sifaloGateway: req.body.sifaloGateway,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function botSubmitPaymentClaimHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireBotActor(req);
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
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function botListCustomerOrdersHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireBotActor(req);
    const paged = await listCustomerOrders({
      userClerkId: actor.clerkUserId,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 10,
    });
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function botGetCustomerOrderHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireBotActor(req);
    const order = await getCustomerOrder(actor.clerkUserId, String(req.params.orderCode ?? ''));
    res.json({ success: true, data: order });
  } catch (err) {
    next(err);
  }
}

export async function botGetCustomerDeliveryHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireBotActor(req);
    const chatType = req.header('x-ssoma-telegram-chat-type') ?? 'private';
    const delivery = await getProtectedDeliveryForCustomer({
      userClerkId: actor.clerkUserId,
      orderCode: String(req.params.orderCode ?? ''),
      channel: 'telegram',
      telegramChatType: chatType,
    });
    res.json({ success: true, data: delivery });
  } catch (err) {
    next(err);
  }
}

// --- Admin Bot Enrollment & Handlers ----------------------------------------

export async function botAdminEnrollHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await consumeTelegramLinkToken({
      rawToken: req.body.token,
      tgUserId: req.body.tgUserId,
      tgUsername: req.body.tgUsername,
      tgFirstName: req.body.tgFirstName,
      requireAdminRole: true,
    });
    res.status(200).json({
      success: true,
      data: {
        linked: true,
        tgUserId: result.account.tgUserId,
        email: result.email,
        role: result.role,
        isAdminAllowed: result.account.isAdminAllowed,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function botAdminMeHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireBotActor(req);
    res.json({
      success: true,
      data: {
        clerkUserId: actor.clerkUserId,
        role: actor.role,
        tgUserId: req.header('x-ssoma-telegram-user-id') ?? null,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function botAdminOverviewHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const overview = await getAdminDashboardOverview();
    res.json({ success: true, data: overview });
  } catch (err) {
    next(err);
  }
}

export async function botAdminSupplierBalanceHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const status = await getSupplierStatusOverview();
    res.json({ success: true, data: status });
  } catch (err) {
    next(err);
  }
}

export async function botAdminListOrdersHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const status = typeof req.query.status === 'string' ? (req.query.status as OrderStatus) : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const paged = await listAdminOrders({
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 10,
      status,
      search,
    });
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function botAdminGetOrderHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const code = String(req.params.orderCode ?? '').trim();
    const order = await Order.findOne({ orderCode: code });
    if (!order) throw AppError.notFound('Order not found');
    res.json({
      success: true,
      data: {
        ...toCustomerOrderSummary(order),
        userClerkId: order.userClerkId,
        customerEmail: order.customerEmail ?? null,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function botAdminListPaymentsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const status =
      typeof req.query.status === 'string'
        ? (req.query.status as PaymentStatus)
        : ('REVIEW' as PaymentStatus);
    const paged = await listAdminPayments({
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 10,
      status,
    });
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function botAdminReviewPaymentHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireBotActor(req);
    const tgId = req.header('x-ssoma-telegram-user-id') ?? 'unknown';
    const payment = await adminReviewPayment({
      adminActor: `bot:admin:${actor.clerkUserId}:tg:${tgId}`,
      adminRole: actor.role,
      paymentCode: String(req.params.paymentCode ?? ''),
      decision: req.body.decision,
      reviewNote: req.body.reviewNote,
    });
    res.json({ success: true, data: payment });
  } catch (err) {
    next(err);
  }
}

export async function botAdminTransactionsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const paged = await listAdminTransactions({
      page: 1,
      limit: req.query.limit ? Number(req.query.limit) : 10,
    });
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function botAdminCustomerLookupHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const search = typeof req.query.q === 'string' ? req.query.q : undefined;
    const paged = await listUsersForAdmin({ page: 1, limit: 10, search });
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function botAdminProductsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const search = typeof req.query.q === 'string' ? req.query.q : undefined;
    const paged = await listAdminProducts({ page: 1, limit: 12, search });
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function botAdminAlertsHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const alerts = await listAdminAlerts(1, 15);
    res.json({ success: true, data: alerts });
  } catch (err) {
    next(err);
  }
}

export async function botAdminAuditLogsHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const logs = await listAdminAuditLogs({ page: 1, limit: 10 });
    res.json({ success: true, data: logs });
  } catch (err) {
    next(err);
  }
}

export async function botAdminMaintenanceHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireBotActor(req);
    const tgId = req.header('x-ssoma-telegram-user-id') ?? 'unknown';
    const updated = await updatePlatformSettingsByAdmin(
      `bot:superadmin:${actor.clerkUserId}:tg:${tgId}`,
      actor.role,
      {
        maintenanceMode: req.body.maintenanceMode,
        ...(req.body.maintenanceMessage !== undefined
          ? { maintenanceMessage: req.body.maintenanceMessage }
          : {}),
      },
    );
    res.json({
      success: true,
      data: {
        maintenanceMode: updated?.maintenanceMode ?? false,
        maintenanceMessage: updated?.maintenanceMessage ?? '',
      },
    });
  } catch (err) {
    next(err);
  }
}
