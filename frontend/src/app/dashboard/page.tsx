'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Bell,
  CheckCheck,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  KeyRound,
  Lock,
  MessageCircle,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { CustomerWalletPanel } from '@/components/wallet/CustomerWalletPanel';
import {
  DashboardSkeleton,
  EmptyStateCard,
  PageHeader,
  PulseStatCard,
  UnderlineTabs,
} from '@/components/dashboard/DashboardPrimitives';
import { FilterToolbar } from '@/components/dashboard/FilterToolbar';
import { useSsomaAuth } from '@/components/providers/AuthProvider';
import {
  apiFetch,
  type CustomerOrder,
  type CustomerPaymentItem,
  type CustomerWalletOverview,
  type Paged,
} from '@/lib/api';
import {
  deliveryTypeLabel,
  formatDateTime,
  formatUsd,
  orderStatusBadge,
  paymentMethodLabel,
  paymentStatusBadge,
  toneClasses,
} from '@/lib/format';

type CustomerTabId = 'overview' | 'orders' | 'wallet' | 'payments' | 'notifications';

interface MeProfile {
  clerkUserId: string;
  email: string | null;
  fullName: string | null;
  phone: string | null;
  role: 'USER' | 'CUSTOMER' | 'ADMIN' | 'SUPER_ADMIN';
  telegram?: {
    linked: boolean;
    account: {
      tgUserId: string;
      tgUsername: string | null;
      tgFirstName: string | null;
      linkedAt?: string;
    } | null;
  };
}

interface NotificationFeedItem {
  _id: string;
  title: string;
  body?: string;
  type?: string;
  orderCode?: string;
  isRead: boolean;
  createdAt?: string;
}

const VALID_TABS: CustomerTabId[] = ['overview', 'orders', 'wallet', 'payments', 'notifications'];

export default function CustomerDashboardPage() {
  const { isLoaded, isSignedIn, getToken } = useSsomaAuth();

  const [tab, setTab] = useState<CustomerTabId>('orders');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [me, setMe] = useState<MeProfile | null>(null);
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [payments, setPayments] = useState<CustomerPaymentItem[]>([]);
  const [walletOverview, setWalletOverview] = useState<CustomerWalletOverview | null>(null);
  const [notifications, setNotifications] = useState<NotificationFeedItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  // Filters
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('');
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('');
  const [refreshingLive, setRefreshingLive] = useState(false);

  useEffect(() => {
    try {
      const param = new URLSearchParams(window.location.search).get('tab');
      if (param && VALID_TABS.includes(param as CustomerTabId)) {
        setTab(param as CustomerTabId);
      }
    } catch {
      // Ignore query errors
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [meRes, ordersRes, paymentsRes, notifRes, walletRes] = await Promise.all([
        apiFetch<MeProfile>('/customer/me', { token, cache: 'no-store' }),
        apiFetch<Paged<CustomerOrder>>('/customer/orders?limit=50', {
          token,
          cache: 'no-store',
        }),
        apiFetch<Paged<CustomerPaymentItem>>('/customer/payments?limit=50', {
          token,
          cache: 'no-store',
        }),
        apiFetch<Paged<NotificationFeedItem> & { unreadCount: number }>(
          '/customer/notifications?limit=30',
          { token, cache: 'no-store' },
        ),
        apiFetch<CustomerWalletOverview>('/customer/wallet', { token, cache: 'no-store' }).catch(
          () => null,
        ),
      ]);
      setMe(meRes);
      setOrders(ordersRes.items ?? []);
      setPayments(paymentsRes.items ?? []);
      setNotifications(notifRes.items ?? []);
      setUnreadCount(notifRes.unreadCount ?? 0);
      if (walletRes) setWalletOverview(walletRes);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to load your dashboard records.',
      );
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  const refreshDashboardSilent = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    setRefreshingLive(true);
    try {
      const [ordersRes, paymentsRes, notifRes, walletRes] = await Promise.all([
        apiFetch<Paged<CustomerOrder>>('/customer/orders?limit=50', {
          token,
          cache: 'no-store',
        }),
        apiFetch<Paged<CustomerPaymentItem>>('/customer/payments?limit=50', {
          token,
          cache: 'no-store',
        }),
        apiFetch<Paged<NotificationFeedItem> & { unreadCount: number }>(
          '/customer/notifications?limit=30',
          { token, cache: 'no-store' },
        ),
        apiFetch<CustomerWalletOverview>('/customer/wallet', { token, cache: 'no-store' }).catch(
          () => null,
        ),
      ]);
      setOrders(ordersRes.items ?? []);
      setPayments(paymentsRes.items ?? []);
      setNotifications(notifRes.items ?? []);
      setUnreadCount(notifRes.unreadCount ?? 0);
      if (walletRes) setWalletOverview(walletRes);
    } catch {
      // Keep current rendered data on transient poll failures
    } finally {
      setRefreshingLive(false);
    }
  }, [getToken]);

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      setLoading(false);
      return;
    }
    void loadDashboard();
  }, [isLoaded, isSignedIn, loadDashboard]);

  const hasActiveOrders = useMemo(
    () =>
      orders.some((o) =>
        [
          'PAYMENT_PENDING',
          'PAYMENT_REVIEW',
          'PENDING',
          'PAID',
          'PROCESSING',
          'MANUAL_REVIEW',
          'MANUAL_FULFILLING',
          'REFUND_PENDING',
        ].includes(o.status),
      ),
    [orders],
  );

  // Real-time status polling while customer has active/in-flight orders or returns to tab
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    const onVisibleOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void refreshDashboardSilent();
      }
    };
    window.addEventListener('focus', onVisibleOrFocus);
    document.addEventListener('visibilitychange', onVisibleOrFocus);

    let timer: ReturnType<typeof setInterval> | null = null;
    if (hasActiveOrders) {
      timer = setInterval(() => {
        if (document.visibilityState === 'visible') {
          void refreshDashboardSilent();
        }
      }, 4500);
    }
    return () => {
      window.removeEventListener('focus', onVisibleOrFocus);
      document.removeEventListener('visibilitychange', onVisibleOrFocus);
      if (timer) clearInterval(timer);
    };
  }, [isLoaded, isSignedIn, hasActiveOrders, refreshDashboardSilent]);

  async function handleMarkAllRead() {
    const token = await getToken();
    if (!token) return;
    try {
      await apiFetch('/customer/notifications/read-all', { method: 'POST', token });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch {
      // Non-critical action
    }
  }

  async function handleMarkSingleRead(id: string) {
    const token = await getToken();
    if (!token) return;
    try {
      await apiFetch(`/customer/notifications/${id}/read`, { method: 'PATCH', token });
      setNotifications((prev) =>
        prev.map((n) => (n._id === id ? { ...n, isRead: true } : n)),
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // Non-critical
    }
  }

  const deliveredCount = useMemo(
    () => orders.filter((o) => o.status === 'DELIVERED' || o.status === 'COMPLETED').length,
    [orders],
  );
  const pendingOrderCount = useMemo(
    () =>
      orders.filter((o) =>
        [
          'PAYMENT_PENDING',
          'PAYMENT_REVIEW',
          'PENDING',
          'PROCESSING',
          'MANUAL_REVIEW',
          'MANUAL_FULFILLING',
        ].includes(o.status),
      ).length,
    [orders],
  );

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders.filter((o) => {
      if (orderStatusFilter) {
        if (orderStatusFilter === 'COMPLETED') {
          if (o.status !== 'DELIVERED' && o.status !== 'COMPLETED') return false;
        } else if (o.status !== orderStatusFilter) {
          return false;
        }
      }
      if (
        q &&
        !o.orderCode.toLowerCase().includes(q) &&
        !o.productName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [orders, orderSearch, orderStatusFilter]);

  const filteredPayments = useMemo(() => {
    const q = paymentSearch.trim().toLowerCase();
    return payments.filter((p) => {
      if (paymentStatusFilter && p.status !== paymentStatusFilter) return false;
      if (
        q &&
        !p.paymentCode.toLowerCase().includes(q) &&
        !p.orderCode.toLowerCase().includes(q) &&
        !(p.transactionId || '').toLowerCase().includes(q) &&
        !(p.reference || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [payments, paymentSearch, paymentStatusFilter]);

  if (!isLoaded) {
    return (
      <div className="mx-auto w-full max-w-[1280px] px-4 py-6 sm:px-6 lg:py-8">
        <DashboardSkeleton />
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="mx-auto flex min-h-[65vh] w-full max-w-md items-center justify-center px-4 py-12">
        <div className="w-full rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center shadow-sm dark:border-[#273449] dark:bg-[#111827]">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
            <Lock className="h-6 w-6" />
          </span>
          <h1 className="mt-4 text-lg font-bold text-[#0F172A] dark:text-white">
            Sign in to view your orders
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Access your purchased digital products, order statuses, and payment receipts.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link
              href="/sign-in?redirect_url=/dashboard"
              className="ssoma-btn-primary !py-2.5 !text-xs"
            >
              Sign In
            </Link>
            <Link href="/products" className="ssoma-btn-outline !py-2.5 !text-xs">
              Browse Products
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-6 px-3 py-5 sm:px-5 md:py-7 lg:px-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] sm:text-2xl">
            My Orders
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8] sm:text-sm">
            Track your orders, access delivered items, and review payment history.
          </p>
        </div>
        <Link href="/products" className="ssoma-btn-primary w-fit !py-2 !text-xs">
          <Sparkles className="h-3.5 w-3.5" />
          Browse Products
        </Link>
      </div>

      <UnderlineTabs
        tabs={[
          { id: 'orders', label: 'Orders', count: orders.length },
          { id: 'wallet', label: 'Wallet' },
          { id: 'payments', label: 'Payments', count: payments.length },
          { id: 'notifications', label: 'Notifications', count: unreadCount || undefined },
          { id: 'overview', label: 'Summary' },
        ]}
        activeId={tab}
        onChange={(id) => {
          if (VALID_TABS.includes(id as CustomerTabId)) {
            setTab(id as CustomerTabId);
          }
        }}
      />

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading && !me ? (
        <DashboardSkeleton />
      ) : (
        <>
          {/* OVERVIEW */}
          {tab === 'overview' && (
            <div className="space-y-6">
              <PageHeader
                title={`Welcome back${me?.fullName ? `, ${me.fullName.split(' ')[0]}` : ''}`}
                subtitle="Manage your purchased digital subscriptions, inspect payment statuses, and retrieve encrypted delivery vaults."
                badge={{
                  label: me?.telegram?.linked ? 'Telegram Linked' : 'Account Verified',
                  tone: me?.telegram?.linked ? 'purple' : 'green',
                }}
                actions={
                  <div className="flex flex-wrap gap-2">
                    <Link
                      href="/dashboard/settings"
                      className="ssoma-btn-outline !py-2 !text-xs"
                    >
                      Profile &amp; Telegram
                    </Link>
                    <Link href="/products" className="ssoma-btn-primary !py-2 !text-xs">
                      <Sparkles className="h-3.5 w-3.5" />
                      Browse Products
                    </Link>
                  </div>
                }
              />

              {/* 4 Pulse Cards */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <PulseStatCard
                  label="Total Orders"
                  value={orders.length}
                  sublabel={`${pendingOrderCount} active / awaiting verification`}
                  accent="sky"
                  icon={ShoppingBag}
                  onClick={() => setTab('orders')}
                />
                <PulseStatCard
                  label="Delivered Orders"
                  value={deliveredCount}
                  sublabel="Ready to view anytime"
                  accent="emerald"
                  tinted
                  icon={KeyRound}
                  onClick={() => {
                    setOrderStatusFilter('COMPLETED');
                    setTab('orders');
                  }}
                />
                <PulseStatCard
                  label="Wallet Balance"
                  value={formatUsd(walletOverview?.wallet.availableBalanceMinor ?? 0, 'USD')}
                  sublabel={
                    walletOverview?.wallet.pendingDepositsCount
                      ? `${walletOverview.wallet.pendingDepositsCount} pending deposit(s)`
                      : 'Click to top up or view ledger'
                  }
                  accent="purple"
                  tinted
                  icon={Wallet}
                  onClick={() => setTab('wallet')}
                />
                <PulseStatCard
                  label="Telegram Sync"
                  value={
                    me?.telegram?.linked
                      ? me.telegram.account?.tgUsername
                        ? `@${me.telegram.account.tgUsername}`
                        : `ID ${me.telegram.account?.tgUserId}`
                      : 'Not linked'
                  }
                  sublabel={
                    me?.telegram?.linked
                      ? 'Private delivery bot active'
                      : 'Click to bind Telegram in Settings'
                  }
                  accent="amber"
                  icon={MessageCircle}
                  onClick={() => {
                    window.location.href = '/dashboard/settings?tab=telegram';
                  }}
                />
              </div>

              {/* Telegram Quick Callout if Unlinked */}
              {!me?.telegram?.linked && (
                <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[#4F46E5]/20 bg-[#EEF2FF]/70 p-5 dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/10 sm:flex-row sm:items-center">
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#4F46E5] text-white">
                      <MessageCircle className="h-5 w-5" />
                    </span>
                    <div>
                      <p className="text-sm font-bold text-[#0F172A] dark:text-white">
                        Connect SSoma Customer Bot for instant private delivery
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                        Link your numeric Telegram account with a single-use token to receive real-time order updates and check status via Telegram.
                      </p>
                    </div>
                  </div>
                  <Link
                    href="/dashboard/settings?tab=telegram"
                    className="ssoma-btn-primary shrink-0 !py-2 !text-xs"
                  >
                    Link Telegram
                  </Link>
                </div>
              )}

              {/* Split Panels: Recent Orders + Latest Payment Records */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className="ssoma-dash-card overflow-hidden">
                  <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5 dark:border-[#273449]">
                    <div>
                      <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">Recent Orders</h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Open any delivered order to reveal your encrypted vault.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('orders')}
                      className="text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
                    >
                      View all
                    </button>
                  </div>

                  {orders.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      You haven&apos;t placed an order yet.{' '}
                      <Link
                        href="/products"
                        className="font-semibold text-[#4F46E5] underline dark:text-[#818CF8]"
                      >
                        Browse catalog
                      </Link>
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                      {orders.slice(0, 5).map((o) => {
                        const badge = orderStatusBadge(o.status);
                        return (
                          <Link
                            key={o.orderCode}
                            href={`/dashboard/orders/${o.orderCode}`}
                            className="flex items-center justify-between gap-3 px-5 py-3.5 text-xs transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-[#0F172A] dark:text-slate-100">
                                {o.productName}
                              </p>
                              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="font-mono font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                                  {o.orderCode}
                                </span>{' '}
                                &middot; Qty {o.quantity} &middot; {formatDateTime(o.createdAt)}
                              </p>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-1">
                              <span className="font-bold text-[#0F172A] dark:text-white">
                                {formatUsd(o.amount, o.currency)}
                              </span>
                              <span
                                className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(badge.tone)}`}
                              >
                                {badge.label}
                              </span>
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="ssoma-dash-card overflow-hidden">
                  <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5 dark:border-[#273449]">
                    <div>
                      <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                        Recent Payments
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Verified settlement statuses across Sifalo Pay, EVC, &amp; Binance.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('payments')}
                      className="text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
                    >
                      View all
                    </button>
                  </div>

                  {payments.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      No payment transactions recorded yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                      {payments.slice(0, 5).map((p) => {
                        const badge = paymentStatusBadge(p.status);
                        return (
                          <Link
                            key={p.paymentCode}
                            href={`/dashboard/orders/${p.orderCode}`}
                            className="flex items-center justify-between gap-3 px-5 py-3.5 text-xs transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-mono text-[11px] font-bold text-[#0F172A] dark:text-slate-100">
                                {p.transactionId || p.paymentCode}
                              </p>
                              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                {paymentMethodLabel(
                                  p.method,
                                  p.sifaloGateway ?? p.binanceMode,
                                )}{' '}
                                &middot; {formatDateTime(p.paymentDate ?? p.createdAt)}
                              </p>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-1">
                              <span className="font-bold text-[#0F172A] dark:text-white">
                                {formatUsd(p.amount, p.currency)}
                              </span>
                              <span
                                className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(badge.tone)}`}
                              >
                                {badge.label}
                              </span>
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ORDERS & VAULTS */}
          {tab === 'orders' && (
            <div className="space-y-5">
              <PageHeader
                breadcrumbs={[
                  { label: 'Overview', onClick: () => setTab('overview') },
                  { label: 'Orders & Vaults' },
                ]}
                title="Orders & Digital Vaults"
                subtitle="Open any completed order to decrypt and copy your credentials, gift voucher, or activation link."
                badge={
                  hasActiveOrders
                    ? { label: `${orders.length} total · Live updates active`, tone: 'amber' }
                    : { label: `${orders.length} total`, tone: 'purple' }
                }
                actions={
                  <button
                    type="button"
                    disabled={refreshingLive}
                    onClick={() => void refreshDashboardSilent()}
                    className="ssoma-btn-outline !py-2 !text-xs"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${refreshingLive ? 'animate-spin' : ''}`} />
                    Refresh Status
                  </button>
                }
              />

              <FilterToolbar
                searchValue={orderSearch}
                onSearchChange={setOrderSearch}
                searchPlaceholder="Search by order code or product title..."
                selects={[
                  {
                    id: 'customerOrderStatus',
                    label: 'Status',
                    value: orderStatusFilter,
                    onChange: setOrderStatusFilter,
                    options: [
                      { label: 'All statuses', value: '' },
                      { label: 'Completed', value: 'COMPLETED' },
                      { label: 'Paid / Awaiting Fulfillment', value: 'PAID' },
                      { label: 'Manual Review', value: 'MANUAL_REVIEW' },
                      { label: 'Manual Fulfilling', value: 'MANUAL_FULFILLING' },
                      { label: 'Processing', value: 'PROCESSING' },
                      { label: 'Under Verification', value: 'PAYMENT_REVIEW' },
                      { label: 'Awaiting Payment', value: 'PAYMENT_PENDING' },
                      { label: 'Failed / Review', value: 'FAILED' },
                      { label: 'Refund Pending', value: 'REFUND_PENDING' },
                      { label: 'Refunded', value: 'REFUNDED' },
                      { label: 'Cancelled', value: 'CANCELLED' },
                    ],
                  },
                ]}
                resultSummary={`${filteredOrders.length} order(s)`}
              />

              {filteredOrders.length === 0 ? (
                <EmptyStateCard
                  icon={ShoppingBag}
                  title="No matching orders"
                  description="Your digital product purchases appear here with real-time fulfillment tracking."
                  action={
                    <Link href="/products" className="ssoma-btn-primary !py-2 !text-xs">
                      Shop Digital Products
                    </Link>
                  }
                />
              ) : (
                <>
                  {/* Mobile Touch-Friendly Order Cards */}
                  <div className="space-y-3 md:hidden">
                    {filteredOrders.map((o) => {
                      const badge = orderStatusBadge(o.status);
                      const deliveryMeta = deliveryTypeLabel(o.deliveryType);
                      return (
                        <div
                          key={`m-${o.orderCode}`}
                          className="ssoma-dash-card space-y-3 p-4 shadow-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="font-mono text-xs font-bold text-[#4F46E5] dark:text-[#818CF8]">
                                {o.orderCode}
                              </span>
                              <p className="mt-0.5 text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                                {o.productName}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                                Qty {o.quantity} &middot; {deliveryMeta.label}
                              </p>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-1">
                              <span
                                className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${toneClasses(badge.tone)}`}
                              >
                                {badge.label}
                              </span>
                              {o.paymentVerified &&
                                o.status !== 'DELIVERED' &&
                                o.status !== 'COMPLETED' &&
                                o.status !== 'REFUNDED' && (
                                <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                                  Payment confirmed
                                </span>
                              )}
                            </div>
                          </div>
                          {o.customerStatusMessage && (
                            <p className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600 dark:bg-[#0B1120] dark:text-slate-300">
                              {o.customerStatusMessage}
                            </p>
                          )}
                          <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-3 dark:border-[#273449]">
                            <div>
                              <span className="block text-[10px] text-slate-400">
                                {formatDateTime(o.createdAt)}
                              </span>
                              <span className="text-sm font-extrabold tabular-nums text-[#0F172A] dark:text-white">
                                {formatUsd(o.amount, o.currency)}
                              </span>
                            </div>
                            <Link
                              href={`/dashboard/orders/${o.orderCode}`}
                              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                                o.hasDelivery || o.status === 'DELIVERED' || o.status === 'COMPLETED'
                                  ? 'bg-[#4F46E5] text-white hover:bg-[#4338CA]'
                                  : 'border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#F8FAFC]'
                              }`}
                            >
                              {o.hasDelivery || o.status === 'DELIVERED' || o.status === 'COMPLETED' ? (
                                <>
                                  <KeyRound className="h-3.5 w-3.5" />
                                  Open Vault
                                </>
                              ) : (
                                'View Details'
                              )}
                            </Link>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop Data Table */}
                  <div className="ssoma-dash-card hidden overflow-hidden md:block">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9]/70 text-[10px] font-bold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                          <tr>
                            <th className="px-5 py-3">Order</th>
                            <th className="px-4 py-3">Product &amp; Format</th>
                            <th className="px-4 py-3">Amount</th>
                            <th className="px-4 py-3">Status</th>
                            <th className="px-4 py-3">Placed</th>
                            <th className="px-5 py-3 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                          {filteredOrders.map((o) => {
                            const badge = orderStatusBadge(o.status);
                            const deliveryMeta = deliveryTypeLabel(o.deliveryType);
                            return (
                              <tr
                                key={o.orderCode}
                                className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50"
                              >
                                <td className="px-5 py-3.5 font-mono font-bold text-[#4F46E5] dark:text-[#818CF8]">
                                  {o.orderCode}
                                </td>
                                <td className="px-4 py-3.5">
                                  <p className="font-semibold text-[#0F172A] dark:text-slate-100">
                                    {o.productName}
                                  </p>
                                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                    Qty {o.quantity} &middot; {deliveryMeta.label}
                                  </p>
                                </td>
                                <td className="px-4 py-3.5 font-bold tabular-nums text-[#0F172A] dark:text-white">
                                  {formatUsd(o.amount, o.currency)}
                                </td>
                                <td className="px-4 py-3.5">
                                  <span
                                    className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(badge.tone)}`}
                                  >
                                    {badge.label}
                                  </span>
                                  {o.paymentVerified &&
                                    o.status !== 'DELIVERED' &&
                                    o.status !== 'COMPLETED' &&
                                    o.status !== 'REFUNDED' && (
                                    <span className="mt-1 block text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                                      Payment confirmed
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400">
                                  {formatDateTime(o.createdAt)}
                                </td>
                                <td className="px-5 py-3.5 text-right">
                                  <Link
                                    href={`/dashboard/orders/${o.orderCode}`}
                                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                                      o.hasDelivery || o.status === 'DELIVERED' || o.status === 'COMPLETED'
                                        ? 'bg-[#4F46E5] text-white hover:bg-[#4338CA]'
                                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                                    }`}
                                  >
                                    {o.hasDelivery || o.status === 'DELIVERED' || o.status === 'COMPLETED' ? (
                                      <>
                                        <KeyRound className="h-3.5 w-3.5" />
                                        Open Vault
                                      </>
                                    ) : (
                                      'View Details'
                                    )}
                                  </Link>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* WALLET */}
          {tab === 'wallet' && (
            <CustomerWalletPanel onWalletUpdated={() => void loadDashboard()} />
          )}

          {/* PAYMENTS */}
          {tab === 'payments' && (
            <div className="space-y-5">
              <PageHeader
                breadcrumbs={[
                  { label: 'Overview', onClick: () => setTab('overview') },
                  { label: 'Payment Records' },
                ]}
                title="Payment Records"
                subtitle="Full payment history showing Transaction IDs, customer identity, payment channel, amount, settlement status, and timestamp."
                badge={{ label: `${payments.length} transactions`, tone: 'slate' }}
              />

              <FilterToolbar
                searchValue={paymentSearch}
                onSearchChange={setPaymentSearch}
                searchPlaceholder="Search transaction ID, payment code, or order..."
                selects={[
                  {
                    id: 'customerPaymentStatus',
                    label: 'Status',
                    value: paymentStatusFilter,
                    onChange: setPaymentStatusFilter,
                    options: [
                      { label: 'All statuses', value: '' },
                      { label: 'Paid', value: 'COMPLETED' },
                      { label: 'Under Review', value: 'REVIEW' },
                      { label: 'Processing', value: 'PROCESSING' },
                      { label: 'Pending', value: 'PENDING' },
                      { label: 'Failed', value: 'FAILED' },
                      { label: 'Cancelled', value: 'CANCELLED' },
                      { label: 'Expired', value: 'EXPIRED' },
                    ],
                  },
                ]}
                resultSummary={`${filteredPayments.length} transaction(s)`}
              />

              {filteredPayments.length === 0 ? (
                <EmptyStateCard
                  icon={CreditCard}
                  title="No payment transactions found"
                  description="Completed and pending payment records across Sifalo Pay, EVC Plus, and Binance appear here."
                />
              ) : (
                <>
                  {/* Mobile Payment Cards */}
                  <div className="space-y-3 md:hidden">
                    {filteredPayments.map((p) => {
                      const badge = paymentStatusBadge(p.status);
                      return (
                        <div key={`mp-${p.paymentCode}`} className="ssoma-dash-card space-y-2.5 p-4">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate font-mono text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                                {p.transactionId || p.paymentCode}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                                {paymentMethodLabel(p.method, p.sifaloGateway ?? p.binanceMode)}{' '}
                                &middot; {p.orderCode}
                              </p>
                            </div>
                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(badge.tone)}`}
                            >
                              {badge.label}
                            </span>
                          </div>
                          <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-2.5 dark:border-[#273449]">
                            <div>
                              <span className="block text-[10px] text-slate-400">
                                {formatDateTime(p.paymentDate ?? p.paidAt ?? p.createdAt)}
                              </span>
                              <span className="text-sm font-extrabold tabular-nums text-[#0F172A] dark:text-white">
                                {formatUsd(p.amount, p.currency)}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              {p.providerCheckoutUrl &&
                                ['PENDING', 'PROCESSING'].includes(p.status) && (
                                  <a
                                    href={p.providerCheckoutUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded-xl bg-[#4F46E5] px-3 py-1.5 text-xs font-semibold text-white"
                                  >
                                    Pay <ExternalLink className="h-3 w-3" />
                                  </a>
                                )}
                              <Link
                                href={`/dashboard/orders/${p.orderCode}`}
                                className="rounded-xl border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#0F172A] dark:border-[#273449] dark:text-[#F8FAFC]"
                              >
                                Details
                              </Link>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop Payments Table */}
                  <div className="ssoma-dash-card hidden overflow-hidden md:block">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9]/70 text-[10px] font-bold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                          <tr>
                            <th className="px-5 py-3">Transaction ID</th>
                            <th className="px-4 py-3">Customer</th>
                            <th className="px-4 py-3">Payment Method</th>
                            <th className="px-4 py-3">Amount</th>
                            <th className="px-4 py-3">Status</th>
                            <th className="px-4 py-3">Payment Date</th>
                            <th className="px-5 py-3 text-right">Order</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                          {filteredPayments.map((p) => {
                            const badge = paymentStatusBadge(p.status);
                            return (
                              <tr
                                key={p.paymentCode}
                                className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50"
                              >
                                <td className="px-5 py-3.5">
                                  <p className="font-mono font-bold text-[#0F172A] dark:text-slate-100">
                                    {p.transactionId || p.paymentCode}
                                  </p>
                                  <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
                                    {p.paymentCode} &middot; {p.orderCode}
                                  </p>
                                </td>
                                <td className="px-4 py-3.5">
                                  <p className="font-medium text-[#0F172A] dark:text-slate-100">
                                    {p.customer?.fullName || me?.fullName || 'SSoma Customer'}
                                  </p>
                                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                    {p.customer?.email || me?.email || 'Verified Clerk user'}
                                  </p>
                                </td>
                                <td className="px-4 py-3.5 font-medium text-slate-700 dark:text-slate-300">
                                  {paymentMethodLabel(
                                    p.method,
                                    p.sifaloGateway ?? p.binanceMode,
                                  )}
                                </td>
                                <td className="px-4 py-3.5 font-bold tabular-nums text-[#0F172A] dark:text-white">
                                  {formatUsd(p.amount, p.currency)}
                                </td>
                                <td className="px-4 py-3.5">
                                  <span
                                    className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(badge.tone)}`}
                                  >
                                    {badge.label}
                                  </span>
                                </td>
                                <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400">
                                  {formatDateTime(p.paymentDate ?? p.paidAt ?? p.createdAt)}
                                </td>
                                <td className="px-5 py-3.5 text-right">
                                  <div className="inline-flex items-center gap-2">
                                    {p.providerCheckoutUrl &&
                                      ['PENDING', 'PROCESSING'].includes(p.status) && (
                                        <a
                                          href={p.providerCheckoutUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 rounded-lg bg-[#4F46E5] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#4338CA]"
                                        >
                                          Pay <ExternalLink className="h-3 w-3" />
                                        </a>
                                      )}
                                    <Link
                                      href={`/dashboard/orders/${p.orderCode}`}
                                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                                    >
                                      Manage
                                    </Link>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* NOTIFICATIONS */}
          {tab === 'notifications' && (
            <div className="space-y-5">
              <PageHeader
                breadcrumbs={[
                  { label: 'Overview', onClick: () => setTab('overview') },
                  { label: 'Notifications' },
                ]}
                title="Notifications"
                subtitle="Order status alerts, payment verifications, and account security notices."
                actions={
                  unreadCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => void handleMarkAllRead()}
                      className="ssoma-btn-outline !py-2 !text-xs"
                    >
                      <CheckCheck className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                      Mark all read ({unreadCount})
                    </button>
                  ) : null
                }
              />

              {notifications.length === 0 ? (
                <EmptyStateCard
                  icon={Bell}
                  title="You're all caught up"
                  description="Real-time notices for digital deliveries, Sifalo Pay settlements, and Telegram sync appear here."
                />
              ) : (
                <div className="ssoma-dash-card divide-y divide-[#E2E8F0]/70 overflow-hidden dark:divide-[#273449]">
                  {notifications.map((n) => (
                    <div
                      key={n._id}
                      className={`flex flex-col justify-between gap-3 px-5 py-4 text-xs sm:flex-row sm:items-center ${
                        !n.isRead ? 'bg-[#EEF2FF]/60 dark:bg-[#4F46E5]/10' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          {!n.isRead && (
                            <span className="h-2 w-2 shrink-0 rounded-full bg-[#4F46E5] dark:bg-[#818CF8]" />
                          )}
                          <span className="font-bold text-[#0F172A] dark:text-slate-100">
                            {n.title}
                          </span>
                          {n.orderCode && (
                            <Link
                              href={`/dashboard/orders/${n.orderCode}`}
                              className="font-mono text-[11px] font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
                            >
                              {n.orderCode}
                            </Link>
                          )}
                        </div>
                        {n.body && (
                          <p className="mt-1 text-slate-600 dark:text-slate-400">{n.body}</p>
                        )}
                        <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                          {formatDateTime(n.createdAt)}
                        </p>
                      </div>

                      {!n.isRead ? (
                        <button
                          type="button"
                          onClick={() => void handleMarkSingleRead(n._id)}
                          className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          <CheckCircle2 className="mr-1 inline h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          Mark read
                        </button>
                      ) : (
                        <span className="shrink-0 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                          Read
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
