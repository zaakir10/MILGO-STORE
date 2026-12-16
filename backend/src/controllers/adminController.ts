import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/errors.js';
import { getSettings } from '../models/index.js';
import {
  getAdminAnalytics,
  getAdminDashboardOverview,
  listAdminAlerts,
  listAdminAuditLogs,
  listAdminTransactions,
  updatePlatformSettingsByAdmin,
} from '../services/adminService.js';
import {
  assignProductsToCategoryByAdmin,
  createCategoryByAdmin,
  createProductByAdmin,
  deleteCategoryByAdmin,
  deleteProductByAdmin,
  listAdminCategories,
  listAdminProducts,
  updateCategoryByAdmin,
  updateProductByAdmin,
} from '../services/catalogService.js';
import {
  adminManualOrderAction,
  getAdminOrderDetail,
  listAdminOrders,
  toCustomerOrderSummary,
  type AdminOrderFilterView,
} from '../services/orderService.js';
import {
  adminManualFulfillOrder,
  adminMarkOrderManualReview,
  adminRefundCustomerOrder,
  adminRetrySupplierOrder,
  adminUpdateManualFulfillmentNotes,
  assertOrderOpsPermission,
  getAdminOrderFulfillmentHistory,
} from '../services/manualFulfillmentService.js';
import { retryOrderEmailNotification } from '../services/notificationService.js';
import { adminReviewPayment, listAdminPayments, verifySifaloPayment } from '../services/paymentService.js';
import {
  getStockSyncOverviewForAdmin,
  getSupplierStatusOverview,
  listSupplierSyncLogs,
  syncSupplierCatalogToDb,
  updateSupplierSyncSettingsByAdmin,
} from '../services/ggSomaService.js';
import {
  createSupplierByAdmin,
  getSupplierWalletsOverview,
  listSupplierApiLogs,
  listSuppliersForAdmin,
  testSupplierConnectionByAdmin,
  updateSupplierByAdmin,
} from '../services/supplierService.js';
import { Supplier } from '../models/index.js';
import { saveUploadedProductImage } from '../services/uploadService.js';
import {
  listUsersForAdmin,
  updateAccountStatusByStaff,
  updateUserRoleBySuperAdmin,
} from '../services/userService.js';
import { issueTelegramLinkToken } from '../services/telegramService.js';
import type { OrderStatus, PaymentMethod, PaymentStatus, ProductSource, Role } from '../utils/domain.js';

function requireAdminActor(req: Request) {
  if (!req.actor) throw AppError.unauthorized();
  return req.actor;
}

export async function getAdminOverviewHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const data = await getAdminDashboardOverview();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getAdminAnalyticsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const rawRange = typeof req.query.range === 'string' ? req.query.range : '7d';
    const range =
      rawRange === 'today' || rawRange === '7d' || rawRange === '30d' || rawRange === 'custom'
        ? rawRange
        : '7d';
    const data = await getAdminAnalytics({
      range,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function listAdminProductsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const paged = await listAdminProducts({
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 20,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      source: typeof req.query.source === 'string' ? (req.query.source as ProductSource) : undefined,
      isPublished:
        req.query.isPublished === 'true'
          ? true
          : req.query.isPublished === 'false'
            ? false
            : undefined,
    });
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function createAdminProductHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const created = await createProductByAdmin(actor.clerkUserId, req.body);
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

export async function updateAdminProductHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const updated = await updateProductByAdmin(
      actor.clerkUserId,
      String(req.params.id ?? ''),
      req.body,
    );
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

export async function deleteAdminProductHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    await deleteProductByAdmin(actor.clerkUserId, String(req.params.id ?? ''));
    res.json({ success: true, data: { deleted: true } });
  } catch (err) {
    next(err);
  }
}

export async function listAdminCategoriesHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const categories = await listAdminCategories();
    res.json({ success: true, data: categories });
  } catch (err) {
    next(err);
  }
}

export async function createAdminCategoryHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const created = await createCategoryByAdmin(actor.clerkUserId, req.body);
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

export async function updateAdminCategoryHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const updated = await updateCategoryByAdmin(
      actor.clerkUserId,
      String(req.params.id ?? ''),
      req.body,
    );
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

export async function deleteAdminCategoryHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    await deleteCategoryByAdmin(actor.clerkUserId, String(req.params.id ?? ''));
    res.json({ success: true, data: { deleted: true } });
  } catch (err) {
    next(err);
  }
}

export async function listAdminOrdersHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const q = (req.validatedQuery ?? req.query) as {
      page?: number;
      limit?: number;
      status?: OrderStatus;
      view?: AdminOrderFilterView;
      search?: string;
    };
    const paged = await listAdminOrders(q);
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function getAdminOrderDetailHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const detail = await getAdminOrderDetail(String(req.params.orderCode ?? ''));
    res.json({ success: true, data: detail });
  } catch (err) {
    next(err);
  }
}

export async function adminOrderActionHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const orderCode = String(req.params.orderCode ?? '');
    if (req.body.action === 'RETRY_FULFILLMENT') {
      await assertOrderOpsPermission(actor, 'RETRY_SUPPLIER', orderCode);
    } else if (req.body.action === 'REFUND') {
      await assertOrderOpsPermission(actor, 'REFUND', orderCode);
    }
    const order = await adminManualOrderAction({
      adminActor: `admin:${actor.clerkUserId}`,
      orderCode,
      action: req.body.action,
      note: req.body.note,
      refundDestination: req.body.refundDestination,
    });
    res.json({ success: true, data: toCustomerOrderSummary(order, { forAdmin: true }) });
  } catch (err) {
    next(err);
  }
}

export async function adminManualFulfillOrderHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await adminManualFulfillOrder({
      actor,
      orderCode: String(req.params.orderCode ?? ''),
      deliveryMethod: req.body.deliveryMethod,
      payload: req.body.payload,
      deliveryInstructions: req.body.deliveryInstructions,
      adminInternalNotes: req.body.adminInternalNotes,
      confirm: req.body.confirm,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function adminUpdateManualFulfillmentNotesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await adminUpdateManualFulfillmentNotes({
      actor,
      orderCode: String(req.params.orderCode ?? ''),
      deliveryInstructions: req.body.deliveryInstructions,
      adminInternalNotes: req.body.adminInternalNotes,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function adminMarkManualReviewHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await adminMarkOrderManualReview({
      actor,
      orderCode: String(req.params.orderCode ?? ''),
      reason: req.body.reason,
      adminInternalNotes: req.body.adminInternalNotes,
      notifyCustomer: req.body.notifyCustomer,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function adminRetrySupplierOrderHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await adminRetrySupplierOrder({
      actor,
      orderCode: String(req.params.orderCode ?? ''),
      note: req.body.note,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function adminRefundOrderHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await adminRefundCustomerOrder({
      actor,
      orderCode: String(req.params.orderCode ?? ''),
      reason: req.body.reason,
      amountMinor: req.body.amountMinor,
      destination: req.body.destination,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function getAdminOrderFulfillmentHistoryHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    await assertOrderOpsPermission(actor, 'VIEW', String(req.params.orderCode ?? ''));
    const history = await getAdminOrderFulfillmentHistory(String(req.params.orderCode ?? ''));
    res.json({ success: true, data: history });
  } catch (err) {
    next(err);
  }
}

export async function adminRetryOrderNotificationHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const orderCode = String(req.params.orderCode ?? '');
    await assertOrderOpsPermission(actor, 'MANUAL_FULFILL', orderCode);
    const result = await retryOrderEmailNotification(orderCode);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function listAdminPaymentsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const q = (req.validatedQuery ?? req.query) as {
      page?: number;
      limit?: number;
      status?: PaymentStatus;
      method?: PaymentMethod;
      search?: string;
    };
    const paged = await listAdminPayments(q);
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function adminPaymentReviewHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const payment = await adminReviewPayment({
      adminActor: `admin:${actor.clerkUserId}`,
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

export async function adminVerifySifaloPaymentHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await verifySifaloPayment({
      userClerkId: actor.clerkUserId,
      isAdmin: true,
      paymentCode: String(req.params.paymentCode ?? ''),
      sid: typeof req.body?.sid === 'string' ? req.body.sid : undefined,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function listAdminCustomersHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const paged = await listUsersForAdmin({
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 20,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      role: typeof req.query.role === 'string' ? (req.query.role as Role) : undefined,
      category: typeof req.query.category === 'string' ? (req.query.category as Role) : undefined,
      status:
        req.query.status === 'ACTIVE' || req.query.status === 'SUSPENDED'
          ? req.query.status
          : undefined,
      channel:
        req.query.channel === 'TELEGRAM' || req.query.channel === 'CLERK'
          ? req.query.channel
          : undefined,
      actorClerkId: actor.clerkUserId,
    });
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function updateAdminCustomerRoleHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const updated = await updateUserRoleBySuperAdmin({
      actorClerkId: actor.clerkUserId,
      targetClerkId: String(req.params.clerkUserId ?? ''),
      role: req.body.role,
      isActive: req.body.isActive,
      allowAdminBot: req.body.allowAdminBot,
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

export async function updateAdminAccountStatusHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const updated = await updateAccountStatusByStaff({
      actorClerkId: actor.clerkUserId,
      targetClerkId: String(req.params.clerkUserId ?? ''),
      isActive: Boolean(req.body.isActive),
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

export async function getAdminSupplierStatusHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const status = await getSupplierStatusOverview();
    res.json({ success: true, data: status });
  } catch (err) {
    next(err);
  }
}

export async function syncAdminSupplierCatalogHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const report = await syncSupplierCatalogToDb({
      actorClerkId: actor.clerkUserId,
      trigger: 'MANUAL',
      overwritePrices: req.body.overwritePrices,
      publishNewProducts: req.body.publishNewProducts,
      fetchDetails: req.body.fetchDetails,
      waitForDetails: req.body.waitForDetails,
      stockOnly: req.body.stockOnly,
    });
    res.json({ success: true, data: report });
  } catch (err) {
    next(err);
  }
}

export async function listAdminSuppliersHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const data = await listSuppliersForAdmin();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function createAdminSupplierHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const created = await createSupplierByAdmin(actor.clerkUserId, req.body);
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

export async function updateAdminSupplierHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const updated = await updateSupplierByAdmin(
      actor.clerkUserId,
      String(req.params.id ?? ''),
      req.body,
    );
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

export async function testAdminSupplierConnectionHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await testSupplierConnectionByAdmin(
      actor.clerkUserId,
      String(req.params.id ?? ''),
    );
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function syncAdminSupplierByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const sup = await Supplier.findById(String(req.params.id ?? ''));
    if (!sup) throw AppError.notFound('Supplier not found');
    if (sup.code !== 'GG_SOMA' && sup.adapterKey !== 'GG_SOMA') {
      throw AppError.unprocessable(
        `Automatic catalog synchronization adapter is not implemented for "${sup.name}" yet.`,
        'SUPPLIER_SYNC_UNSUPPORTED',
      );
    }
    const report = await syncSupplierCatalogToDb({
      actorClerkId: actor.clerkUserId,
      trigger: 'MANUAL',
      overwritePrices: req.body?.overwritePrices,
      publishNewProducts: req.body?.publishNewProducts,
      fetchDetails: req.body?.fetchDetails,
      waitForDetails: req.body?.waitForDetails,
      stockOnly: req.body?.stockOnly,
    });
    res.json({ success: true, data: report });
  } catch (err) {
    next(err);
  }
}

export async function getAdminSupplierWalletsHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const data = await getSupplierWalletsOverview();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function listAdminSupplierApiLogsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const successParam =
      req.query.success === 'true' ? true : req.query.success === 'false' ? false : undefined;
    const logs = await listSupplierApiLogs({
      supplierId: typeof req.query.supplierId === 'string' ? req.query.supplierId : undefined,
      supplierCode: typeof req.query.supplierCode === 'string' ? req.query.supplierCode : undefined,
      success: successParam,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 30,
    });
    res.json({ success: true, data: logs });
  } catch (err) {
    next(err);
  }
}

export async function getAdminStockSyncOverviewHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const data = await getStockSyncOverviewForAdmin();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function assignAdminCategoryProductsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await assignProductsToCategoryByAdmin(
      actor.clerkUserId,
      String(req.params.id ?? ''),
      req.body.productIds,
      req.body.mode ?? 'ADD',
    );
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function listAdminSupplierSyncLogsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const page = req.query.page ? Number(req.query.page) : 1;
    const limit = req.query.limit ? Number(req.query.limit) : 20;
    const logs = await listSupplierSyncLogs(page, limit);
    res.json({ success: true, data: logs });
  } catch (err) {
    next(err);
  }
}

export async function updateAdminSupplierSettingsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const updated = await updateSupplierSyncSettingsByAdmin(actor.clerkUserId, req.body);
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

export async function uploadAdminProductImageHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const saved = saveUploadedProductImage({
      dataUrl: req.body.dataUrl,
      filename: req.body.filename,
    });
    res.status(201).json({
      success: true,
      data: {
        ...saved,
        uploadedBy: actor.clerkUserId,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function listAdminTransactionsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const paged = await listAdminTransactions({
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 25,
      type:
        typeof req.query.type === 'string'
          ? (req.query.type as 'PAYMENT_CAPTURED' | 'REFUND' | 'SUPPLIER_CHARGE')
          : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function listAdminAlertsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const page = req.query.page ? Number(req.query.page) : 1;
    const limit = req.query.limit ? Number(req.query.limit) : 25;
    const alerts = await listAdminAlerts(page, limit);
    res.json({ success: true, data: alerts });
  } catch (err) {
    next(err);
  }
}

export async function listAdminAuditLogsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const logs = await listAdminAuditLogs({
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 30,
      action: typeof req.query.action === 'string' ? req.query.action : undefined,
      actor: typeof req.query.actor === 'string' ? req.query.actor : undefined,
    });
    res.json({ success: true, data: logs });
  } catch (err) {
    next(err);
  }
}

export async function getAdminSettingsHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const settings = await getSettings();
    res.json({ success: true, data: settings });
  } catch (err) {
    next(err);
  }
}

export async function updateAdminSettingsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const updated = await updatePlatformSettingsByAdmin(
      `admin:${actor.clerkUserId}`,
      actor.role,
      req.body,
    );
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

export async function createAdminTelegramEnrollTokenHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const issued = await issueTelegramLinkToken(actor.clerkUserId, {
      expectedTgUserId:
        typeof req.body?.expectedTgUserId === 'string'
          ? req.body.expectedTgUserId
          : undefined,
      purpose: 'ADMIN_ENROLL',
    });
    res.status(201).json({ success: true, data: issued });
  } catch (err) {
    next(err);
  }
}
