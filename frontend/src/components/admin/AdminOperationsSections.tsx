'use client';

import React, { useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Clock,
  CreditCard,
  Crown,
  DollarSign,
  Eye,
  FileText,
  History,
  KeyRound,
  Package,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShoppingCart,
  Smartphone,
  User as UserIcon,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  EmptyStateCard,
  PageHeader,
  PulseStatCard,
  UnderlineTabs,
} from '@/components/dashboard/DashboardPrimitives';
import { InteractiveMetricChart } from '@/components/dashboard/InteractiveMetricChart';
import { FilterToolbar } from '@/components/dashboard/FilterToolbar';
import {
  formatDateTime,
  formatUsd,
  fulfillmentMethodLabel,
  fulfillmentStatusBadge,
  orderStatusBadge,
  paymentMethodLabel,
  paymentStatusBadge,
  toneClasses,
} from '@/lib/format';
import type {
  AccountRole,
  AdminAccountCounts,
  AdminAlertItem,
  AdminAnalyticsData,
  AdminAuditLogItem,
  AdminOrderFilterView,
  AdminOrderItem,
  AdminOverviewData,
  AdminPaymentItem,
  AdminSectionId,
  AdminTransactionItem,
} from './types';

export function AdminHomeOverviewSection({
  overview,
  analytics,
  accountCounts,
  myRole,
  onNavigate,
}: {
  overview: AdminOverviewData;
  analytics?: AdminAnalyticsData | null;
  accountCounts?: AdminAccountCounts | null;
  myRole?: AccountRole | null;
  onNavigate: (sec: AdminSectionId) => void;
}) {
  const [chartTab, setChartTab] = useState<'sales' | 'orders'>('sales');
  const m = overview.metrics;
  const orderPulse = overview.orderPulse;
  const cp = overview.customerPulse;
  const integrationList = Object.entries(overview.integrations ?? {});

  const pendingOrdersCount =
    (orderPulse?.paymentPending ?? 0) +
    (orderPulse?.paymentReview ?? 0) +
    (orderPulse?.paid ?? 0) +
    (orderPulse?.processing ?? 0);

  const totalCustomers = accountCounts?.customers ?? cp?.allCustomers ?? m.customerCount;
  const totalUsers = accountCounts?.users ?? cp?.users ?? 0;
  const totalAdmins = accountCounts?.admins ?? cp?.admins ?? 0;
  const totalSuperAdmins = accountCounts?.superAdmins ?? cp?.superAdmins ?? 0;
  const isSuperAdmin = myRole === 'SUPER_ADMIN';

  const chartSalesPoints = (analytics?.series ?? []).map((pt) => ({
    key: pt.key,
    label: pt.label,
    value: pt.salesMinor / 100,
    formattedValue: formatUsd(pt.salesMinor, 'USD'),
    secondary: `${pt.captureCount} settled`,
  }));

  const chartOrderPoints = (analytics?.series ?? []).map((pt) => ({
    key: pt.key,
    label: pt.label,
    value: pt.orderCount,
    formattedValue: `${pt.orderCount} orders`,
    secondary: `${pt.deliveredCount} delivered`,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        subtitle="Real-time operational metrics, revenue trends, role distribution, and fulfillment telemetry across SSoma."
        badge={{ label: 'Live database telemetry', tone: 'green' }}
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="ssoma-btn-outline !py-2 !text-xs"
            >
              Full Analytics
            </button>
            <button
              type="button"
              onClick={() => onNavigate('products')}
              className="ssoma-btn-primary !py-2 !text-xs"
            >
              Manage Products
            </button>
          </div>
        }
      />

      {/* Row 1: Core Commerce & Revenue KPIs */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <PulseStatCard
          label="Revenue"
          value={formatUsd(m.netRevenueMinor, m.currency)}
          sublabel={`Gross: ${formatUsd(m.grossRevenueMinor, m.currency)}`}
          accent="emerald"
          tinted
          icon={DollarSign}
          onClick={() => onNavigate('transactions')}
        />
        <PulseStatCard
          label="Total Orders"
          value={m.totalOrders}
          sublabel={`${m.completedOrders} delivered`}
          accent="sky"
          tinted
          icon={ShoppingCart}
          onClick={() => onNavigate('orders')}
        />
        <PulseStatCard
          label="Pending Orders"
          value={pendingOrdersCount}
          sublabel={`${orderPulse?.paymentReview ?? 0} review · ${m.failedOrders} failed`}
          accent={pendingOrdersCount > 0 ? 'amber' : 'slate'}
          tinted={pendingOrdersCount > 0}
          icon={Clock}
          onClick={() => onNavigate('orders')}
        />
        <PulseStatCard
          label="Total Products"
          value={m.totalProducts}
          sublabel={`${m.availableProducts} live in store`}
          accent="purple"
          tinted
          icon={Package}
          onClick={() => onNavigate('products')}
        />
      </div>

      {/* Row 2: Separated Account Directory Counts */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <PulseStatCard
          label="Total Customers"
          value={totalCustomers}
          sublabel="Store & Telegram shoppers"
          accent="sky"
          icon={Users}
          onClick={() => onNavigate('customers')}
        />
        <PulseStatCard
          label="Total Users"
          value={totalUsers}
          sublabel="Standard registered accounts"
          accent="slate"
          icon={UserIcon}
          onClick={() => onNavigate('users')}
        />
        <PulseStatCard
          label="Total Admins"
          value={totalAdmins}
          sublabel={isSuperAdmin ? 'Manage admin operators' : 'Operational staff role'}
          accent="purple"
          icon={Shield}
          onClick={isSuperAdmin ? () => onNavigate('admins') : undefined}
        />
        <PulseStatCard
          label="Total Super Admins"
          value={totalSuperAdmins}
          sublabel={isSuperAdmin ? 'Manage system owners' : 'Highest system privilege'}
          accent="amber"
          icon={Crown}
          onClick={isSuperAdmin ? () => onNavigate('super_admins') : undefined}
        />
      </div>

      {/* Sales Overview Chart + Recent Activity Panel */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <div className="ssoma-dash-card flex h-full flex-col p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Sales Overview (Last 7 Days)
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {analytics
                    ? `${analytics.from} to ${analytics.to}`
                    : 'Verified payment settlements & order throughput'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px] dark:border-[#273449] dark:bg-[#0B1120]">
                  <button
                    type="button"
                    onClick={() => setChartTab('sales')}
                    className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                      chartTab === 'sales'
                        ? 'bg-[#4F46E5] text-white'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    Revenue
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartTab('orders')}
                    className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                      chartTab === 'orders'
                        ? 'bg-[#4F46E5] text-white'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    Orders
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('analytics')}
                  className="text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
                >
                  Details &rarr;
                </button>
              </div>
            </div>

            {analytics && analytics.series.length > 0 ? (
              <div className="flex-1">
                {chartTab === 'sales' ? (
                  <InteractiveMetricChart
                    title="Verified Sales Revenue"
                    headline={formatUsd(analytics.summary.salesMinor, 'USD')}
                    subtitle={`${analytics.summary.captureCount} settled capture(s)`}
                    color="#16A34A"
                    points={chartSalesPoints}
                    yAxisFormatter={(v) => `$${v.toFixed(v >= 100 ? 0 : 2)}`}
                  />
                ) : (
                  <InteractiveMetricChart
                    title="Order Volume"
                    headline={`${analytics.summary.orderCount} orders`}
                    subtitle={`${analytics.summary.deliveredCount} delivered`}
                    color="#4F46E5"
                    points={chartOrderPoints}
                    yAxisFormatter={(v) => String(Math.round(v))}
                  />
                )}
              </div>
            ) : (
              <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-[#E2E8F0] p-8 text-center text-xs text-slate-500 dark:border-[#273449] dark:text-slate-400">
                No sales time-series buckets recorded for this window yet.
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="ssoma-dash-card flex h-full flex-col p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Recent Activity
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Latest administrative &amp; security audit events
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('audit_logs')}
                className="text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
              >
                Audit logs &rarr;
              </button>
            </div>
            {overview.recentActivity.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                No recent audit activity recorded.
              </p>
            ) : (
              <div className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                {overview.recentActivity.map((a) => (
                  <div key={a._id} className="flex items-start justify-between gap-3 py-3 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-[#0F172A] dark:text-slate-100">
                        {a.action}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        Actor:{' '}
                        <code className="font-medium text-[#4F46E5] dark:text-[#818CF8]">
                          {a.actor}
                        </code>
                        {a.entityType ? ` · ${a.entityType}` : ''}
                      </p>
                    </div>
                    <span className="shrink-0 text-[10px] text-slate-400 dark:text-slate-500">
                      {formatDateTime(a.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent Orders Preview Table + Gateway Readiness */}
      <div className="ssoma-dash-card overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5 dark:border-[#273449]">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">Recent Orders</h2>
          <button
            type="button"
            onClick={() => onNavigate('orders')}
            className="text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
          >
            View all orders &rarr;
          </button>
        </div>

        {overview.recentOrders.length === 0 ? (
          <p className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No orders recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:border-[#273449] dark:bg-[#0B1120] dark:text-slate-400">
                <tr>
                  <th className="px-5 py-2.5">Order</th>
                  <th className="px-4 py-2.5">Product</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Amount</th>
                  <th className="px-5 py-2.5 text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                {overview.recentOrders.slice(0, 6).map((o) => {
                  const st = orderStatusBadge(o.status);
                  return (
                    <tr
                      key={o.orderCode}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-5 py-3">
                        <code className="font-bold text-[#4F46E5] dark:text-[#818CF8]">
                          {o.orderCode}
                        </code>
                      </td>
                      <td className="px-4 py-3 font-medium text-[#0F172A] dark:text-slate-100">
                        <span className="line-clamp-1">{o.productName}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(st.tone)}`}
                        >
                          {st.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-bold tabular-nums text-[#0F172A] dark:text-white">
                        {formatUsd(o.amount, o.currency)}
                      </td>
                      <td className="px-5 py-3 text-right text-[11px] text-slate-400 dark:text-slate-500">
                        {formatDateTime(o.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Integration Readiness Strip */}
      <div className="ssoma-dash-card p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
            System &amp; Gateway Readiness
          </h2>
          <span className="text-[11px] text-slate-400 dark:text-slate-500">
            Server-verified environment signals
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {integrationList.map(([key, enabled]) => (
            <div
              key={key}
              className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#0B1120]"
            >
              <span className="truncate font-medium text-slate-700 dark:text-slate-300">{key}</span>
              <span
                className={`ml-2 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  enabled
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                    : 'bg-slate-200/80 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                {enabled ? 'Ready' : 'Off'}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminOrdersSection({
  orders,
  overview,
  orderViewFilter = 'ALL',
  orderStatusFilter,
  orderSearch,
  onViewFilterChange,
  onStatusFilterChange,
  onSearchChange,
  onSearchSubmit,
  onRequestOrderAction,
  onOpenManualFulfill,
  onOpenRefundModal,
  onRetrySupplierDirect,
  onInspectOrder,
  onNavigateHome,
}: {
  orders: AdminOrderItem[];
  overview: AdminOverviewData | null;
  orderViewFilter?: AdminOrderFilterView;
  orderStatusFilter: string;
  orderSearch: string;
  onViewFilterChange?: (v: AdminOrderFilterView) => void;
  onStatusFilterChange: (s: string) => void;
  onSearchChange: (q: string) => void;
  onSearchSubmit: () => void;
  onRequestOrderAction: (
    orderCode: string,
    action: 'RETRY_FULFILLMENT' | 'REOPEN_PAYMENT' | 'CANCEL' | 'REFUND',
  ) => void;
  onOpenManualFulfill?: (order: AdminOrderItem) => void;
  onOpenRefundModal?: (order: AdminOrderItem) => void;
  onRetrySupplierDirect?: (orderCode: string) => void;
  onInspectOrder?: (orderCode: string) => void;
  onNavigateHome: () => void;
}) {
  const pulse = overview?.orderPulse;
  const viewTabs: Array<{ id: AdminOrderFilterView; label: string }> = [
    { id: 'ALL', label: 'All Orders' },
    { id: 'SUPPLIER_FAILED', label: 'Supplier Failed' },
    { id: 'MANUAL_REVIEW', label: 'Manual Review' },
    { id: 'MANUAL_FULFILLMENT', label: 'Manual Fulfillment' },
    { id: 'PROCESSING', label: 'Processing' },
    { id: 'COMPLETED', label: 'Completed' },
    { id: 'REFUNDED', label: 'Refunded' },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Orders' },
        ]}
        title="Orders & Manual Fulfillment"
        subtitle="Inspect verified payments, supplier transaction references, manually fulfill supplier-failed orders, retry GG Soma safely, and issue audited refunds."
      />

      {/* Primary Required Order View Filter Tabs */}
      {onViewFilterChange && (
        <div className="flex flex-wrap gap-1.5 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-2 shadow-xs dark:border-[#273449] dark:bg-[#111827]">
          {viewTabs.map((t) => {
            const active = orderViewFilter === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onViewFilterChange(t.id)}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition-all ${
                  active
                    ? 'bg-[#121212] text-[#D4AF37] shadow-xs dark:bg-[#D4AF37] dark:text-[#121212]'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Clickable Orders Pulse Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        <PulseStatCard
          label="All Orders"
          value={pulse?.all ?? orders.length}
          accent="sky"
          tinted
          icon={ShoppingCart}
          active={orderStatusFilter === '' && orderViewFilter === 'ALL'}
          onClick={() => {
            onViewFilterChange?.('ALL');
            onStatusFilterChange('');
          }}
        />
        <PulseStatCard
          label="Needs Review"
          value={pulse?.paymentReview ?? 0}
          accent="amber"
          tinted={(pulse?.paymentReview ?? 0) > 0}
          icon={Eye}
          active={orderStatusFilter === 'PAYMENT_REVIEW'}
          onClick={() => onStatusFilterChange('PAYMENT_REVIEW')}
        />
        <PulseStatCard
          label="Awaiting Payment"
          value={pulse?.paymentPending ?? 0}
          accent="slate"
          icon={Clock}
          active={orderStatusFilter === 'PAYMENT_PENDING'}
          onClick={() => onStatusFilterChange('PAYMENT_PENDING')}
        />
        <PulseStatCard
          label="Paid / Awaiting"
          value={pulse?.paid ?? 0}
          accent="emerald"
          tinted={(pulse?.paid ?? 0) > 0}
          icon={CheckCircle2}
          active={orderStatusFilter === 'PAID'}
          onClick={() => onStatusFilterChange('PAID')}
        />
        <PulseStatCard
          label="Processing"
          value={pulse?.processing ?? 0}
          accent="purple"
          icon={RefreshCw}
          active={orderStatusFilter === 'PROCESSING'}
          onClick={() => onStatusFilterChange('PROCESSING')}
        />
        <PulseStatCard
          label="Completed"
          value={pulse?.delivered ?? 0}
          accent="emerald"
          tinted
          icon={CheckCircle2}
          active={orderStatusFilter === 'DELIVERED' || orderStatusFilter === 'COMPLETED'}
          onClick={() => {
            onViewFilterChange?.('COMPLETED');
            onStatusFilterChange('');
          }}
        />
        <PulseStatCard
          label="Failed"
          value={pulse?.failed ?? 0}
          accent="red"
          icon={XCircle}
          active={orderStatusFilter === 'FAILED' || orderViewFilter === 'SUPPLIER_FAILED'}
          onClick={() => {
            onViewFilterChange?.('SUPPLIER_FAILED');
            onStatusFilterChange('');
          }}
        />
      </div>

      <FilterToolbar
        searchValue={orderSearch}
        onSearchChange={onSearchChange}
        searchPlaceholder="Search orderCode, customer name, email, Telegram ID, @username, or product..."
        onSubmitSearch={onSearchSubmit}
        selects={[
          {
            id: 'ord-status-sel',
            label: 'Exact Status',
            value: orderStatusFilter,
            onChange: onStatusFilterChange,
            options: [
              { value: '', label: 'All statuses' },
              { value: 'SUPPLIER_FAILED', label: 'SUPPLIER_FAILED' },
              { value: 'MANUAL_REVIEW', label: 'MANUAL_REVIEW' },
              { value: 'MANUAL_FULFILLING', label: 'MANUAL_FULFILLING' },
              { value: 'COMPLETED', label: 'COMPLETED' },
              { value: 'DELIVERED', label: 'DELIVERED' },
              { value: 'PAID', label: 'PAID' },
              { value: 'PROCESSING', label: 'PROCESSING' },
              { value: 'PAYMENT_PENDING', label: 'PAYMENT_PENDING' },
              { value: 'PAYMENT_REVIEW', label: 'PAYMENT_REVIEW' },
              { value: 'FAILED', label: 'FAILED' },
              { value: 'REFUND_PENDING', label: 'REFUND_PENDING' },
              { value: 'REFUNDED', label: 'REFUNDED' },
              { value: 'CANCELLED', label: 'CANCELLED' },
            ],
          },
        ]}
        actions={
          <button type="button" onClick={onSearchSubmit} className="ssoma-btn-primary !py-2 !text-xs">
            Apply Filters
          </button>
        }
        resultSummary={`${orders.length} order(s) matching view`}
      />

      {orders.length === 0 ? (
        <EmptyStateCard
          icon={ShoppingCart}
          title="No orders match this view yet"
          description="Try selecting All Orders or clearing search keywords."
        />
      ) : (
        <div className="ssoma-dash-card overflow-hidden">
          {/* Mobile Order Cards */}
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#273449] md:hidden">
            {orders.map((o) => {
              const st = orderStatusBadge(o.status);
              const fBadge = fulfillmentStatusBadge(o.fulfillmentStatus);
              return (
                <div key={o.orderCode} className="space-y-2.5 p-4 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <code className="font-bold text-[#4F46E5] dark:text-[#818CF8]">
                          {o.orderCode}
                        </code>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${toneClasses(st.tone)}`}
                        >
                          {st.label}
                        </span>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(fBadge.tone)}`}
                        >
                          {fBadge.label}
                        </span>
                      </div>
                      <p className="mt-1 font-semibold text-[#0F172A] dark:text-slate-100">
                        {o.productName} &times;{o.quantity}
                        {o.productDurationDays ? ` (${o.productDurationDays}d)` : ''}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-bold tabular-nums text-[#0F172A] dark:text-white">
                        {formatUsd(o.amount, o.currency)}
                      </p>
                      <p className="text-[10px] text-slate-400 dark:text-slate-500">
                        {formatDateTime(o.createdAt)}
                      </p>
                    </div>
                  </div>

                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {o.customerName ? `${o.customerName} · ` : ''}
                    {o.customerEmail ||
                      (o.telegramUserId
                        ? `TG ${o.telegramUserId}${o.telegramUsername ? ` (@${o.telegramUsername})` : ''}`
                        : o.userClerkId)}
                    {o.paymentMethod ? ` · ${paymentMethodLabel(o.paymentMethod)}` : ''}
                    {o.paymentVerified ? ' · Payment Verified' : ''}
                  </p>

                  {o.fulfillmentMethod && (
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                      Method: {fulfillmentMethodLabel(o.fulfillmentMethod)}
                      {o.hasDelivery ? ' · Delivery saved' : ''}
                    </p>
                  )}

                  {o.failureReason && (
                    <p className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700 dark:border-red-800/70 dark:bg-red-950/50 dark:text-red-300">
                      Issue: {o.failureReason}
                    </p>
                  )}

                  {o.supplierStatus && (
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                      {o.supplierStatus.supplier}: {o.supplierStatus.status} &middot;{' '}
                      {o.supplierStatus.attempts} attempt{o.supplierStatus.attempts === 1 ? '' : 's'}
                      {o.supplierStatus.supplierOrderCode ? ` · Ref ${o.supplierStatus.supplierOrderCode}` : ''}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {o.canManualFulfill && onOpenManualFulfill && (
                      <button
                        type="button"
                        onClick={() => onOpenManualFulfill(o)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#D4AF37] px-2.5 py-1.5 text-[11px] font-bold text-[#121212]"
                      >
                        <PackageCheck className="h-3 w-3" />
                        Manual Fulfill
                      </button>
                    )}
                    {(o.canRetryFulfillment || o.canRetryWithGatewayVerify) && (
                      <button
                        type="button"
                        onClick={() =>
                          onRetrySupplierDirect
                            ? onRetrySupplierDirect(o.orderCode)
                            : onRequestOrderAction(o.orderCode, 'RETRY_FULFILLMENT')
                        }
                        className="rounded-lg border border-[#4F46E5]/30 bg-[#EEF2FF] px-2.5 py-1.5 text-[11px] font-semibold text-[#4338CA] dark:border-[#818CF8]/35 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]"
                      >
                        Retry Supplier
                      </button>
                    )}
                    {o.canRefund && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenRefundModal
                            ? onOpenRefundModal(o)
                            : onRequestOrderAction(o.orderCode, 'REFUND')
                        }
                        className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300"
                      >
                        Refund
                      </button>
                    )}
                    {onInspectOrder && (
                      <button
                        type="button"
                        onClick={() => onInspectOrder(o.orderCode)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
                      >
                        <History className="h-3 w-3" />
                        Details &amp; History
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Orders Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9]/80 text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                <tr>
                  <th className="px-5 py-3">Order &amp; Product</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Payment &amp; Method</th>
                  <th className="px-4 py-3">Supplier &amp; Fulfillment</th>
                  <th className="px-4 py-3">Order Status</th>
                  <th className="px-4 py-3">Timestamps</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                {orders.map((o) => {
                  const st = orderStatusBadge(o.status);
                  const fBadge = fulfillmentStatusBadge(o.fulfillmentStatus);
                  return (
                    <tr
                      key={o.orderCode}
                      className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2">
                          <code className="font-bold text-[#4F46E5] dark:text-[#818CF8]">
                            {o.orderCode}
                          </code>
                          {o.channel === 'telegram' && (
                            <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-950/70 dark:text-sky-300">
                              TG
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 max-w-[240px] truncate font-medium text-[#0F172A] dark:text-slate-100">
                          {o.productName} &times;{o.quantity}
                          {o.productDurationDays ? ` · ${o.productDurationDays}d` : ''}
                        </p>
                        {o.failureReason && (
                          <p
                            title={o.failureReason}
                            className="mt-1 max-w-[240px] truncate text-[10.5px] text-red-600 dark:text-red-400"
                          >
                            {o.failureReason}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-slate-600 dark:text-slate-300">
                        {o.customerName && (
                          <p className="max-w-[190px] truncate font-semibold text-[#0F172A] dark:text-white">
                            {o.customerName}
                          </p>
                        )}
                        <p className="max-w-[190px] truncate text-[11px]">
                          {o.customerEmail ||
                            (o.telegramUserId
                              ? `TG ${o.telegramUserId}${o.telegramUsername ? ` (@${o.telegramUsername})` : ''}`
                              : o.userClerkId)}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 tabular-nums">
                        <p className="font-bold text-[#0F172A] dark:text-white">
                          {formatUsd(o.amount, o.currency)}
                        </p>
                        <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                          {o.paymentMethod ? paymentMethodLabel(o.paymentMethod) : '—'}
                          {o.paymentVerified
                            ? ' · Paid'
                            : o.paymentStatus
                              ? ` · ${o.paymentStatus}`
                              : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${toneClasses(fBadge.tone)}`}
                        >
                          {fBadge.label}
                        </span>
                        <p className="mt-0.5 text-[10.5px] text-slate-500 dark:text-slate-400">
                          {fulfillmentMethodLabel(o.fulfillmentMethod)}
                          {o.hasDelivery ? ' · Delivered' : ''}
                        </p>
                        {o.supplierStatus && (
                          <p className="text-[10px] text-slate-400">
                            {o.supplierStatus.status} ({o.supplierStatus.attempts}x)
                            {o.supplierStatus.supplierOrderCode
                              ? ` · ${o.supplierStatus.supplierOrderCode}`
                              : ''}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          title={o.status}
                          className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${toneClasses(st.tone)}`}
                        >
                          {st.label}
                        </span>
                        <span className="mt-0.5 block font-mono text-[10px] text-slate-400">
                          {o.status}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <p>{formatDateTime(o.createdAt)}</p>
                        {o.updatedAt && (
                          <p className="text-[10px] text-slate-400">
                            Upd: {formatDateTime(o.updatedAt)}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {o.canManualFulfill && onOpenManualFulfill && (
                            <button
                              type="button"
                              onClick={() => onOpenManualFulfill(o)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#D4AF37] px-2.5 py-1 text-[11px] font-bold text-[#121212] shadow-xs hover:bg-[#C5A028]"
                            >
                              <PackageCheck className="h-3 w-3" />
                              Manual Fulfill
                            </button>
                          )}
                          {(o.canRetryFulfillment || o.canRetryWithGatewayVerify) && (
                            <button
                              type="button"
                              onClick={() =>
                                onRetrySupplierDirect
                                  ? onRetrySupplierDirect(o.orderCode)
                                  : onRequestOrderAction(o.orderCode, 'RETRY_FULFILLMENT')
                              }
                              className="rounded-lg border border-[#4F46E5]/30 bg-[#EEF2FF] px-2.5 py-1 text-[11px] font-semibold text-[#4338CA] hover:bg-[#4F46E5]/15 dark:border-[#818CF8]/35 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]"
                            >
                              {o.canRetryWithGatewayVerify && !o.paymentVerified
                                ? 'Verify & Retry'
                                : 'Retry Supplier'}
                            </button>
                          )}
                          {o.canRefund && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenRefundModal
                                  ? onOpenRefundModal(o)
                                  : onRequestOrderAction(o.orderCode, 'REFUND')
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Refund Customer
                            </button>
                          )}
                          {o.canReopenPayment && (
                            <button
                              type="button"
                              onClick={() => onRequestOrderAction(o.orderCode, 'REOPEN_PAYMENT')}
                              className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300"
                            >
                              Unlock Payment
                            </button>
                          )}
                          {onInspectOrder && (
                            <button
                              type="button"
                              onClick={() => onInspectOrder(o.orderCode)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              <FileText className="h-3 w-3" />
                              Details &amp; History
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminPaymentsSection({
  payments,
  overview,
  paymentStatusFilter,
  paymentMethodFilter,
  paymentSearch,
  onStatusFilterChange,
  onMethodFilterChange,
  onSearchChange,
  onSearchSubmit,
  onRequestPaymentDecision,
  onVerifySifaloAdmin,
  onNavigateTransactions,
  onNavigateSettings,
  onNavigateHome,
}: {
  payments: AdminPaymentItem[];
  overview: AdminOverviewData | null;
  paymentStatusFilter: string;
  paymentMethodFilter: string;
  paymentSearch: string;
  onStatusFilterChange: (s: string) => void;
  onMethodFilterChange: (m: string) => void;
  onSearchChange: (q: string) => void;
  onSearchSubmit: () => void;
  onRequestPaymentDecision: (paymentCode: string, decision: 'APPROVE' | 'REJECT') => void;
  onVerifySifaloAdmin: (paymentCode: string) => void;
  onNavigateTransactions: () => void;
  onNavigateSettings: () => void;
  onNavigateHome: () => void;
}) {
  const [subTab, setSubTab] = useState<'records' | 'methods'>('records');
  const integr = overview?.integrations ?? {};

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Payment methods' },
        ]}
        title="Payment methods & settlements"
        subtitle="Audit Sifalo Pay, EVC Plus, and Binance payments — verify references server-side or inspect configured payment rails."
        actions={
          <button
            type="button"
            onClick={onNavigateTransactions}
            className="ssoma-btn-outline !py-2 !text-xs"
          >
            View transactions
          </button>
        }
      />

      <UnderlineTabs
        tabs={[
          { id: 'records', label: 'Payment Records', count: payments.length },
          { id: 'methods', label: 'Configured Methods', count: 3 },
        ]}
        activeId={subTab}
        onChange={(id) => setSubTab(id as typeof subTab)}
      />

      {subTab === 'methods' ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="ssoma-dash-card p-5">
            <div className="flex items-center justify-between">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                <CreditCard className="h-4 w-4" />
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                  integr.sifaloPayAutomated
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                }`}
              >
                {integr.sifaloPayAutomated ? 'API Configured' : 'Needs Credentials'}
              </span>
            </div>
            <h3 className="mt-4 text-sm font-bold text-[#0F172A] dark:text-white">Sifalo Pay</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Hosted Checkout &amp; e-Wallet Push (Visa/Mastercard, Waafi/EVC, eDahab, Premier Wallet) with HMAC webhooks.
            </p>
            <button
              type="button"
              onClick={onNavigateSettings}
              className="mt-4 text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
            >
              Configure in Settings &rarr;
            </button>
          </div>

          <div className="ssoma-dash-card p-5">
            <div className="flex items-center justify-between">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400">
                <Smartphone className="h-4 w-4" />
              </span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {integr.evcAutomated ? 'Gateway API' : 'Manual USSD Review'}
              </span>
            </div>
            <h3 className="mt-4 text-sm font-bold text-[#0F172A] dark:text-white">EVC Plus Direct</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Somalia mobile USD settlement supporting USSD instruction display &amp; admin/Telegram confirmation.
            </p>
            <button
              type="button"
              onClick={onNavigateSettings}
              className="mt-4 text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
            >
              Configure USSD Template &rarr;
            </button>
          </div>

          <div className="ssoma-dash-card p-5">
            <div className="flex items-center justify-between">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
                <Wallet className="h-4 w-4" />
              </span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {integr.binancePayAutomated
                  ? 'Binance Pay API'
                  : integr.binanceUsdtRpcAutomated
                    ? 'On-Chain RPC'
                    : 'USDT Review'}
              </span>
            </div>
            <h3 className="mt-4 text-sm font-bold text-[#0F172A] dark:text-white">
              Binance Pay / USDT
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Official Binance Pay v2 checkout or multi-chain TRC20 / BEP20 / ERC20 USDT settlement verification.
            </p>
            <button
              type="button"
              onClick={onNavigateSettings}
              className="mt-4 text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
            >
              Configure Treasury Wallet &rarr;
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <FilterToolbar
            searchValue={paymentSearch}
            onSearchChange={onSearchChange}
            searchPlaceholder="Search TxID, sid, order, email..."
            onSubmitSearch={onSearchSubmit}
            selects={[
              {
                id: 'pay-status-sel',
                label: 'Status',
                value: paymentStatusFilter,
                onChange: onStatusFilterChange,
                options: [
                  { value: '', label: 'All statuses' },
                  { value: 'PENDING', label: 'Pending' },
                  { value: 'PROCESSING', label: 'Processing' },
                  { value: 'REVIEW', label: 'Review (Needs Action)' },
                  { value: 'COMPLETED', label: 'Paid (Completed)' },
                  { value: 'FAILED', label: 'Failed' },
                  { value: 'CANCELLED', label: 'Cancelled' },
                  { value: 'EXPIRED', label: 'Expired' },
                  { value: 'REFUNDED', label: 'Refunded' },
                ],
              },
              {
                id: 'pay-method-sel',
                label: 'Method',
                value: paymentMethodFilter,
                onChange: onMethodFilterChange,
                options: [
                  { value: '', label: 'All methods' },
                  { value: 'SIFALO_PAY', label: 'Sifalo Pay' },
                  { value: 'EVC_PLUS', label: 'EVC Plus' },
                  { value: 'BINANCE', label: 'Binance' },
                ],
              },
            ]}
            actions={
              <button type="button" onClick={onSearchSubmit} className="ssoma-btn-primary !py-2 !text-xs">
                Filter
              </button>
            }
          />

          {payments.length === 0 ? (
            <EmptyStateCard
              icon={CreditCard}
              title="No payments found for selected filters"
              description="Try clearing search keywords or switching the status filter above."
            />
          ) : (
            <div className="ssoma-dash-card overflow-hidden">
              {/* Mobile Payment Cards */}
              <div className="divide-y divide-[#E2E8F0] dark:divide-[#273449] md:hidden">
                {payments.map((pay) => {
                  const txId =
                    pay.transactionId ||
                    pay.providerSid ||
                    pay.reference ||
                    pay.customerClaim?.txHash ||
                    pay.customerClaim?.reference ||
                    pay.paymentCode;
                  const pst = paymentStatusBadge(pay.status);
                  const customerName = pay.customer?.fullName || 'SSoma Customer';
                  const customerEmail = pay.customer?.email || pay.userClerkId;
                  const customerPhone =
                    pay.customer?.phone || pay.payerPhone || pay.customerClaim?.payerPhone;

                  return (
                    <div key={pay._id} className="space-y-3 p-4 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <code className="block truncate font-mono font-bold text-[#4F46E5] dark:text-[#818CF8]">
                            {txId}
                          </code>
                          <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {pay.paymentCode} &middot; {pay.orderCode}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${toneClasses(pst.tone)}`}
                        >
                          {pst.label}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-[#273449] dark:bg-[#0B1120]">
                        <div className="min-w-0">
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">Customer</p>
                          <p className="truncate font-semibold text-[#0F172A] dark:text-slate-100">
                            {customerName}
                          </p>
                          <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                            {customerPhone || customerEmail}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            {paymentMethodLabel(
                              pay.method,
                              pay.sifaloPaymentType || pay.sifaloGateway || pay.network,
                            )}
                          </p>
                          <p className="text-sm font-bold tabular-nums text-[#0F172A] dark:text-white">
                            {formatUsd(pay.amount, pay.currency)}
                          </p>
                          <p className="text-[10px] text-slate-400 dark:text-slate-500">
                            {formatDateTime(
                              pay.paymentDate || pay.paidAt || pay.verifiedAt || pay.createdAt,
                            )}
                          </p>
                        </div>
                      </div>

                      {((pay.method === 'SIFALO_PAY' &&
                        (pay.status === 'PENDING' || pay.status === 'PROCESSING')) ||
                        pay.status === 'REVIEW' ||
                        pay.status === 'PENDING') && (
                        <div className="flex flex-wrap gap-2">
                          {pay.method === 'SIFALO_PAY' &&
                            (pay.status === 'PENDING' || pay.status === 'PROCESSING') && (
                              <button
                                type="button"
                                onClick={() => onVerifySifaloAdmin(pay.paymentCode)}
                                className="inline-flex h-9 flex-1 items-center justify-center rounded-xl border border-[#4F46E5]/30 bg-[#EEF2FF] px-3 text-xs font-semibold text-[#4338CA] dark:border-[#818CF8]/35 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]"
                              >
                                Verify API
                              </button>
                            )}
                          {(pay.status === 'REVIEW' || pay.status === 'PENDING') && (
                            <>
                              <button
                                type="button"
                                onClick={() => onRequestPaymentDecision(pay.paymentCode, 'APPROVE')}
                                className="inline-flex h-9 flex-1 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => onRequestPaymentDecision(pay.paymentCode, 'REJECT')}
                                className="inline-flex h-9 flex-1 items-center justify-center rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-700 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300"
                              >
                                Reject
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Payment Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9]/80 text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                    <tr>
                      <th className="px-5 py-3">Transaction ID</th>
                      <th className="px-4 py-3">Customer</th>
                      <th className="px-4 py-3">Method</th>
                      <th className="px-4 py-3">Amount</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Payment Date</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                    {payments.map((pay) => {
                      const txId =
                        pay.transactionId ||
                        pay.providerSid ||
                        pay.reference ||
                        pay.customerClaim?.txHash ||
                        pay.customerClaim?.reference ||
                        pay.paymentCode;
                      const pst = paymentStatusBadge(pay.status);
                      const customerName = pay.customer?.fullName || 'SSoma Customer';
                      const customerEmail = pay.customer?.email || pay.userClerkId;
                      const customerPhone =
                        pay.customer?.phone || pay.payerPhone || pay.customerClaim?.payerPhone;

                      return (
                        <tr key={pay._id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                          <td className="px-5 py-3.5">
                            <code className="font-mono font-bold text-[#4F46E5] dark:text-[#818CF8]">
                              {txId}
                            </code>
                            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              {pay.paymentCode} &middot; {pay.orderCode}
                            </p>
                          </td>
                          <td className="px-4 py-3.5">
                            <p className="font-semibold text-[#0F172A] dark:text-slate-100">
                              {customerName}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {customerEmail}
                              {customerPhone ? ` · ${customerPhone}` : ''}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 font-medium text-slate-700 dark:text-slate-300">
                            {paymentMethodLabel(
                              pay.method,
                              pay.sifaloPaymentType || pay.sifaloGateway || pay.network,
                            )}
                          </td>
                          <td className="px-4 py-3.5 font-bold tabular-nums text-[#0F172A] dark:text-white">
                            {formatUsd(pay.amount, pay.currency)}
                          </td>
                          <td className="px-4 py-3.5">
                            <span
                              className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${toneClasses(pst.tone)}`}
                            >
                              {pst.label}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400">
                            {formatDateTime(
                              pay.paymentDate || pay.paidAt || pay.verifiedAt || pay.createdAt,
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              {pay.method === 'SIFALO_PAY' &&
                                (pay.status === 'PENDING' || pay.status === 'PROCESSING') && (
                                  <button
                                    type="button"
                                    onClick={() => onVerifySifaloAdmin(pay.paymentCode)}
                                    className="rounded-lg border border-[#4F46E5]/30 bg-[#EEF2FF] px-2.5 py-1 text-[11px] font-semibold text-[#4338CA] hover:bg-[#4F46E5]/15 dark:border-[#818CF8]/35 dark:bg-[#4F46E5]/15 dark:text-[#818CF8] dark:hover:bg-[#4F46E5]/25"
                                  >
                                    Verify API
                                  </button>
                                )}
                              {(pay.status === 'REVIEW' || pay.status === 'PENDING') && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => onRequestPaymentDecision(pay.paymentCode, 'APPROVE')}
                                    className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onRequestPaymentDecision(pay.paymentCode, 'REJECT')}
                                    className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300 dark:hover:bg-red-900/60"
                                  >
                                    Reject
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AdminTransactionsSection({
  transactions,
  onNavigateHome,
}: {
  transactions: AdminTransactionItem[];
  onNavigateHome: () => void;
}) {
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');

  const filtered = transactions.filter((t) => {
    if (typeFilter && t.type !== typeFilter) return false;
    const q = search.trim().toLowerCase();
    if (
      q &&
      !t.orderCode.toLowerCase().includes(q) &&
      !(t.reference || '').toLowerCase().includes(q) &&
      !(t.customerEmail || '').toLowerCase().includes(q)
    ) {
      return false;
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Transactions' },
        ]}
        title="Transactions"
        subtitle="Immutable financial ledger across verified captures, refunds, and partner wallet charges."
      />

      <FilterToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search order, transaction ID, or customer..."
        selects={[
          {
            id: 'tx-type-sel',
            label: 'Entry Type',
            value: typeFilter,
            onChange: setTypeFilter,
            options: [
              { value: '', label: 'All types' },
              { value: 'PAYMENT_CAPTURED', label: 'PAYMENT_CAPTURED' },
              { value: 'REFUND', label: 'REFUND' },
              { value: 'SUPPLIER_CHARGE', label: 'SUPPLIER_CHARGE' },
            ],
          },
        ]}
      />

      {filtered.length === 0 ? (
        <EmptyStateCard
          icon={FileText}
          title="No ledger transactions yet"
          description="Immutable ledger entries are recorded automatically whenever payments capture or refunds settle."
        />
      ) : (
        <div className="ssoma-dash-card overflow-hidden">
          {/* Mobile Ledger Cards */}
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#273449] md:hidden">
            {filtered.map((t) => (
              <div key={t._id} className="space-y-2 p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                      t.type === 'PAYMENT_CAPTURED'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : t.type === 'REFUND'
                          ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300'
                          : 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {t.type}
                  </span>
                  <span className="text-sm font-bold tabular-nums text-[#0F172A] dark:text-white">
                    {formatUsd(t.amount, t.currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <code className="font-semibold text-[#0F172A] dark:text-slate-100">
                    {t.orderCode}
                  </code>
                  <span className="text-slate-500 dark:text-slate-400">
                    {formatDateTime(t.createdAt)}
                  </span>
                </div>
                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {t.customerName || t.customerEmail || 'SSoma'} &middot; {t.method || 'SUPPLIER'}
                  {t.reference ? ` (${t.reference.slice(0, 22)})` : ''}
                </p>
              </div>
            ))}
          </div>

          {/* Desktop Ledger Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9]/80 text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                <tr>
                  <th className="px-5 py-3">Type</th>
                  <th className="px-4 py-3">Order &amp; Customer</th>
                  <th className="px-4 py-3">Method / Transaction ID</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-5 py-3 text-right">Payment Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                {filtered.map((t) => (
                  <tr key={t._id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                    <td className="px-5 py-3.5">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                          t.type === 'PAYMENT_CAPTURED'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : t.type === 'REFUND'
                              ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {t.type}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <code className="font-semibold text-[#0F172A] dark:text-slate-100">
                        {t.orderCode}
                      </code>
                      {(t.customerName || t.customerEmail) && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {t.customerName || t.customerEmail}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-slate-600 dark:text-slate-400">
                      {t.method || 'SUPPLIER'} {t.reference ? `(${t.reference.slice(0, 26)})` : ''}
                    </td>
                    <td className="px-4 py-3.5 font-bold tabular-nums text-[#0F172A] dark:text-white">
                      {formatUsd(t.amount, t.currency)}
                    </td>
                    <td className="px-5 py-3.5 text-right text-slate-500 dark:text-slate-400">
                      {formatDateTime(t.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminNotificationsAuditSection({
  mode,
  alerts,
  auditLogs,
  onNavigateHome,
}: {
  mode: 'notifications' | 'audit_logs';
  alerts: AdminAlertItem[];
  auditLogs: AdminAuditLogItem[];
  onNavigateHome: () => void;
}) {
  if (mode === 'notifications') {
    return (
      <div className="space-y-5">
        <PageHeader
          breadcrumbs={[
            { label: 'Dashboard', onClick: onNavigateHome },
            { label: 'Notifications' },
          ]}
          title="Operational & Security Alerts"
          subtitle="Real-time alerts for pending payment reviews, failed fulfillments, and denied unauthorized attempts."
        />

        {alerts.length === 0 ? (
          <EmptyStateCard
            icon={Bell}
            title="No operational alerts right now"
            description="Security warnings, payment review notifications, and delivery incidents appear here automatically."
          />
        ) : (
          <div className="ssoma-dash-card divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
            {alerts.map((a) => (
              <div key={a._id} className="p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#4F46E5] dark:text-[#818CF8]">
                    [{a.type}] {a.title}
                  </span>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                    {formatDateTime(a.createdAt)}
                  </span>
                </div>
                {a.body && (
                  <p className="mt-1 whitespace-pre-line text-slate-600 dark:text-slate-400">
                    {a.body}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Audit Logs' },
        ]}
        title="Security Audit Logs"
        subtitle="Immutable administrative and webhook audit trail preserved on MongoDB."
      />

      {auditLogs.length === 0 ? (
        <EmptyStateCard
          icon={ShieldAlert}
          title="No audit events recorded"
          description="Administrative mutations, role assignments, and webhook security rejections are logged here."
        />
      ) : (
        <div className="ssoma-dash-card divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
          {auditLogs.map((l) => (
            <div key={l._id} className="p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-[#0F172A] dark:text-slate-100">{l.action}</span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  {formatDateTime(l.createdAt)}
                </span>
              </div>
              <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                Actor:{' '}
                <code className="font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                  {l.actor}
                </code>{' '}
                &middot; Entity: {l.entityType || '—'} {l.entityId || ''}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function AdminSettingsSection({
  myRole,
  settingsForm,
  onSettingsChange,
  onSaveSettings,
  enrollTgId,
  onEnrollTgIdChange,
  enrollTokenResult,
  onIssueAdminEnrollToken,
  onNavigateHome,
}: {
  myRole: string | null;
  settingsForm: {
    siteName: string;
    supportEmail: string;
    supportTelegram: string;
    maintenanceMode: boolean;
    maintenanceMessage: string;
    enabledEvc: boolean;
    enabledBinance: boolean;
    enabledSifalo: boolean;
    binanceMode: 'BINANCE_PAY' | 'USDT_WALLET';
    defaultMarkupPercent: number;
    evcDisplayNumber: string;
    usdtNetwork: 'TRC20' | 'BEP20' | 'ERC20';
    usdtWalletAddress: string;
  };
  onSettingsChange: (next: typeof settingsForm) => void;
  onSaveSettings: (e: React.FormEvent) => void;
  enrollTgId: string;
  onEnrollTgIdChange: (v: string) => void;
  enrollTokenResult: {
    token: string;
    expiresAt: string;
    expectedTgUserId?: string | null;
  } | null;
  onIssueAdminEnrollToken: () => void;
  onNavigateHome: () => void;
}) {
  const [tab, setTab] = useState<'store' | 'payments' | 'bot'>('store');

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Settings' },
        ]}
        title="Settings"
        subtitle="Configure storefront branding, checkout payment methods, maintenance gates, and Telegram Admin Bot access."
        badge={{
          label: myRole === 'SUPER_ADMIN' ? 'SUPER_ADMIN Access' : `${myRole || 'ADMIN'} Read-Only`,
          tone: myRole === 'SUPER_ADMIN' ? 'purple' : 'amber',
        }}
      />

      <UnderlineTabs
        tabs={[
          { id: 'store', label: 'Store & General' },
          { id: 'payments', label: 'Payment Configuration' },
          { id: 'bot', label: 'Telegram Admin Enrollment' },
        ]}
        activeId={tab}
        onChange={(id) => setTab(id as typeof tab)}
      />

      {tab === 'bot' ? (
        <div className="ssoma-dash-card space-y-5 p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              <KeyRound className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                Telegram Admin Bot Enrollment
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Issue a single-use SHA-256 hashed enrollment token (10-minute expiration) to bind your numeric Telegram ID to this {myRole} account.
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="ssoma-label">
                Bind Token to Specific Numeric Telegram ID (Recommended)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={enrollTgId}
                onChange={(e) => onEnrollTgIdChange(e.target.value)}
                placeholder="e.g. 123456789"
                className="ssoma-input font-mono text-xs"
              />
            </div>
            <button
              type="button"
              onClick={onIssueAdminEnrollToken}
              className="ssoma-btn-primary shrink-0 !py-2.5 !text-xs"
            >
              Generate Admin Enroll Token
            </button>
          </div>

          {enrollTokenResult && (
            <div className="rounded-xl border border-[#4F46E5]/20 bg-[#EEF2FF] p-4 text-xs dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/10">
              <p className="font-bold text-[#4338CA] dark:text-[#818CF8]">
                Send in a PRIVATE 1-on-1 chat with your SSoma Admin Bot (expires{' '}
                {formatDateTime(enrollTokenResult.expiresAt)}):
              </p>
              <code className="mt-2 block break-all rounded-lg border border-[#E2E8F0] bg-white p-2.5 font-semibold text-[#0F172A] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#F8FAFC]">
                /link {enrollTokenResult.token}
              </code>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={onSaveSettings} className="ssoma-dash-card space-y-5 p-6">
          {tab === 'store' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="ssoma-label">Platform Brand Name</label>
                  <input
                    value={settingsForm.siteName}
                    onChange={(e) => onSettingsChange({ ...settingsForm, siteName: e.target.value })}
                    className="ssoma-input"
                  />
                </div>
                <div>
                  <label className="ssoma-label">Support Email</label>
                  <input
                    type="email"
                    value={settingsForm.supportEmail}
                    onChange={(e) =>
                      onSettingsChange({ ...settingsForm, supportEmail: e.target.value })
                    }
                    className="ssoma-input"
                  />
                </div>
                <div>
                  <label className="ssoma-label">Support Telegram Handle</label>
                  <input
                    value={settingsForm.supportTelegram}
                    onChange={(e) =>
                      onSettingsChange({ ...settingsForm, supportTelegram: e.target.value })
                    }
                    className="ssoma-input"
                  />
                </div>
                <div>
                  <label className="ssoma-label">Default Supplier Markup (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="500"
                    value={settingsForm.defaultMarkupPercent}
                    onChange={(e) =>
                      onSettingsChange({
                        ...settingsForm,
                        defaultMarkupPercent: Number(e.target.value),
                      })
                    }
                    className="ssoma-input"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-800/70 dark:bg-amber-950/35">
                <label className="flex items-center gap-2.5 text-xs font-bold text-amber-900 dark:text-amber-200">
                  <input
                    type="checkbox"
                    checked={settingsForm.maintenanceMode}
                    onChange={(e) =>
                      onSettingsChange({ ...settingsForm, maintenanceMode: e.target.checked })
                    }
                    className="rounded border-amber-300 text-amber-600 focus:ring-amber-500"
                  />
                  Maintenance Mode (Pauses New Orders Across Web &amp; Bot)
                </label>
                <div className="mt-3">
                  <label className="ssoma-label">Maintenance Notice</label>
                  <input
                    value={settingsForm.maintenanceMessage}
                    onChange={(e) =>
                      onSettingsChange({ ...settingsForm, maintenanceMessage: e.target.value })
                    }
                    className="ssoma-input"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="ssoma-label">EVC Plus USSD Instruction Template</label>
                  <input
                    value={settingsForm.evcDisplayNumber}
                    onChange={(e) =>
                      onSettingsChange({ ...settingsForm, evcDisplayNumber: e.target.value })
                    }
                    className="ssoma-input"
                  />
                </div>
                <div>
                  <label className="ssoma-label">Binance Mode</label>
                  <select
                    value={settingsForm.binanceMode}
                    onChange={(e) =>
                      onSettingsChange({
                        ...settingsForm,
                        binanceMode: e.target.value as 'BINANCE_PAY' | 'USDT_WALLET',
                      })
                    }
                    className="ssoma-input"
                  >
                    <option value="USDT_WALLET">USDT_WALLET (Explicit On-Chain USDT)</option>
                    <option value="BINANCE_PAY">BINANCE_PAY (Official Merchant API)</option>
                  </select>
                </div>
                <div>
                  <label className="ssoma-label">On-Chain USDT Network</label>
                  <select
                    value={settingsForm.usdtNetwork}
                    onChange={(e) =>
                      onSettingsChange({
                        ...settingsForm,
                        usdtNetwork: e.target.value as 'TRC20' | 'BEP20' | 'ERC20',
                      })
                    }
                    className="ssoma-input"
                  >
                    <option value="TRC20">TRC20 (Tron)</option>
                    <option value="BEP20">BEP20 (BNB Smart Chain)</option>
                    <option value="ERC20">ERC20 (Ethereum)</option>
                  </select>
                </div>
                <div>
                  <label className="ssoma-label">SSoma Treasury USDT Wallet Address</label>
                  <input
                    value={settingsForm.usdtWalletAddress}
                    onChange={(e) =>
                      onSettingsChange({ ...settingsForm, usdtWalletAddress: e.target.value })
                    }
                    placeholder="Official recipient wallet for selected network"
                    className="ssoma-input font-mono text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-6 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-300">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={settingsForm.enabledSifalo}
                    onChange={(e) =>
                      onSettingsChange({ ...settingsForm, enabledSifalo: e.target.checked })
                    }
                  />
                  Enable Sifalo Pay Checkout (Cards, Waafi/EVC, eDahab, Premier)
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={settingsForm.enabledEvc}
                    onChange={(e) =>
                      onSettingsChange({ ...settingsForm, enabledEvc: e.target.checked })
                    }
                  />
                  Enable EVC Plus Checkout
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={settingsForm.enabledBinance}
                    onChange={(e) =>
                      onSettingsChange({ ...settingsForm, enabledBinance: e.target.checked })
                    }
                  />
                  Enable Binance Checkout
                </label>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-4 dark:border-[#273449]">
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              Changes are recorded in Security Audit Logs (SUPER_ADMIN required).
            </span>
            <button
              type="submit"
              disabled={myRole !== 'SUPER_ADMIN'}
              className="ssoma-btn-primary !py-2.5 !text-xs"
            >
              Save Operational Settings
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
