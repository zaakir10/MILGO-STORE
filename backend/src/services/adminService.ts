import {
  AuditLog,
  Notification,
  Order,
  Payment,
  Product,
  Settings,
  Transaction,
  User,
  getSettings,
} from '../models/index.js';
import { readiness } from '../config/env.js';
import { pageParams } from '../utils/domain.js';
import { getSupplierStatusOverview } from './ggSomaService.js';
import { toCustomerOrderSummary } from './orderService.js';
import { recordAudit } from './auditService.js';

/**
 * Real-time MongoDB analytics & administrative operations service.
 * Never returns fabricated statistics — every metric is computed directly from live collections.
 */
export async function getAdminDashboardOverview() {
  const [
    revenueAgg,
    refundAgg,
    supplierChargeAgg,
    totalOrders,
    pendingPaymentsCount,
    completedOrdersCount,
    failedOrdersCount,
    customerCount,
    availableProductsCount,
    totalProductsCount,
    orderStatusBuckets,
    paymentStatusBuckets,
    inactiveUsersCount,
    totalUsersCount,
    roleUserCount,
    roleCustomerCount,
    roleAdminCount,
    roleSuperAdminCount,
    recentOrders,
    recentTransactions,
    recentAudits,
  ] = await Promise.all([
    Transaction.aggregate<{ _id: null; total: number }>([
      { $match: { type: 'PAYMENT_CAPTURED' } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
    Transaction.aggregate<{ _id: null; total: number }>([
      { $match: { type: 'REFUND' } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
    Transaction.aggregate<{ _id: null; total: number }>([
      { $match: { type: 'SUPPLIER_CHARGE' } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
    Order.countDocuments(),
    Payment.countDocuments({ status: { $in: ['PENDING', 'PROCESSING', 'REVIEW'] } }),
    Order.countDocuments({ status: { $in: ['DELIVERED', 'COMPLETED'] } }),
    Order.countDocuments({ status: { $in: ['FAILED', 'SUPPLIER_FAILED'] } }),
    User.countDocuments({ role: 'CUSTOMER', isActive: true }),
    Product.countDocuments({ isPublished: true, availability: { $ne: 'OUT_OF_STOCK' } }),
    Product.countDocuments(),
    Order.aggregate<{ _id: string; count: number }>([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    Payment.aggregate<{ _id: string; count: number }>([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    User.countDocuments({ isActive: false }),
    User.countDocuments(),
    User.countDocuments({
      $or: [{ role: 'USER' }, { role: { $nin: ['CUSTOMER', 'ADMIN', 'SUPER_ADMIN'] } }],
    }),
    User.countDocuments({ role: 'CUSTOMER' }),
    User.countDocuments({ role: 'ADMIN' }),
    User.countDocuments({ role: 'SUPER_ADMIN' }),
    Order.find().sort({ createdAt: -1 }).limit(8),
    Transaction.find().sort({ createdAt: -1 }).limit(8),
    AuditLog.find().sort({ createdAt: -1 }).limit(8),
  ]);

  const orderCountByStatus = new Map(orderStatusBuckets.map((b) => [b._id, b.count]));
  const paymentCountByStatus = new Map(paymentStatusBuckets.map((b) => [b._id, b.count]));

  const grossRevenueMinor = revenueAgg[0]?.total ?? 0;
  const refundedMinor = refundAgg[0]?.total ?? 0;
  const supplierSpendMinor = supplierChargeAgg[0]?.total ?? 0;
  const netRevenueMinor = grossRevenueMinor - refundedMinor;

  return {
    metrics: {
      grossRevenueMinor,
      netRevenueMinor,
      refundedMinor,
      supplierSpendMinor,
      currency: 'USD',
      totalOrders,
      pendingPayments: pendingPaymentsCount,
      completedOrders: completedOrdersCount,
      failedOrders: failedOrdersCount,
      customerCount,
      availableProducts: availableProductsCount,
      totalProducts: totalProductsCount,
    },
    orderPulse: {
      all: totalOrders,
      paymentPending: orderCountByStatus.get('PAYMENT_PENDING') ?? 0,
      paymentReview: orderCountByStatus.get('PAYMENT_REVIEW') ?? 0,
      paid: orderCountByStatus.get('PAID') ?? 0,
      processing: orderCountByStatus.get('PROCESSING') ?? 0,
      delivered:
        (orderCountByStatus.get('DELIVERED') ?? 0) +
        (orderCountByStatus.get('COMPLETED') ?? 0),
      failed:
        (orderCountByStatus.get('FAILED') ?? 0) +
        (orderCountByStatus.get('SUPPLIER_FAILED') ?? 0),
      cancelled: orderCountByStatus.get('CANCELLED') ?? 0,
      refunded: orderCountByStatus.get('REFUNDED') ?? 0,
    },
    paymentPulse: {
      pending: paymentCountByStatus.get('PENDING') ?? 0,
      processing: paymentCountByStatus.get('PROCESSING') ?? 0,
      review: paymentCountByStatus.get('REVIEW') ?? 0,
      completed: paymentCountByStatus.get('COMPLETED') ?? 0,
      failed: paymentCountByStatus.get('FAILED') ?? 0,
      cancelled: paymentCountByStatus.get('CANCELLED') ?? 0,
      expired: paymentCountByStatus.get('EXPIRED') ?? 0,
      refunded: paymentCountByStatus.get('REFUNDED') ?? 0,
    },
    customerPulse: {
      total: totalUsersCount,
      active: totalUsersCount - inactiveUsersCount,
      inactive: inactiveUsersCount,
      customers: customerCount,
      allCustomers: roleCustomerCount,
      users: roleUserCount,
      admins: roleAdminCount,
      superAdmins: roleSuperAdminCount,
    },
    integrations: {
      mongo: readiness.mongo(),
      clerk: readiness.clerk(),
      clerkWebhook: readiness.clerkWebhook(),
      ggSoma: readiness.ggSoma(),
      evcAutomated: readiness.evc(),
      binancePayAutomated: readiness.binancePay(),
      binanceUsdtRpcAutomated: readiness.binanceUsdt(),
      sifaloPayAutomated: readiness.sifalo(),
      sifaloWebhookSigned: readiness.sifaloWebhook(),
      smtp: readiness.smtp(),
      botAuth: readiness.botAuth(),
    },
    recentOrders: recentOrders.map((o) => ({
      ...toCustomerOrderSummary(o),
      userClerkId: o.userClerkId,
      customerEmail: o.customerEmail ?? null,
    })),
    recentTransactions,
    recentActivity: recentAudits,
  };
}

export async function listAdminTransactions(params: {
  page?: number;
  limit?: number;
  type?: 'PAYMENT_CAPTURED' | 'REFUND' | 'SUPPLIER_CHARGE';
  search?: string;
}) {
  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 25, 100);
  const filter: Record<string, unknown> = {};
  if (params.type) filter.type = params.type;
  if (params.search?.trim()) {
    const escaped = params.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(escaped, 'i');
    filter.$or = [{ orderCode: rx }, { paymentCode: rx }, { reference: rx }];
  }

  const [rawItems, total] = await Promise.all([
    Transaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Transaction.countDocuments(filter),
  ]);

  const clerkIds = [...new Set(rawItems.map((t) => t.userClerkId).filter(Boolean))] as string[];
  const users = clerkIds.length
    ? await User.find({ clerkUserId: { $in: clerkIds } })
        .select('clerkUserId email fullName')
        .lean()
    : [];
  const userMap = new Map(users.map((u) => [u.clerkUserId, u]));
  const items = rawItems.map((t) => {
    const u = t.userClerkId ? userMap.get(t.userClerkId) : undefined;
    return {
      ...t.toObject(),
      _id: String(t._id),
      customerEmail: u?.email ?? null,
      customerName: u?.fullName ?? null,
    };
  });

  return { items, total, page, limit, hasMore: skip + items.length < total };
}

export async function listAdminAuditLogs(params: {
  page?: number;
  limit?: number;
  action?: string;
  actor?: string;
}) {
  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 30, 100);
  const filter: Record<string, unknown> = {};
  if (params.action?.trim()) {
    const escaped = params.action.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.action = new RegExp(escaped, 'i');
  }
  if (params.actor?.trim()) {
    const escaped = params.actor.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.actor = new RegExp(escaped, 'i');
  }

  const [items, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    AuditLog.countDocuments(filter),
  ]);

  return { items, total, page, limit, hasMore: skip + items.length < total };
}

export async function listAdminAlerts(page = 1, limit = 25) {
  const { page: p, limit: l, skip } = pageParams(page, limit, 100);
  const filter = { userClerkId: 'ADMIN' };
  const [items, total, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(l),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userClerkId: 'ADMIN', isRead: false }),
  ]);
  return { items, total, page: p, limit: l, hasMore: skip + items.length < total, unreadCount };
}

export async function updatePlatformSettingsByAdmin(
  adminActor: string,
  adminRole: string,
  updates: Partial<{
    siteName: string;
    supportEmail: string;
    supportTelegram: string;
    maintenanceMode: boolean;
    maintenanceMessage: string;
    enabledPaymentMethods: Array<'EVC_PLUS' | 'BINANCE' | 'SIFALO_PAY'>;
    binanceMode: 'BINANCE_PAY' | 'USDT_WALLET';
    manualPaymentFallback: boolean;
    defaultMarkupPercent: number;
    evcDisplayNumber: string;
    usdtNetwork: 'TRC20' | 'BEP20' | 'ERC20';
    usdtWalletAddress: string;
  }>,
) {
  await getSettings();
  const updated = await Settings.findOneAndUpdate(
    { _id: '_ssoma' },
    { $set: updates },
    { returnDocument: 'after' },
  );

  await recordAudit({
    actor: adminActor,
    actorRole: adminRole,
    action: 'settings.update',
    entityType: 'Settings',
    entityId: '_ssoma',
    meta: updates as Record<string, unknown>,
  });

  return updated;
}

export async function getAdminAnalytics(params: {
  range?: 'today' | '7d' | '30d' | 'custom';
  from?: string;
  to?: string;
}) {
  const now = new Date();
  const range = params.range ?? '7d';

  let startDate: Date;
  let endDate = new Date(now);
  let granularity: 'hour' | 'day' = 'day';

  if (range === 'today') {
    startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0));
    granularity = 'hour';
  } else if (range === '30d') {
    startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29, 0, 0, 0));
  } else if (range === 'custom' && params.from) {
    const parsedFrom = new Date(params.from);
    const parsedTo = params.to ? new Date(params.to) : now;
    if (!Number.isNaN(parsedFrom.getTime()) && !Number.isNaN(parsedTo.getTime())) {
      startDate = new Date(
        Date.UTC(parsedFrom.getUTCFullYear(), parsedFrom.getUTCMonth(), parsedFrom.getUTCDate(), 0, 0, 0),
      );
      endDate = new Date(
        Date.UTC(parsedTo.getUTCFullYear(), parsedTo.getUTCMonth(), parsedTo.getUTCDate(), 23, 59, 59, 999),
      );
      // Cap custom windows to 90 days max to prevent runaway bucket generation
      const maxSpanMs = 90 * 24 * 60 * 60 * 1000;
      if (endDate.getTime() - startDate.getTime() > maxSpanMs) {
        startDate = new Date(endDate.getTime() - maxSpanMs);
      }
      if (startDate > endDate) {
        startDate = new Date(endDate.getTime() - 7 * 24 * 60 * 60 * 1000);
      }
    } else {
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6, 0, 0, 0));
    }
  } else {
    startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6, 0, 0, 0));
  }

  const dateFmt = granularity === 'hour' ? '%Y-%m-%dT%H:00' : '%Y-%m-%d';

  const [txBuckets, orderBuckets] = await Promise.all([
    Transaction.aggregate<{
      _id: { bucket: string; type: string };
      amount: number;
      count: number;
    }>([
      { $match: { createdAt: { $gte: startDate, $lte: endDate } } },
      {
        $group: {
          _id: {
            bucket: { $dateToString: { format: dateFmt, date: '$createdAt' } },
            type: '$type',
          },
          amount: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
    ]),
    Order.aggregate<{
      _id: string;
      orderCount: number;
      deliveredCount: number;
    }>([
      { $match: { createdAt: { $gte: startDate, $lte: endDate } } },
      {
        $group: {
          _id: { $dateToString: { format: dateFmt, date: '$createdAt' } },
          orderCount: { $sum: 1 },
          deliveredCount: {
            $sum: { $cond: [{ $in: ['$status', ['DELIVERED', 'COMPLETED']] }, 1, 0] },
          },
        },
      },
    ]),
  ]);

  const seriesMap = new Map<
    string,
    {
      key: string;
      label: string;
      salesMinor: number;
      refundsMinor: number;
      supplierMinor: number;
      netMinor: number;
      orderCount: number;
      deliveredCount: number;
      captureCount: number;
    }
  >();

  const cursor = new Date(startDate);
  if (granularity === 'hour') {
    for (let h = 0; h < 24; h++) {
      const slot = new Date(startDate.getTime() + h * 3600_000);
      const key = `${slot.toISOString().slice(0, 13)}:00`;
      const label = `${String(slot.getUTCHours()).padStart(2, '0')}:00`;
      seriesMap.set(key, {
        key,
        label,
        salesMinor: 0,
        refundsMinor: 0,
        supplierMinor: 0,
        netMinor: 0,
        orderCount: 0,
        deliveredCount: 0,
        captureCount: 0,
      });
    }
  } else {
    while (cursor <= endDate) {
      const key = cursor.toISOString().slice(0, 10);
      const label = cursor.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      });
      seriesMap.set(key, {
        key,
        label,
        salesMinor: 0,
        refundsMinor: 0,
        supplierMinor: 0,
        netMinor: 0,
        orderCount: 0,
        deliveredCount: 0,
        captureCount: 0,
      });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }

  for (const row of txBuckets) {
    const slot = seriesMap.get(row._id.bucket);
    if (!slot) continue;
    if (row._id.type === 'PAYMENT_CAPTURED') {
      slot.salesMinor += row.amount;
      slot.captureCount += row.count;
    } else if (row._id.type === 'REFUND') {
      slot.refundsMinor += row.amount;
    } else if (row._id.type === 'SUPPLIER_CHARGE') {
      slot.supplierMinor += row.amount;
    }
    slot.netMinor = slot.salesMinor - slot.refundsMinor;
  }

  for (const row of orderBuckets) {
    const slot = seriesMap.get(row._id);
    if (!slot) continue;
    slot.orderCount += row.orderCount;
    slot.deliveredCount += row.deliveredCount;
  }

  const series = [...seriesMap.values()];
  const summary = series.reduce(
    (acc, pt) => ({
      salesMinor: acc.salesMinor + pt.salesMinor,
      refundsMinor: acc.refundsMinor + pt.refundsMinor,
      supplierMinor: acc.supplierMinor + pt.supplierMinor,
      netMinor: acc.netMinor + pt.netMinor,
      orderCount: acc.orderCount + pt.orderCount,
      deliveredCount: acc.deliveredCount + pt.deliveredCount,
      captureCount: acc.captureCount + pt.captureCount,
    }),
    {
      salesMinor: 0,
      refundsMinor: 0,
      supplierMinor: 0,
      netMinor: 0,
      orderCount: 0,
      deliveredCount: 0,
      captureCount: 0,
    },
  );

  return {
    range,
    from: startDate.toISOString().slice(0, 10),
    to: endDate.toISOString().slice(0, 10),
    granularity,
    summary,
    series,
  };
}

export { getSupplierStatusOverview };
