'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeftRight,
  BarChart3,
  Bell,
  Bot,
  Boxes,
  CheckCircle2,
  CreditCard,
  Crown,
  FolderKanban,
  LayoutDashboard,
  Lock,
  Package,
  Palette,
  RefreshCw,
  Send,
  Server,
  Settings,
  Shield,
  ShieldAlert,
  ShoppingCart,
  Terminal,
  User as UserIcon,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  DashboardShell,
  type DashboardNavSection,
  type DashboardNotification,
} from '@/components/dashboard/DashboardShell';
import { ActionModal, DashboardSkeleton } from '@/components/dashboard/DashboardPrimitives';
import {
  AdminCatalogProductsSection,
  AdminCategoriesSection,
  AdminApiProductsSection,
  AdminInventorySection,
  type CategoryFormPayload,
} from '@/components/admin/AdminCatalogInventorySections';
import {
  AdminStockSyncSection,
  AdminSupplierApiLogsSection,
  AdminSuppliersSection,
  AdminSupplierWalletsSection,
  type SupplierFormPayload,
} from '@/components/admin/AdminSuppliersAndOpsSections';
import { AdminAnalyticsSection } from '@/components/admin/AdminAnalyticsSection';
import {
  AdminAccountsSection,
  type AccountSectionKey,
} from '@/components/admin/AdminAccountsSection';
import {
  AdminHomeOverviewSection,
  AdminNotificationsAuditSection,
  AdminOrdersSection,
  AdminPaymentsSection,
  AdminSettingsSection,
  AdminTransactionsSection,
} from '@/components/admin/AdminOperationsSections';
import { AdminWalletSection } from '@/components/admin/AdminWalletSection';
import {
  AdminManualFulfillModal,
  AdminOrderHistoryInspectorModal,
  AdminOrderRefundModal,
  type ManualFulfillSubmitPayload,
} from '@/components/admin/AdminManualFulfillmentModals';
import {
  AdminProductEditorModal,
  type ProductFormState,
} from '@/components/admin/AdminProductEditorModal';
import { BotDesignStudioSection } from '@/components/admin/bot/BotDesignStudioSection';
import { BotBroadcastSection } from '@/components/admin/bot/BotBroadcastSection';
import { BotSettingsAccessSection } from '@/components/admin/bot/BotSettingsAccessSection';
import type {
  AvailableCatalogPreviewData,
  BotConfigPayload,
  BotStudioStateResponse,
  BroadcastAudienceType,
  BroadcastJobItem,
} from '@/components/admin/bot/botTypes';
import type {
  AccountRole,
  AdminAccountCounts,
  AdminAccountsPagedResponse,
  AdminAlertItem,
  AdminAnalyticsData,
  AdminAuditLogItem,
  AdminCategoryItem,
  AdminOrderDetailResponse,
  AdminOrderFilterView,
  AdminOrderFulfillmentHistoryResponse,
  AdminOrderItem,
  AdminOverviewData,
  AdminPaymentItem,
  AdminProductItem,
  AdminSectionId,
  AdminStockSyncData,
  AdminSupplierApiLogItem,
  AdminSupplierItem,
  AdminSuppliersResponse,
  AdminSupplierWalletsData,
  AdminTransactionItem,
  AdminUserItem,
  SupplierStatusData,
} from '@/components/admin/types';
import { useSsomaAuth } from '@/components/providers/AuthProvider';
import { apiFetch, type Paged } from '@/lib/api';
import { resolveMediaUrl } from '@/lib/sanitizeHtml';

function unwrapItems<T>(res: T[] | Paged<T> | null | undefined): T[] {
  if (!res) return [];
  return Array.isArray(res) ? res : (res.items ?? []);
}

const DEFAULT_PRODUCT_FORM: ProductFormState = {
  name: '',
  slug: '',
  shortDescription: '',
  description: '',
  descriptionFormat: 'HTML',
  instructions: '',
  benefitsText: '',
  image: '',
  imageUrl: '',
  images: [],
  localImage: '',
  imageSource: 'NONE',
  categorySlug: '',
  providerName: 'SSoma Direct',
  priceUsd: '19.99',
  compareAtPriceUsd: '',
  supplierCostUsd: '10.00',
  stockCount: '0',
  availability: 'IN_STOCK',
  durationDays: '',
  warrantyEnabled: false,
  warrantyDays: '',
  minQuantity: '1',
  maxQuantity: '5',
  bulkDiscountEnabled: false,
  bulkPricingTiers: [],
  deliveryType: 'COUPON',
  deliveryInstructions: '',
  source: 'MANUAL',
  supplierProductId: '',
  supplierProductSlug: '',
  manualStockLines: '',
  isFeatured: false,
  isPopular: false,
  isPublished: true,
  visibleOnWebsite: true,
  visibleOnTelegram: true,
};

type PendingModalState =
  | { kind: 'delete_product'; product: AdminProductItem }
  | { kind: 'delete_category'; category: AdminCategoryItem }
  | {
      kind: 'order_action';
      orderCode: string;
      action: 'RETRY_FULFILLMENT' | 'REOPEN_PAYMENT' | 'CANCEL' | 'REFUND';
    }
  | {
      kind: 'payment_decision';
      paymentCode: string;
      decision: 'APPROVE' | 'REJECT';
    }
  | {
      kind: 'discard_bot_design_nav';
      targetSection: AdminSectionId;
    }
  | null;

interface AdminMeResponse {
  clerkUserId: string;
  email?: string | null;
  fullName?: string | null;
  role: AccountRole;
}

interface AdminSettingsResponse {
  siteName?: string;
  supportEmail?: string;
  supportTelegram?: string;
  maintenanceMode?: boolean;
  maintenanceMessage?: string;
  enabledPaymentMethods?: Array<'EVC_PLUS' | 'BINANCE' | 'SIFALO_PAY'>;
  binanceMode?: 'BINANCE_PAY' | 'USDT_WALLET';
  defaultMarkupPercent?: number;
  evcDisplayNumber?: string;
  usdtNetwork?: 'TRC20' | 'BEP20' | 'ERC20';
  usdtWalletAddress?: string;
}

const VALID_SECTIONS: AdminSectionId[] = [
  'home',
  'customers',
  'users',
  'admins',
  'super_admins',
  'products',
  'categories',
  'api_products',
  'suppliers',
  'stock_sync',
  'supplier_wallets',
  'api_logs',
  'inventory',
  'orders',
  'analytics',
  'bot_settings',
  'bot_design',
  'broadcast',
  'payment_methods',
  'wallets',
  'transactions',
  'notifications',
  'audit_logs',
  'settings',
];

export default function AdminDashboardPage() {
  const { isLoaded, isSignedIn, email, fullName, getToken } = useSsomaAuth();

  const [section, setSection] = useState<AdminSectionId>('home');
  const [myRole, setMyRole] = useState<AccountRole | null>(null);
  const [myClerkUserId, setMyClerkUserId] = useState<string | null>(null);
  const [roleChecked, setRoleChecked] = useState(false);

  const [loading, setLoading] = useState(true);
  const [statusNotice, setStatusNotice] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  // Core datasets
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [analytics, setAnalytics] = useState<AdminAnalyticsData | null>(null);
  const [analyticsRange, setAnalyticsRange] = useState<'today' | '7d' | '30d' | 'custom'>('7d');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  const [products, setProducts] = useState<AdminProductItem[]>([]);
  const [categories, setCategories] = useState<AdminCategoryItem[]>([]);
  const [orders, setOrders] = useState<AdminOrderItem[]>([]);
  const [orderDetailCode, setOrderDetailCode] = useState<string | null>(null);
  const [orderDetail, setOrderDetail] = useState<AdminOrderDetailResponse | null>(null);
  const [orderHistoryData, setOrderHistoryData] =
    useState<AdminOrderFulfillmentHistoryResponse | null>(null);
  const [loadingOrderDetail, setLoadingOrderDetail] = useState(false);
  const [manualFulfillTarget, setManualFulfillTarget] = useState<AdminOrderItem | null>(null);
  const [manualFulfillBusy, setManualFulfillBusy] = useState(false);
  const [refundOrderTarget, setRefundOrderTarget] = useState<AdminOrderItem | null>(null);
  const [refundOrderBusy, setRefundOrderBusy] = useState(false);
  const [retryingNotification, setRetryingNotification] = useState(false);
  const [payments, setPayments] = useState<AdminPaymentItem[]>([]);
  const [customers, setCustomers] = useState<AdminUserItem[]>([]);
  const [accountCounts, setAccountCounts] = useState<AdminAccountCounts | null>(null);
  const [accountPage, setAccountPage] = useState(1);
  const [accountTotal, setAccountTotal] = useState(0);
  const [accountHasMore, setAccountHasMore] = useState(false);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const ACCOUNT_PAGE_LIMIT = 20;
  const [supplierStatus, setSupplierStatus] = useState<SupplierStatusData | null>(null);
  const [suppliersData, setSuppliersData] = useState<AdminSuppliersResponse | null>(null);
  const [supplierWalletsData, setSupplierWalletsData] = useState<AdminSupplierWalletsData | null>(null);
  const [stockSyncData, setStockSyncData] = useState<AdminStockSyncData | null>(null);
  const [apiLogs, setApiLogs] = useState<AdminSupplierApiLogItem[]>([]);
  const [apiLogSupplierFilter, setApiLogSupplierFilter] = useState('');
  const [apiLogStatusFilter, setApiLogStatusFilter] = useState('');
  const [apiLogSearch, setApiLogSearch] = useState('');
  const [loadingApiLogs, setLoadingApiLogs] = useState(false);
  const [testingSupplierId, setTestingSupplierId] = useState<string | null>(null);
  const [syncingSupplierId, setSyncingSupplierId] = useState<string | null>(null);
  const [transactions, setTransactions] = useState<AdminTransactionItem[]>([]);
  const [alerts, setAlerts] = useState<AdminAlertItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogItem[]>([]);

  // Bot Studio & Broadcast state
  const [botStudio, setBotStudio] = useState<BotStudioStateResponse | null>(null);
  const [broadcastJobs, setBroadcastJobs] = useState<BroadcastJobItem[]>([]);
  const [loadingBroadcasts, setLoadingBroadcasts] = useState(false);
  const [botBusyAction, setBotBusyAction] = useState<string | null>(null);
  const [botDesignDirty, setBotDesignDirty] = useState(false);
  const [catalogPreview, setCatalogPreview] = useState<AvailableCatalogPreviewData | null>(null);

  // Order & payment query filters
  const [orderViewFilter, setOrderViewFilter] = useState<AdminOrderFilterView>('ALL');
  const [orderStatusFilter, setOrderStatusFilter] = useState('');
  const [orderSearch, setOrderSearch] = useState('');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('');
  const [paymentSearch, setPaymentSearch] = useState('');

  // Product editor state
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [productForm, setProductForm] = useState<ProductFormState>(DEFAULT_PRODUCT_FORM);
  const [savingProduct, setSavingProduct] = useState(false);

  // Supplier sync flags
  const [syncPublishNew, setSyncPublishNew] = useState(false);
  const [syncOverwritePrices, setSyncOverwritePrices] = useState(false);
  const [syncingSupplier, setSyncingSupplier] = useState(false);
  const [savingSyncSettings, setSavingSyncSettings] = useState(false);

  // Operational settings form
  const [settingsForm, setSettingsForm] = useState({
    siteName: 'SSoma',
    supportEmail: 'support@ssoma.store',
    supportTelegram: '@SSomaSupport',
    maintenanceMode: false,
    maintenanceMessage: 'SSoma is undergoing scheduled maintenance. Please check back shortly.',
    enabledEvc: true,
    enabledBinance: true,
    enabledSifalo: true,
    binanceMode: 'USDT_WALLET' as 'BINANCE_PAY' | 'USDT_WALLET',
    defaultMarkupPercent: 20,
    evcDisplayNumber: '*712*61XXXXXXX*AMOUNT#',
    usdtNetwork: 'TRC20' as 'TRC20' | 'BEP20' | 'ERC20',
    usdtWalletAddress: '',
  });

  // Telegram admin enrollment state
  const [enrollTgId, setEnrollTgId] = useState('');
  const [enrollTokenResult, setEnrollTokenResult] = useState<{
    token: string;
    expiresAt: string;
    expectedTgUserId?: string | null;
  } | null>(null);

  // Confirmation / review ActionModal state
  const [pendingModal, setPendingModal] = useState<PendingModalState>(null);
  const [modalNote, setModalNote] = useState('');
  const [modalBusy, setModalBusy] = useState(false);

  // Read optional ?section= from browser URL safely after hydration
  useEffect(() => {
    try {
      const param = new URLSearchParams(window.location.search).get('section');
      if (param && VALID_SECTIONS.includes(param as AdminSectionId)) {
        setSection(param as AdminSectionId);
      }
    } catch {
      // Ignore query parsing failure
    }
  }, []);

  const flashNotice = useCallback((tone: 'success' | 'error', text: string) => {
    setStatusNotice({ tone, text });
  }, []);

  const openOrderDetail = useCallback(
    async (orderCode: string) => {
      setOrderDetailCode(orderCode);
      setLoadingOrderDetail(true);
      try {
        const token = await getToken();
        if (!token) return;
        const [detailRes, histRes] = await Promise.allSettled([
          apiFetch<AdminOrderDetailResponse>(
            `/admin/orders/${encodeURIComponent(orderCode)}`,
            { token, cache: 'no-store' },
          ),
          apiFetch<AdminOrderFulfillmentHistoryResponse>(
            `/admin/orders/${encodeURIComponent(orderCode)}/fulfillment-history`,
            { token, cache: 'no-store' },
          ),
        ]);
        if (detailRes.status === 'fulfilled') {
          setOrderDetail(detailRes.value);
        } else {
          throw detailRes.reason;
        }
        if (histRes.status === 'fulfilled') {
          setOrderHistoryData(histRes.value);
        }
      } catch (err) {
        flashNotice(
          'error',
          err instanceof Error ? err.message : 'Unable to load order logs & verification details.',
        );
        setOrderDetailCode(null);
      } finally {
        setLoadingOrderDetail(false);
      }
    },
    [getToken, flashNotice],
  );

  const fetchAnalytics = useCallback(
    async (
      range: 'today' | '7d' | '30d' | 'custom',
      customFrom?: string,
      customTo?: string,
    ) => {
      const token = await getToken();
      if (!token) return;
      setLoadingAnalytics(true);
      try {
        const params = new URLSearchParams({ range });
        if (range === 'custom' && customFrom) params.set('from', customFrom);
        if (range === 'custom' && customTo) params.set('to', customTo);
        const data = await apiFetch<AdminAnalyticsData>(`/admin/analytics?${params.toString()}`, {
          token,
          cache: 'no-store',
        });
        setAnalytics(data);
        setFromDate(data.from);
        setToDate(data.to);
      } catch (err) {
        flashNotice('error', err instanceof Error ? err.message : 'Unable to load analytics.');
      } finally {
        setLoadingAnalytics(false);
      }
    },
    [getToken, flashNotice],
  );

  const loadOrders = useCallback(
    async (status?: string, search?: string, view?: AdminOrderFilterView) => {
      const token = await getToken();
      if (!token) return;
      const qs = new URLSearchParams({ limit: '50' });
      if (view && view !== 'ALL') qs.set('view', view);
      if (status) qs.set('status', status);
      if (search?.trim()) qs.set('search', search.trim());
      const res = await apiFetch<Paged<AdminOrderItem> | AdminOrderItem[]>(
        `/admin/orders?${qs.toString()}`,
        { token, cache: 'no-store' },
      );
      setOrders(unwrapItems(res));
    },
    [getToken],
  );

  async function handleManualFulfillSubmit(payload: ManualFulfillSubmitPayload) {
    const token = await getToken();
    if (!token) return;
    setManualFulfillBusy(true);
    try {
      await apiFetch(`/admin/orders/${encodeURIComponent(payload.orderCode)}/manual-fulfill`, {
        method: 'POST',
        token,
        body: {
          deliveryMethod: payload.deliveryMethod,
          payload: payload.payload,
          deliveryInstructions: payload.deliveryInstructions,
          adminInternalNotes: payload.adminInternalNotes,
          confirm: true,
        },
      });
      setManualFulfillTarget(null);
      await Promise.all([
        loadOrders(orderStatusFilter, orderSearch, orderViewFilter),
        apiFetch<AdminOverviewData>('/admin/overview', { token, cache: 'no-store' })
          .then(setOverview)
          .catch(() => undefined),
        ...(orderDetailCode === payload.orderCode ? [openOrderDetail(payload.orderCode)] : []),
      ]);
      flashNotice(
        'success',
        `Order ${payload.orderCode} manually fulfilled and delivered to the customer.`,
      );
    } finally {
      setManualFulfillBusy(false);
    }
  }

  async function handleRefundOrderSubmit(payload: {
    orderCode: string;
    reason: string;
    destination: 'WALLET' | 'ORIGINAL_METHOD';
    amountMinor?: number;
  }) {
    const token = await getToken();
    if (!token) return;
    setRefundOrderBusy(true);
    try {
      await apiFetch(`/admin/orders/${encodeURIComponent(payload.orderCode)}/refund`, {
        method: 'POST',
        token,
        body: {
          reason: payload.reason,
          destination: payload.destination,
          amountMinor: payload.amountMinor,
        },
      });
      setRefundOrderTarget(null);
      await Promise.all([
        loadOrders(orderStatusFilter, orderSearch, orderViewFilter),
        apiFetch<AdminOverviewData>('/admin/overview', { token, cache: 'no-store' })
          .then(setOverview)
          .catch(() => undefined),
        ...(orderDetailCode === payload.orderCode ? [openOrderDetail(payload.orderCode)] : []),
      ]);
      flashNotice('success', `Order ${payload.orderCode} refunded cleanly.`);
    } finally {
      setRefundOrderBusy(false);
    }
  }

  async function handleRetrySupplierDirect(orderCode: string) {
    const token = await getToken();
    if (!token) return;
    try {
      const res = await apiFetch<AdminOrderDetailResponse>(
        `/admin/orders/${encodeURIComponent(orderCode)}/retry-supplier`,
        {
          method: 'POST',
          token,
          body: {},
        },
      );
      await Promise.all([
        loadOrders(orderStatusFilter, orderSearch, orderViewFilter),
        ...(orderDetailCode === orderCode ? [openOrderDetail(orderCode)] : []),
      ]);
      if (res.order.status === 'COMPLETED' || res.order.status === 'DELIVERED') {
        flashNotice('success', `Supplier retry succeeded for ${orderCode}.`);
      } else {
        flashNotice(
          res.order.status === 'PROCESSING' ? 'success' : 'error',
          `Order ${orderCode} supplier status: ${res.order.status}.${
            res.order.failureReason ? ` ${res.order.failureReason}` : ''
          }`,
        );
      }
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Supplier retry failed.');
    }
  }

  async function handleEscalateManualReview(orderCode: string) {
    const token = await getToken();
    if (!token) return;
    try {
      await apiFetch(`/admin/orders/${encodeURIComponent(orderCode)}/manual-review`, {
        method: 'POST',
        token,
        body: { notifyCustomer: true },
      });
      await Promise.all([
        loadOrders(orderStatusFilter, orderSearch, orderViewFilter),
        ...(orderDetailCode === orderCode ? [openOrderDetail(orderCode)] : []),
      ]);
      flashNotice('success', `Order ${orderCode} placed into Manual Review and customer notified.`);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to escalate order.');
    }
  }

  async function handleRetryOrderNotification(orderCode: string) {
    const token = await getToken();
    if (!token) return;
    setRetryingNotification(true);
    try {
      const res = await apiFetch<{ emailNotificationStatus: string; lastError?: string | null }>(
        `/admin/orders/${encodeURIComponent(orderCode)}/retry-notification`,
        { method: 'POST', token },
      );
      await openOrderDetail(orderCode);
      if (res.emailNotificationStatus === 'SENT') {
        flashNotice('success', `Email notification delivered for ${orderCode}.`);
      } else {
        flashNotice(
          'error',
          res.lastError || `Email status is ${res.emailNotificationStatus}.`,
        );
      }
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Failed to retry email notice.');
    } finally {
      setRetryingNotification(false);
    }
  }

  const loadPayments = useCallback(
    async (status?: string, method?: string, search?: string) => {
      const token = await getToken();
      if (!token) return;
      const qs = new URLSearchParams({ limit: '50' });
      if (status) qs.set('status', status);
      if (method) qs.set('method', method);
      if (search?.trim()) qs.set('search', search.trim());
      const res = await apiFetch<Paged<AdminPaymentItem> | AdminPaymentItem[]>(
        `/admin/payments?${qs.toString()}`,
        { token, cache: 'no-store' },
      );
      setPayments(unwrapItems(res));
    },
    [getToken],
  );

  const loadCatalogAndInventory = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    const [prodRes, catRes] = await Promise.all([
      apiFetch<Paged<AdminProductItem> | AdminProductItem[]>('/admin/products?limit=100', {
        token,
        cache: 'no-store',
      }),
      apiFetch<AdminCategoryItem[] | Paged<AdminCategoryItem>>('/admin/categories', {
        token,
        cache: 'no-store',
      }),
    ]);
    setProducts(unwrapItems(prodRes));
    setCategories(unwrapItems(catRes));
  }, [getToken]);

  const loadSettingsData = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    const s = await apiFetch<AdminSettingsResponse>('/admin/settings', {
      token,
      cache: 'no-store',
    });
    const enabled = new Set(s.enabledPaymentMethods ?? ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY']);
    setSettingsForm({
      siteName: s.siteName ?? 'SSoma',
      supportEmail: s.supportEmail ?? 'support@ssoma.store',
      supportTelegram: s.supportTelegram ?? '@SSomaSupport',
      maintenanceMode: Boolean(s.maintenanceMode),
      maintenanceMessage:
        s.maintenanceMessage ??
        'SSoma is undergoing scheduled maintenance. Please check back shortly.',
      enabledEvc: enabled.has('EVC_PLUS'),
      enabledBinance: enabled.has('BINANCE'),
      enabledSifalo: enabled.has('SIFALO_PAY'),
      binanceMode: s.binanceMode ?? 'USDT_WALLET',
      defaultMarkupPercent: s.defaultMarkupPercent ?? 20,
      evcDisplayNumber: s.evcDisplayNumber ?? '*712*61XXXXXXX*AMOUNT#',
      usdtNetwork: s.usdtNetwork ?? 'TRC20',
      usdtWalletAddress: s.usdtWalletAddress ?? '',
    });
  }, [getToken]);

  const refreshAllAdminData = useCallback(async () => {
    const token = await getToken();
    if (!token) return;

    const results = await Promise.allSettled([
      apiFetch<AdminOverviewData>('/admin/overview', { token, cache: 'no-store' }),
      apiFetch<AdminAnalyticsData>('/admin/analytics?range=7d', { token, cache: 'no-store' }),
      apiFetch<Paged<AdminProductItem> | AdminProductItem[]>('/admin/products?limit=100', {
        token,
        cache: 'no-store',
      }),
      apiFetch<AdminCategoryItem[] | Paged<AdminCategoryItem>>('/admin/categories', {
        token,
        cache: 'no-store',
      }),
      apiFetch<Paged<AdminOrderItem> | AdminOrderItem[]>('/admin/orders?limit=50', {
        token,
        cache: 'no-store',
      }),
      apiFetch<Paged<AdminPaymentItem> | AdminPaymentItem[]>('/admin/payments?limit=50', {
        token,
        cache: 'no-store',
      }),
      (() => {
        const initParam =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('section')
            : null;
        const initCategory =
          initParam === 'customers'
            ? 'CUSTOMER'
            : initParam === 'users'
              ? 'USER'
              : initParam === 'admins'
                ? 'ADMIN'
                : initParam === 'super_admins'
                  ? 'SUPER_ADMIN'
                  : undefined;
        const acctQs = new URLSearchParams({ limit: String(ACCOUNT_PAGE_LIMIT), page: '1' });
        if (initCategory) acctQs.set('category', initCategory);
        return apiFetch<AdminAccountsPagedResponse | AdminUserItem[]>(
          `/admin/accounts?${acctQs.toString()}`,
          { token, cache: 'no-store' },
        );
      })(),
      apiFetch<SupplierStatusData>('/admin/suppliers/gg-soma/status', {
        token,
        cache: 'no-store',
      }),
      apiFetch<Paged<AdminTransactionItem> | AdminTransactionItem[]>(
        '/admin/transactions?limit=50',
        { token, cache: 'no-store' },
      ),
      apiFetch<Paged<AdminAlertItem> | AdminAlertItem[]>('/admin/notifications?limit=40', {
        token,
        cache: 'no-store',
      }),
      apiFetch<Paged<AdminAuditLogItem> | AdminAuditLogItem[]>('/admin/audit-logs?limit=50', {
        token,
        cache: 'no-store',
      }),
    ]);

    if (results[0].status === 'fulfilled') setOverview(results[0].value);
    if (results[1].status === 'fulfilled') {
      setAnalytics(results[1].value);
      setFromDate(results[1].value.from);
      setToDate(results[1].value.to);
    }
    if (results[2].status === 'fulfilled') setProducts(unwrapItems(results[2].value));
    if (results[3].status === 'fulfilled') setCategories(unwrapItems(results[3].value));
    if (results[4].status === 'fulfilled') setOrders(unwrapItems(results[4].value));
    if (results[5].status === 'fulfilled') setPayments(unwrapItems(results[5].value));
    if (results[6].status === 'fulfilled') {
      const acctRes = results[6].value;
      const items = unwrapItems(acctRes);
      setCustomers(items);
      if (!Array.isArray(acctRes)) {
        if (acctRes.counts) setAccountCounts(acctRes.counts);
        setAccountPage(acctRes.page ?? 1);
        setAccountTotal(acctRes.total ?? items.length);
        setAccountHasMore(Boolean(acctRes.hasMore));
      }
    }
    if (results[7].status === 'fulfilled') setSupplierStatus(results[7].value);
    if (results[8].status === 'fulfilled') setTransactions(unwrapItems(results[8].value));
    if (results[9].status === 'fulfilled') setAlerts(unwrapItems(results[9].value));
    if (results[10].status === 'fulfilled') setAuditLogs(unwrapItems(results[10].value));

    await loadSettingsData().catch(() => undefined);
    const [studioRes, broadcastsRes, suppliersRes, walletsRes, stockSyncRes, apiLogsRes] =
      await Promise.allSettled([
        apiFetch<BotStudioStateResponse>('/admin/bot/studio', { token, cache: 'no-store' }),
        apiFetch<Paged<BroadcastJobItem>>('/admin/bot/broadcasts?limit=20', {
          token,
          cache: 'no-store',
        }),
        apiFetch<AdminSuppliersResponse>('/admin/suppliers', { token, cache: 'no-store' }),
        apiFetch<AdminSupplierWalletsData>('/admin/suppliers/wallets', {
          token,
          cache: 'no-store',
        }),
        apiFetch<AdminStockSyncData>('/admin/stock-sync', { token, cache: 'no-store' }),
        apiFetch<Paged<AdminSupplierApiLogItem>>('/admin/suppliers/api-logs?limit=50', {
          token,
          cache: 'no-store',
        }),
      ]);
    if (studioRes.status === 'fulfilled') setBotStudio(studioRes.value);
    if (broadcastsRes.status === 'fulfilled') setBroadcastJobs(unwrapItems(broadcastsRes.value));
    if (suppliersRes.status === 'fulfilled') setSuppliersData(suppliersRes.value);
    if (walletsRes.status === 'fulfilled') setSupplierWalletsData(walletsRes.value);
    if (stockSyncRes.status === 'fulfilled') setStockSyncData(stockSyncRes.value);
    if (apiLogsRes.status === 'fulfilled') setApiLogs(unwrapItems(apiLogsRes.value));
  }, [getToken, loadSettingsData]);

  const loadSuppliersAndSyncOps = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    const [supRes, walRes, stockRes, statusRes] = await Promise.allSettled([
      apiFetch<AdminSuppliersResponse>('/admin/suppliers', { token, cache: 'no-store' }),
      apiFetch<AdminSupplierWalletsData>('/admin/suppliers/wallets', { token, cache: 'no-store' }),
      apiFetch<AdminStockSyncData>('/admin/stock-sync', { token, cache: 'no-store' }),
      apiFetch<SupplierStatusData>('/admin/suppliers/gg-soma/status', { token, cache: 'no-store' }),
    ]);
    if (supRes.status === 'fulfilled') setSuppliersData(supRes.value);
    if (walRes.status === 'fulfilled') setSupplierWalletsData(walRes.value);
    if (stockRes.status === 'fulfilled') setStockSyncData(stockRes.value);
    if (statusRes.status === 'fulfilled') setSupplierStatus(statusRes.value);
  }, [getToken]);

  const loadSupplierApiLogs = useCallback(
    async (supplierCode?: string, success?: string, search?: string) => {
      const token = await getToken();
      if (!token) return;
      setLoadingApiLogs(true);
      try {
        const qs = new URLSearchParams({ limit: '50' });
        if (supplierCode) qs.set('supplierCode', supplierCode);
        if (success) qs.set('success', success);
        if (search?.trim()) qs.set('search', search.trim());
        const res = await apiFetch<Paged<AdminSupplierApiLogItem>>(
          `/admin/suppliers/api-logs?${qs.toString()}`,
          { token, cache: 'no-store' },
        );
        setApiLogs(unwrapItems(res));
      } finally {
        setLoadingApiLogs(false);
      }
    },
    [getToken],
  );

  const loadBotStudio = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    const data = await apiFetch<BotStudioStateResponse>('/admin/bot/studio', {
      token,
      cache: 'no-store',
    });
    setBotStudio(data);
  }, [getToken]);

  const loadBroadcastJobs = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    setLoadingBroadcasts(true);
    try {
      const res = await apiFetch<Paged<BroadcastJobItem>>('/admin/bot/broadcasts?limit=20', {
        token,
        cache: 'no-store',
      });
      setBroadcastJobs(unwrapItems(res));
    } finally {
      setLoadingBroadcasts(false);
    }
  }, [getToken]);

  async function handleApplyBotDesign(draft: BotConfigPayload) {
    const token = await getToken();
    if (!token) return;
    setBotBusyAction('apply_design');
    try {
      const updated = await apiFetch<BotStudioStateResponse>('/admin/bot/config', {
        method: 'PATCH',
        token,
        body: {
          expectedVersion: draft.configVersion,
          syncToTelegram: true,
          menuLayout: draft.menuLayout,
          productBrowsing: draft.productBrowsing,
          welcomeMessage: draft.welcomeMessage,
          botCommands: draft.botCommands,
        },
      });
      setBotStudio(updated);
      setBotDesignDirty(false);
      const syncNotes =
        updated.telegramSync?.warnings && updated.telegramSync.warnings.length > 0
          ? ` (${updated.telegramSync.warnings[0]})`
          : updated.telegramSync?.commandsSynced
            ? ' & synced commands to Telegram.'
            : '.';
      flashNotice('success', `Bot Design updated to v${updated.config.configVersion}${syncNotes}`);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to save Bot Design.');
      throw err;
    } finally {
      setBotBusyAction(null);
    }
  }

  async function handleSaveBotSettings(patch: Record<string, unknown>) {
    const token = await getToken();
    if (!token) return;
    setBotBusyAction('save_bot_settings');
    try {
      const updated = await apiFetch<BotStudioStateResponse>('/admin/bot/config', {
        method: 'PATCH',
        token,
        body: { ...patch, syncToTelegram: true },
      });
      setBotStudio(updated);
      flashNotice('success', 'Bot settings updated.');
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to update bot settings.');
    } finally {
      setBotBusyAction(null);
    }
  }

  async function handleTestBotConnection() {
    const token = await getToken();
    if (!token) return;
    setBotBusyAction('test_connection');
    try {
      const res = await apiFetch<{ botUsername: string }>('/admin/bot/connection/test', {
        method: 'POST',
        token,
      });
      await loadBotStudio();
      flashNotice('success', `Verified Telegram connection for ${res.botUsername || 'Store Bot'}.`);
    } catch (err) {
      await loadBotStudio().catch(() => undefined);
      flashNotice('error', err instanceof Error ? err.message : 'Telegram connection check failed.');
    } finally {
      setBotBusyAction(null);
    }
  }

  async function handleVerifyBotAdmin() {
    const token = await getToken();
    if (!token) return;
    setBotBusyAction('verify_admin');
    try {
      const res = await apiFetch<{ status: string; summaryError?: string | null }>(
        '/admin/bot/access/verify-admin',
        { method: 'POST', token },
      );
      await loadBotStudio();
      if (res.status === 'VERIFIED') {
        flashNotice('success', 'Bot admin privileges verified on configured destinations.');
      } else {
        flashNotice(
          'error',
          res.summaryError || 'Bot admin verification reported incomplete destinations or permissions.',
        );
      }
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Bot admin verification failed.');
    } finally {
      setBotBusyAction(null);
    }
  }

  async function handleTestBotGroup() {
    const token = await getToken();
    if (!token) return;
    setBotBusyAction('test_group');
    try {
      const res = await apiFetch<{
        ok: boolean;
        detail: { title?: string | null; error?: string | null; missingPermissions?: string[] };
      }>('/admin/bot/group/test', { method: 'POST', token });
      await loadBotStudio();
      if (res.ok) {
        flashNotice(
          'success',
          `Mandatory Group verified (${res.detail.title || 'Group'}). Bot is an active administrator.`,
        );
      } else {
        flashNotice(
          'error',
          res.detail.error ||
            (res.detail.missingPermissions?.length
              ? `Missing permissions: ${res.detail.missingPermissions.join(', ')}`
              : 'Group connection verification failed.'),
        );
      }
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Mandatory group test failed.');
    } finally {
      setBotBusyAction(null);
    }
  }

  async function handleTestUpdatesChannel() {
    const token = await getToken();
    if (!token) return;
    setBotBusyAction('test_channel');
    try {
      const res = await apiFetch<{
        ok: boolean;
        detail: { title?: string | null; error?: string | null; missingPermissions?: string[] };
      }>('/admin/bot/channel/test', { method: 'POST', token });
      await loadBotStudio();
      if (res.ok) {
        flashNotice(
          'success',
          `Updates Channel verified (${res.detail.title || 'Channel'}). Bot has posting permissions.`,
        );
      } else {
        flashNotice(
          'error',
          res.detail.error ||
            (res.detail.missingPermissions?.length
              ? `Missing channel permissions: ${res.detail.missingPermissions.join(', ')}`
              : 'Updates Channel verification failed.'),
        );
      }
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Updates channel test failed.');
    } finally {
      setBotBusyAction(null);
    }
  }

  async function handlePreviewChannelCatalog() {
    const token = await getToken();
    if (!token) return;
    setBotBusyAction('preview_catalog');
    try {
      const data = await apiFetch<AvailableCatalogPreviewData>(
        '/admin/bot/channel/catalog-preview',
        { token, cache: 'no-store' },
      );
      setCatalogPreview(data);
      flashNotice(
        'success',
        `Loaded live preview for ${data.totalProducts} available product(s) in ${data.messages.length} Telegram message(s).`,
      );
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to build catalog preview.');
    } finally {
      setBotBusyAction(null);
    }
  }

  async function handlePublishChannelCatalog() {
    const token = await getToken();
    if (!token) return;
    setBotBusyAction('publish_catalog');
    try {
      const res = await apiFetch<{
        queued?: boolean;
        totalProducts?: number;
        messageCount?: number;
      }>('/admin/bot/channel/catalog/publish', {
        method: 'POST',
        token,
        body: {},
      });
      await loadBotStudio();
      flashNotice(
        'success',
        res.queued
          ? `Publishing ${res.totalProducts ?? 0} products (${res.messageCount ?? 1} messages) in background...`
          : `Published ${res.totalProducts ?? 0} available products (${res.messageCount ?? 1} message(s)) to your Updates Channel.`,
      );
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to publish channel catalog.');
    } finally {
      setBotBusyAction(null);
    }
  }

  async function handlePublishChannelAnnouncement(payload: {
    format: 'HTML' | 'Markdown';
    message: string;
    mediaType: 'NONE' | 'PHOTO';
    mediaUrl?: string;
    buttons?: Array<{ text: string; url: string }>;
  }) {
    const token = await getToken();
    if (!token) return;
    setBotBusyAction('publish_announcement');
    try {
      await apiFetch('/admin/bot/channel/announce', {
        method: 'POST',
        token,
        body: payload,
      });
      await loadBotStudio();
      flashNotice('success', 'Custom announcement published to your Updates Channel.');
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to publish announcement.');
      throw err;
    } finally {
      setBotBusyAction(null);
    }
  }

  async function handleTestPurchaseNotification(payload?: {
    template?: string;
    targetChatId?: string;
  }) {
    const token = await getToken();
    if (!token) return;
    setBotBusyAction('test_purchase_notif');
    try {
      const res = await apiFetch<{ targetChatId: string }>('/admin/bot/purchase-notifications/test', {
        method: 'POST',
        token,
        body: payload ?? {},
      });
      await loadBotStudio();
      flashNotice('success', `Test purchase notification sent to ${res.targetChatId}.`);
    } catch (err) {
      flashNotice(
        'error',
        err instanceof Error ? err.message : 'Unable to send test purchase notification.',
      );
    } finally {
      setBotBusyAction(null);
    }
  }

  async function handleStartUpdateCycle(promptMessage?: string) {
    const token = await getToken();
    if (!token) return;
    setBotBusyAction('start_cycle');
    try {
      await apiFetch('/admin/bot/update-cycle/start', {
        method: 'POST',
        token,
        body: promptMessage ? { promptMessage } : {},
      });
      await loadBotStudio();
      flashNotice(
        'success',
        'Update Cycle activated. Existing customers will be asked to tap /start on next interaction.',
      );
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to start Update Cycle.');
    } finally {
      setBotBusyAction(null);
    }
  }

  async function handleStopUpdateCycle(outcome: 'CANCELLED' | 'COMPLETED') {
    const token = await getToken();
    if (!token) return;
    setBotBusyAction('stop_cycle');
    try {
      await apiFetch('/admin/bot/update-cycle/stop', {
        method: 'POST',
        token,
        body: { outcome },
      });
      await loadBotStudio();
      flashNotice('success', `Update Cycle marked ${outcome.toLowerCase()}.`);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to stop Update Cycle.');
    } finally {
      setBotBusyAction(null);
    }
  }

  async function handleSendBroadcastTest(payload: {
    format: 'HTML' | 'Markdown';
    message: string;
    mediaType: 'NONE' | 'PHOTO';
    mediaUrl?: string;
    buttons?: Array<{ text: string; actionType: 'URL' | 'CALLBACK'; value: string }>;
    testTgUserId?: string;
  }) {
    const token = await getToken();
    if (!token) return;
    try {
      const res = await apiFetch<{ recipientTgUserId: string }>('/admin/bot/broadcasts/test', {
        method: 'POST',
        token,
        body: payload,
      });
      flashNotice('success', `Test broadcast sent to Telegram ID ${res.recipientTgUserId}.`);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Test broadcast failed.');
      throw err;
    }
  }

  async function handleStartBroadcast(payload: {
    format: 'HTML' | 'Markdown';
    message: string;
    mediaType: 'NONE' | 'PHOTO';
    mediaUrl?: string;
    buttons?: Array<{ text: string; actionType: 'URL' | 'CALLBACK'; value: string }>;
    audience: BroadcastAudienceType;
  }) {
    const token = await getToken();
    if (!token) return;
    try {
      const job = await apiFetch<BroadcastJobItem>('/admin/bot/broadcasts', {
        method: 'POST',
        token,
        body: payload,
      });
      await loadBroadcastJobs();
      flashNotice(
        'success',
        `Broadcast ${job.jobCode} queued for ${job.totalRecipients} recipient(s).`,
      );
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Broadcast launch failed.');
      throw err;
    }
  }

  async function handleCancelBroadcast(jobCode: string) {
    const token = await getToken();
    if (!token) return;
    try {
      await apiFetch(`/admin/bot/broadcasts/${encodeURIComponent(jobCode)}/cancel`, {
        method: 'POST',
        token,
      });
      await loadBroadcastJobs();
      flashNotice('success', `Cancellation requested for broadcast ${jobCode}.`);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to cancel broadcast.');
    }
  }

  // Initial role & console bootstrap
  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      setRoleChecked(true);
      setLoading(false);
      return;
    }

    let cancelled = false;
    async function bootstrap() {
      setLoading(true);
      try {
        const token = await getToken();
        if (!token) {
          if (!cancelled) {
            setRoleChecked(true);
            setLoading(false);
          }
          return;
        }
        const me = await apiFetch<AdminMeResponse>('/customer/me', {
          token,
          cache: 'no-store',
        });
        if (cancelled) return;
        setMyRole(me.role);
        setMyClerkUserId(me.clerkUserId);
        setRoleChecked(true);

        if (me.role === 'ADMIN' || me.role === 'SUPER_ADMIN') {
          await refreshAllAdminData();
        }
      } catch (err) {
        if (!cancelled) {
          setRoleChecked(true);
          flashNotice(
            'error',
            err instanceof Error ? err.message : 'Unable to verify staff session.',
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [isLoaded, isSignedIn, getToken, refreshAllAdminData, flashNotice]);

  // Poll GG Soma background detail-enrichment progress only while a sync is RUNNING
  useEffect(() => {
    if (supplierStatus?.runningSync?.status !== 'RUNNING') return;
    if (myRole !== 'ADMIN' && myRole !== 'SUPER_ADMIN') return;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const token = await getToken();
        if (!token || cancelled) return;
        const latest = await apiFetch<SupplierStatusData>('/admin/suppliers/gg-soma/status', {
          token,
          cache: 'no-store',
        });
        if (cancelled) return;
        setSupplierStatus(latest);
        if (latest.runningSync?.status !== 'RUNNING') {
          await loadCatalogAndInventory().catch(() => undefined);
        }
      } catch {
        // Transient poll error safely ignored
      }
    }, 3500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [supplierStatus?.runningSync?.status, myRole, getToken, loadCatalogAndInventory]);

  // --- Handlers wired cleanly to modular sections ---

  function openNewProductModal() {
    setEditingProductId(null);
    setProductForm({
      ...DEFAULT_PRODUCT_FORM,
      categorySlug: categories[0]?.slug ?? '',
    });
    setProductModalOpen(true);
  }

  function openEditProductModal(p: AdminProductItem) {
    setEditingProductId(p.id);
    setProductForm({
      name: p.name,
      slug: p.slug,
      shortDescription: p.shortDescription || '',
      description: p.description || '',
      descriptionFormat: p.descriptionFormat || 'HTML',
      instructions: p.instructions || '',
      benefitsText: (p.benefits ?? []).join('\n'),
      image: p.image || '',
      imageUrl: p.imageUrl || '',
      images: p.images ?? [],
      localImage: p.localImage || '',
      imageSource: p.imageSource,
      categorySlug: p.categorySlug || '',
      providerName: p.providerName || 'SSoma Direct',
      priceUsd: ((p.price || 0) / 100).toFixed(2),
      compareAtPriceUsd: p.compareAtPrice ? (p.compareAtPrice / 100).toFixed(2) : '',
      supplierCostUsd: ((p.supplierPrice ?? p.supplierCost ?? 0) / 100).toFixed(2),
      stockCount: String(p.stockCount ?? (p.source === 'MANUAL' ? p.manualStockCount : 0)),
      availability: p.availability,
      durationDays: p.durationDays !== null && p.durationDays !== undefined ? String(p.durationDays) : '',
      warrantyEnabled: Boolean(p.warrantyEnabled),
      warrantyDays: p.warrantyDays !== null && p.warrantyDays !== undefined ? String(p.warrantyDays) : '',
      minQuantity: String(p.minQuantity ?? 1),
      maxQuantity: String(p.maxQuantity ?? 5),
      bulkDiscountEnabled: Boolean(p.bulkDiscountEnabled),
      bulkPricingTiers: p.bulkPricingTiers ?? [],
      deliveryType: p.deliveryType,
      deliveryInstructions: p.deliveryInstructions || '',
      source: p.source,
      supplierProductId: p.supplierRef?.productId || p.externalProductId || '',
      supplierProductSlug: p.supplierRef?.productSlug || '',
      manualStockLines: '',
      isFeatured: p.isFeatured,
      isPopular: p.isPopular,
      isPublished: p.isPublished,
      visibleOnWebsite: p.visibleOnWebsite !== false,
      visibleOnTelegram: p.visibleOnTelegram !== false,
      manualOverrides: p.manualOverrides,
      resetManualOverrides: [],
    });
    setProductModalOpen(true);
  }

  async function handleUploadProductImage(dataUrl: string, filename: string): Promise<string> {
    const token = await getToken();
    if (!token) throw new Error('Authentication session expired. Please refresh.');
    const res = await apiFetch<{ urlPath: string }>('/admin/uploads/product-image', {
      method: 'POST',
      token,
      timeoutMs: 30000,
      body: { dataUrl, filename },
    });
    flashNotice('success', 'Product image uploaded cleanly.');
    return res.urlPath;
  }

  async function handleSaveProduct(e: React.FormEvent) {
    e.preventDefault();
    const token = await getToken();
    if (!token) return;

    const priceMinor = Math.round(Number(productForm.priceUsd) * 100);
    if (!Number.isFinite(priceMinor) || priceMinor < 1) {
      flashNotice('error', 'Selling price must be greater than $0.00.');
      return;
    }

    const compareAtMinor = productForm.compareAtPriceUsd.trim()
      ? Math.round(Number(productForm.compareAtPriceUsd) * 100)
      : editingProductId
        ? null
        : undefined;
    const stockLines = productForm.manualStockLines
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const effectiveImage = (
      productForm.localImage.trim() ||
      productForm.imageUrl.trim() ||
      productForm.image.trim()
    ).trim();

    const payload: Record<string, unknown> = {
      name: productForm.name.trim(),
      slug: productForm.slug.trim().toLowerCase(),
      shortDescription: productForm.shortDescription.trim(),
      description: productForm.description,
      descriptionFormat: productForm.descriptionFormat,
      instructions: productForm.instructions.trim(),
      benefits: productForm.benefitsText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
      localImage: productForm.localImage.trim(),
      imageUrl: productForm.imageUrl.trim(),
      images: Array.from(
        new Set(
          [
            effectiveImage,
            ...(productForm.images ?? []),
            productForm.imageUrl.trim(),
          ].filter(Boolean),
        ),
      ),
      image: effectiveImage,
      categorySlug: productForm.categorySlug.trim() || undefined,
      providerName: productForm.providerName.trim() || undefined,
      price: priceMinor,
      currency: 'USD',
      compareAtPrice: compareAtMinor,
      stockCount:
        productForm.stockCount.trim() !== ''
          ? Math.max(0, Math.round(Number(productForm.stockCount)))
          : undefined,
      availability: productForm.availability,
      durationDays: productForm.durationDays.trim()
        ? Math.max(0, Math.round(Number(productForm.durationDays)))
        : editingProductId
          ? null
          : undefined,
      warrantyEnabled: productForm.warrantyEnabled,
      warrantyDays:
        productForm.warrantyEnabled && productForm.warrantyDays.trim()
          ? Math.max(0, Math.round(Number(productForm.warrantyDays)))
          : editingProductId
            ? null
            : undefined,
      minQuantity: Math.max(1, Math.min(20, Math.round(Number(productForm.minQuantity || 1)))),
      maxQuantity: Math.max(1, Math.min(50, Math.round(Number(productForm.maxQuantity || 5)))),
      deliveryType: productForm.deliveryType,
      deliveryInstructions: productForm.deliveryInstructions.trim(),
      source: productForm.source,
      isFeatured: productForm.isFeatured,
      isPopular: productForm.isPopular,
      isPublished: productForm.isPublished,
      visibleOnWebsite: productForm.visibleOnWebsite,
      visibleOnTelegram: productForm.visibleOnTelegram,
    };

    if (productForm.supplierCostUsd.trim() !== '') {
      payload.supplierCost = Math.max(0, Math.round(Number(productForm.supplierCostUsd) * 100));
    }

    if (productForm.resetManualOverrides && productForm.resetManualOverrides.length > 0) {
      payload.resetManualOverrides = productForm.resetManualOverrides;
    }

    if (productForm.source === 'SUPPLIER') {
      payload.supplierRef = {
        provider: 'GG_SOMA',
        productId: productForm.supplierProductId.trim() || undefined,
        productSlug: productForm.supplierProductSlug.trim() || undefined,
      };
    } else if (stockLines.length > 0) {
      payload.manualStockItems = stockLines;
    }

    setSavingProduct(true);
    try {
      if (editingProductId) {
        await apiFetch(`/admin/products/${editingProductId}`, {
          method: 'PATCH',
          token,
          body: payload,
        });
        flashNotice('success', `Product "${productForm.name}" updated.`);
      } else {
        await apiFetch('/admin/products', {
          method: 'POST',
          token,
          body: payload,
        });
        flashNotice('success', `Product "${productForm.name}" created.`);
      }
      setProductModalOpen(false);
      await loadCatalogAndInventory();
      await apiFetch<AdminOverviewData>('/admin/overview', { token, cache: 'no-store' })
        .then(setOverview)
        .catch(() => undefined);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to save product.');
    } finally {
      setSavingProduct(false);
    }
  }

  async function handleTogglePublish(p: AdminProductItem) {
    const token = await getToken();
    if (!token) return;
    try {
      await apiFetch(`/admin/products/${p.id}`, {
        method: 'PATCH',
        token,
        body: { isPublished: !p.isPublished },
      });
      await loadCatalogAndInventory();
      flashNotice(
        'success',
        `"${p.name}" is now ${!p.isPublished ? 'Published on Storefront' : 'Hidden (Draft)'}.`,
      );
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to toggle publication.');
    }
  }

  async function handleToggleChannelVisibility(
    p: AdminProductItem,
    channel: 'website' | 'telegram',
  ) {
    const token = await getToken();
    if (!token) return;
    const nextValue =
      channel === 'website' ? !(p.visibleOnWebsite !== false) : !(p.visibleOnTelegram !== false);
    try {
      await apiFetch(`/admin/products/${p.id}`, {
        method: 'PATCH',
        token,
        body:
          channel === 'website'
            ? { visibleOnWebsite: nextValue }
            : { visibleOnTelegram: nextValue },
      });
      await loadCatalogAndInventory();
      flashNotice(
        'success',
        `"${p.name}" is now ${nextValue ? 'visible' : 'hidden'} on ${channel === 'website' ? 'Website' : 'Telegram Bot'}.`,
      );
    } catch (err) {
      flashNotice(
        'error',
        err instanceof Error ? err.message : `Unable to toggle ${channel} visibility.`,
      );
    }
  }

  async function handleAppendStock(productId: string, stockLines: string) {
    const token = await getToken();
    if (!token) return;
    const lines = stockLines
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;
    try {
      await apiFetch(`/admin/products/${productId}`, {
        method: 'PATCH',
        token,
        body: { manualStockItems: lines },
      });
      await loadCatalogAndInventory();
      flashNotice('success', `Encrypted and added ${lines.length} stock item(s) cleanly.`);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to append encrypted stock.');
    }
  }

  async function handleSaveCategory(editingId: string | null, payload: CategoryFormPayload) {
    const token = await getToken();
    if (!token) return;
    try {
      const body = {
        name: payload.name.trim(),
        slug: payload.slug.trim().toLowerCase(),
        description: payload.description.trim(),
        image: payload.image.trim(),
        icon: payload.icon.trim() || 'Layers',
        sortOrder: payload.sortOrder,
        isActive: payload.isActive,
        isPublished: payload.isActive,
        websiteVisible: payload.websiteVisible,
        telegramVisible: payload.telegramVisible,
      };
      if (editingId) {
        await apiFetch(`/admin/categories/${editingId}`, { method: 'PATCH', token, body });
        flashNotice('success', `Category "${payload.name}" updated.`);
      } else {
        await apiFetch('/admin/categories', { method: 'POST', token, body });
        flashNotice('success', `Category "${payload.name}" created.`);
      }
      await loadCatalogAndInventory();
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to save category.');
      throw err;
    }
  }

  async function handleToggleCategoryFlag(
    c: AdminCategoryItem,
    field: 'isActive' | 'websiteVisible' | 'telegramVisible',
  ) {
    const token = await getToken();
    if (!token) return;
    const current =
      field === 'isActive'
        ? c.isActive !== false && c.isPublished !== false
        : field === 'websiteVisible'
          ? c.websiteVisible !== false
          : c.telegramVisible !== false;
    const next = !current;
    try {
      await apiFetch(`/admin/categories/${c._id}`, {
        method: 'PATCH',
        token,
        body:
          field === 'isActive'
            ? { isActive: next, isPublished: next }
            : { [field]: next },
      });
      await loadCatalogAndInventory();
      flashNotice('success', `Updated "${c.name}" visibility cleanly.`);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to update category.');
    }
  }

  async function handleAssignCategoryProducts(
    categoryId: string,
    productIds: string[],
    mode: 'ADD' | 'SET',
  ) {
    const token = await getToken();
    if (!token) return;
    try {
      const res = await apiFetch<{ assignedCount: number; clearedCount: number }>(
        `/admin/categories/${categoryId}/assign-products`,
        {
          method: 'POST',
          token,
          body: { productIds, mode },
        },
      );
      await loadCatalogAndInventory();
      flashNotice('success', `Assigned ${res.assignedCount} product(s) to category.`);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to assign products.');
      throw err;
    }
  }

  async function handleSaveSupplier(editingId: string | null, payload: SupplierFormPayload) {
    const token = await getToken();
    if (!token) return;
    try {
      const body: Record<string, unknown> = {
        name: payload.name.trim(),
        logo: payload.logo.trim(),
        type: payload.type,
        adapterKey: payload.adapterKey,
        baseUrl: payload.baseUrl.trim(),
        isEnabled: payload.isEnabled,
        notes: payload.notes.trim(),
      };
      if (!editingId && payload.code.trim()) body.code = payload.code.trim().toUpperCase();
      if (payload.apiKey.trim()) body.apiKey = payload.apiKey.trim();
      if (payload.authHeader.trim()) body.authHeader = payload.authHeader.trim();
      if (editingId && payload.clearCredentials) body.clearCredentials = true;

      if (editingId) {
        await apiFetch(`/admin/suppliers/${editingId}`, { method: 'PATCH', token, body });
        flashNotice('success', `Supplier "${payload.name}" updated.`);
      } else {
        await apiFetch('/admin/suppliers', { method: 'POST', token, body });
        flashNotice('success', `Supplier "${payload.name}" created.`);
      }
      await loadSuppliersAndSyncOps();
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to save supplier.');
      throw err;
    }
  }

  async function handleToggleSupplierEnabled(supplier: AdminSupplierItem) {
    const token = await getToken();
    if (!token) return;
    try {
      await apiFetch(`/admin/suppliers/${supplier.id}`, {
        method: 'PATCH',
        token,
        body: { isEnabled: !supplier.isEnabled },
      });
      await loadSuppliersAndSyncOps();
      flashNotice(
        'success',
        `Supplier "${supplier.name}" is now ${!supplier.isEnabled ? 'enabled' : 'disabled'}.`,
      );
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Unable to toggle supplier.');
    }
  }

  async function handleTestSupplierConnection(supplier: AdminSupplierItem) {
    const token = await getToken();
    if (!token) return;
    setTestingSupplierId(supplier.id);
    try {
      const res = await apiFetch<{ ok: boolean; message: string; latencyMs: number }>(
        `/admin/suppliers/${supplier.id}/test`,
        { method: 'POST', token, timeoutMs: 20000, body: {} },
      );
      await Promise.all([
        loadSuppliersAndSyncOps(),
        loadSupplierApiLogs(apiLogSupplierFilter, apiLogStatusFilter, apiLogSearch),
      ]);
      flashNotice(res.ok ? 'success' : 'error', `${res.message} (${res.latencyMs}ms)`);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTestingSupplierId(null);
    }
  }

  async function handleSyncSupplierById(supplier: AdminSupplierItem, stockOnly = false) {
    const token = await getToken();
    if (!token) return;
    setSyncingSupplierId(supplier.id);
    setSyncingSupplier(true);
    try {
      const report = await apiFetch<{
        productsCreated?: number;
        productsUpdated?: number;
        productsDeactivated?: number;
        productsReactivated?: number;
        safeGuardTriggered?: boolean;
      }>(`/admin/suppliers/${supplier.id}/sync`, {
        method: 'POST',
        token,
        timeoutMs: 30000,
        body: {
          publishNewProducts: syncPublishNew,
          overwritePrices: syncOverwritePrices,
          stockOnly,
        },
      });
      await Promise.all([
        loadCatalogAndInventory(),
        loadSuppliersAndSyncOps(),
        loadSupplierApiLogs(apiLogSupplierFilter, apiLogStatusFilter, apiLogSearch),
      ]);
      flashNotice(
        report.safeGuardTriggered ? 'error' : 'success',
        report.safeGuardTriggered
          ? 'Safe Sync Guard prevented mass out-of-stock hiding on empty/partial response.'
          : `${supplier.name} synced (+${report.productsCreated ?? 0} new, ${report.productsUpdated ?? 0} updated, ${report.productsDeactivated ?? 0} hidden, ${report.productsReactivated ?? 0} restored).`,
      );
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Supplier sync failed.');
    } finally {
      setSyncingSupplierId(null);
      setSyncingSupplier(false);
    }
  }

  async function handleFastStockSync() {
    const token = await getToken();
    if (!token) return;
    setSyncingSupplier(true);
    try {
      const report = await apiFetch<{
        productsUpdated?: number;
        productsDeactivated?: number;
        productsReactivated?: number;
        safeGuardTriggered?: boolean;
      }>('/admin/suppliers/gg-soma/sync', {
        method: 'POST',
        token,
        timeoutMs: 30000,
        body: { stockOnly: true },
      });
      await Promise.all([
        loadCatalogAndInventory(),
        loadSuppliersAndSyncOps(),
        loadSupplierApiLogs(apiLogSupplierFilter, apiLogStatusFilter, apiLogSearch),
      ]);
      flashNotice(
        report.safeGuardTriggered ? 'error' : 'success',
        report.safeGuardTriggered
          ? 'Safe Sync Guard protected existing stock during empty/partial supplier response.'
          : `Fast stock sync complete (${report.productsUpdated ?? 0} checked, ${report.productsDeactivated ?? 0} auto-hidden, ${report.productsReactivated ?? 0} restored).`,
      );
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Stock sync failed.');
    } finally {
      setSyncingSupplier(false);
    }
  }

  async function handleRefreshSupplierStatus() {
    const token = await getToken();
    if (!token) return;
    try {
      const latest = await apiFetch<SupplierStatusData>('/admin/suppliers/gg-soma/status', {
        token,
        cache: 'no-store',
      });
      setSupplierStatus(latest);
      flashNotice(
        latest.configured ? 'success' : 'error',
        latest.configured
          ? 'GG Soma Partner API status refreshed.'
          : 'GG Soma Partner API key is not configured on backend.',
      );
    } catch (err) {
      flashNotice(
        'error',
        err instanceof Error ? err.message : 'Unable to check GG Soma connection status.',
      );
    }
  }

  async function handleSaveSupplierSyncSettings(patch: {
    ggSomaAutoSyncEnabled: boolean;
    ggSomaSyncIntervalMinutes: number;
    ggSomaPublishNewProducts: boolean;
    ggSomaFetchDetailsOnSync: boolean;
    defaultMarkupPercent: number;
  }) {
    const token = await getToken();
    if (!token) return;
    setSavingSyncSettings(true);
    try {
      await apiFetch('/admin/suppliers/gg-soma/settings', {
        method: 'PATCH',
        token,
        body: patch,
      });
      await loadSuppliersAndSyncOps();
      setSettingsForm((prev) => ({
        ...prev,
        defaultMarkupPercent: patch.defaultMarkupPercent,
      }));
      flashNotice('success', 'GG Soma synchronization settings saved.');
    } catch (err) {
      flashNotice(
        'error',
        err instanceof Error ? err.message : 'Unable to save synchronization settings.',
      );
    } finally {
      setSavingSyncSettings(false);
    }
  }

  async function handleSyncSupplier() {
    const token = await getToken();
    if (!token) return;
    setSyncingSupplier(true);
    try {
      const report = await apiFetch<{
        productsCreated?: number;
        productsUpdated?: number;
        productsDeactivated?: number;
        productsReactivated?: number;
        safeGuardTriggered?: boolean;
      }>('/admin/suppliers/gg-soma/sync', {
        method: 'POST',
        token,
        timeoutMs: 30000,
        body: {
          publishNewProducts: syncPublishNew,
          overwritePrices: syncOverwritePrices,
        },
      });
      await Promise.all([
        loadCatalogAndInventory(),
        loadSuppliersAndSyncOps(),
        loadSupplierApiLogs(apiLogSupplierFilter, apiLogStatusFilter, apiLogSearch),
      ]);
      flashNotice(
        report.safeGuardTriggered ? 'error' : 'success',
        report.safeGuardTriggered
          ? 'Safe Sync Guard prevented mass out-of-stock hiding on empty/partial response.'
          : `GG Soma catalog synchronized (+${report.productsCreated ?? 0} new, ${report.productsUpdated ?? 0} updated, ${report.productsDeactivated ?? 0} hidden, ${report.productsReactivated ?? 0} restored).`,
      );
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'GG Soma catalog sync failed.');
    } finally {
      setSyncingSupplier(false);
    }
  }

  async function handleVerifySifaloAdmin(paymentCode: string) {
    const token = await getToken();
    if (!token) return;
    try {
      await apiFetch(`/admin/payments/${encodeURIComponent(paymentCode)}/verify`, {
        method: 'POST',
        token,
        body: {},
      });
      await Promise.all([
        loadPayments(paymentStatusFilter, paymentMethodFilter, paymentSearch),
        loadOrders(orderStatusFilter, orderSearch),
        apiFetch<AdminOverviewData>('/admin/overview', { token, cache: 'no-store' })
          .then(setOverview)
          .catch(() => undefined),
        apiFetch<Paged<AdminTransactionItem> | AdminTransactionItem[]>(
          '/admin/transactions?limit=50',
          { token, cache: 'no-store' },
        )
          .then((res) => setTransactions(unwrapItems(res)))
          .catch(() => undefined),
      ]);
      flashNotice('success', `Server-to-server Sifalo Pay verification ran for ${paymentCode}.`);
    } catch (err) {
      flashNotice(
        'error',
        err instanceof Error ? err.message : 'Sifalo verification failed.',
      );
    }
  }

  const sectionToRole = useCallback((sec: AdminSectionId): AccountRole | undefined => {
    if (sec === 'customers') return 'CUSTOMER';
    if (sec === 'users') return 'USER';
    if (sec === 'admins') return 'ADMIN';
    if (sec === 'super_admins') return 'SUPER_ADMIN';
    return undefined;
  }, []);

  const loadAccountsCategory = useCallback(
    async (opts?: {
      category?: AccountRole;
      page?: number;
      search?: string;
      status?: string;
      channel?: string;
    }) => {
      const token = await getToken();
      if (!token) return;
      setLoadingAccounts(true);
      try {
        const targetPage = opts?.page ?? 1;
        const qs = new URLSearchParams({
          limit: String(ACCOUNT_PAGE_LIMIT),
          page: String(targetPage),
        });
        if (opts?.category) qs.set('category', opts.category);
        if (opts?.search?.trim()) qs.set('search', opts.search.trim());
        if (opts?.status) qs.set('status', opts.status);
        if (opts?.channel) qs.set('channel', opts.channel);
        const res = await apiFetch<AdminAccountsPagedResponse | AdminUserItem[]>(
          `/admin/accounts?${qs.toString()}`,
          { token, cache: 'no-store' },
        );
        const items = unwrapItems(res);
        setCustomers(items);
        if (!Array.isArray(res)) {
          if (res.counts) setAccountCounts(res.counts);
          setAccountPage(res.page ?? targetPage);
          setAccountTotal(res.total ?? items.length);
          setAccountHasMore(Boolean(res.hasMore));
        }
      } catch (err) {
        flashNotice('error', err instanceof Error ? err.message : 'Unable to load accounts.');
      } finally {
        setLoadingAccounts(false);
      }
    },
    [getToken, flashNotice],
  );

  async function refreshOverviewAndCurrentAccounts(activeSec: AdminSectionId = section) {
    const token = await getToken();
    if (!token) return;
    const targetRole = sectionToRole(activeSec);
    const [ovRes] = await Promise.all([
      apiFetch<AdminOverviewData>('/admin/overview', { token, cache: 'no-store' }).catch(() => null),
      loadAccountsCategory(targetRole ? { category: targetRole, page: accountPage } : undefined),
    ]);
    if (ovRes) setOverview(ovRes);
  }

  async function handleRoleChange(clerkId: string, role: AccountRole) {
    const token = await getToken();
    if (!token) return;
    try {
      await apiFetch(`/admin/accounts/${encodeURIComponent(clerkId)}/role`, {
        method: 'PATCH',
        token,
        body: { role },
      });
      await refreshOverviewAndCurrentAccounts();
      flashNotice('success', `Account role updated to ${role}.`);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Role update failed.');
    }
  }

  async function handleToggleAccountStatus(clerkId: string, isActive: boolean) {
    const token = await getToken();
    if (!token) return;
    try {
      await apiFetch(`/admin/accounts/${encodeURIComponent(clerkId)}/status`, {
        method: 'PATCH',
        token,
        body: { isActive },
      });
      await refreshOverviewAndCurrentAccounts();
      flashNotice('success', isActive ? 'Account reactivated.' : 'Account suspended.');
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Account status update failed.');
    }
  }

  async function handleToggleAccountAdminBot(clerkId: string, allowAdminBot: boolean) {
    const token = await getToken();
    if (!token) return;
    try {
      await apiFetch(`/admin/accounts/${encodeURIComponent(clerkId)}/role`, {
        method: 'PATCH',
        token,
        body: { allowAdminBot },
      });
      await refreshOverviewAndCurrentAccounts();
      flashNotice(
        'success',
        allowAdminBot
          ? 'Telegram Admin Bot access enabled for this staff account.'
          : 'Telegram Admin Bot access revoked.',
      );
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Bot permission update failed.');
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    const token = await getToken();
    if (!token) return;

    const enabledPaymentMethods: Array<'EVC_PLUS' | 'BINANCE' | 'SIFALO_PAY'> = [];
    if (settingsForm.enabledEvc) enabledPaymentMethods.push('EVC_PLUS');
    if (settingsForm.enabledBinance) enabledPaymentMethods.push('BINANCE');
    if (settingsForm.enabledSifalo) enabledPaymentMethods.push('SIFALO_PAY');

    if (enabledPaymentMethods.length === 0) {
      flashNotice('error', 'At least one payment method must remain enabled.');
      return;
    }

    try {
      await apiFetch('/admin/settings', {
        method: 'PATCH',
        token,
        body: {
          siteName: settingsForm.siteName.trim(),
          supportEmail: settingsForm.supportEmail.trim(),
          supportTelegram: settingsForm.supportTelegram.trim(),
          maintenanceMode: settingsForm.maintenanceMode,
          maintenanceMessage: settingsForm.maintenanceMessage.trim(),
          enabledPaymentMethods,
          binanceMode: settingsForm.binanceMode,
          defaultMarkupPercent: settingsForm.defaultMarkupPercent,
          evcDisplayNumber: settingsForm.evcDisplayNumber.trim(),
          usdtNetwork: settingsForm.usdtNetwork,
          usdtWalletAddress: settingsForm.usdtWalletAddress.trim(),
        },
      });
      flashNotice('success', 'Operational settings saved and logged to security audit.');
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Failed to save settings.');
    }
  }

  async function handleIssueAdminEnrollToken() {
    const token = await getToken();
    if (!token) return;
    try {
      const cleanId = enrollTgId.trim();
      const issued = await apiFetch<{
        token: string;
        expiresAt: string;
        expectedTgUserId?: string | null;
      }>('/admin/telegram/enroll-token', {
        method: 'POST',
        token,
        body: cleanId ? { expectedTgUserId: cleanId } : {},
      });
      setEnrollTokenResult(issued);
      flashNotice('success', 'Single-use admin enrollment token generated.');
    } catch (err) {
      flashNotice(
        'error',
        err instanceof Error ? err.message : 'Unable to generate enrollment token.',
      );
    }
  }

  async function handleConfirmActionModal() {
    if (!pendingModal) return;
    const token = await getToken();
    if (!token) return;

    setModalBusy(true);
    try {
      if (pendingModal.kind === 'delete_product') {
        await apiFetch(`/admin/products/${pendingModal.product.id}`, {
          method: 'DELETE',
          token,
        });
        await loadCatalogAndInventory();
        flashNotice('success', `Product "${pendingModal.product.name}" deleted.`);
      } else if (pendingModal.kind === 'delete_category') {
        await apiFetch(`/admin/categories/${pendingModal.category._id}`, {
          method: 'DELETE',
          token,
        });
        await loadCatalogAndInventory();
        flashNotice('success', `Category "${pendingModal.category.name}" deleted.`);
      } else if (pendingModal.kind === 'order_action') {
        const updatedOrder = await apiFetch<AdminOrderItem>(
          `/admin/orders/${encodeURIComponent(pendingModal.orderCode)}/action`,
          {
            method: 'POST',
            token,
            body: {
              action: pendingModal.action,
              note: modalNote.trim() || undefined,
            },
          },
        );
        await Promise.all([
          loadOrders(orderStatusFilter, orderSearch),
          apiFetch<AdminOverviewData>('/admin/overview', { token, cache: 'no-store' })
            .then(setOverview)
            .catch(() => undefined),
          ...(orderDetailCode === pendingModal.orderCode
            ? [openOrderDetail(pendingModal.orderCode)]
            : []),
        ]);
        if (pendingModal.action === 'RETRY_FULFILLMENT') {
          if (updatedOrder.status === 'DELIVERED') {
            flashNotice(
              'success',
              `Order ${pendingModal.orderCode} fulfilled and delivered successfully.`,
            );
          } else if (updatedOrder.status === 'FAILED') {
            flashNotice(
              'error',
              `Retry failed for ${pendingModal.orderCode}: ${
                updatedOrder.failureReason || 'Supplier fulfillment did not complete.'
              }`,
            );
          } else {
            flashNotice(
              updatedOrder.status === 'PROCESSING' ? 'success' : 'error',
              `Order ${pendingModal.orderCode} is now ${updatedOrder.status}.${
                updatedOrder.failureReason ? ` ${updatedOrder.failureReason}` : ''
              }`,
            );
          }
        } else if (pendingModal.action === 'REOPEN_PAYMENT') {
          flashNotice(
            'success',
            `Order ${pendingModal.orderCode} unlocked for safe customer payment retry.`,
          );
        } else {
          flashNotice(
            'success',
            `Order ${pendingModal.orderCode} action (${pendingModal.action}) executed.`,
          );
        }
      } else if (pendingModal.kind === 'payment_decision') {
        await apiFetch(
          `/admin/payments/${encodeURIComponent(pendingModal.paymentCode)}/review`,
          {
            method: 'POST',
            token,
            body: {
              decision: pendingModal.decision,
              reviewNote: modalNote.trim() || undefined,
            },
          },
        );
        await Promise.all([
          loadPayments(paymentStatusFilter, paymentMethodFilter, paymentSearch),
          loadOrders(orderStatusFilter, orderSearch),
          apiFetch<AdminOverviewData>('/admin/overview', { token, cache: 'no-store' })
            .then(setOverview)
            .catch(() => undefined),
          apiFetch<Paged<AdminTransactionItem> | AdminTransactionItem[]>(
            '/admin/transactions?limit=50',
            { token, cache: 'no-store' },
          )
            .then((res) => setTransactions(unwrapItems(res)))
            .catch(() => undefined),
        ]);
        flashNotice(
          'success',
          `Payment ${pendingModal.paymentCode} ${
            pendingModal.decision === 'APPROVE' ? 'approved' : 'rejected'
          }.`,
        );
      } else if (pendingModal.kind === 'discard_bot_design_nav') {
        setBotDesignDirty(false);
        navigateToSection(pendingModal.targetSection);
      }
      setPendingModal(null);
      setModalNote('');
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'Action could not be completed.');
    } finally {
      setModalBusy(false);
    }
  }

  const navigateToSection = useCallback(
    (target: AdminSectionId) => {
      setSection(target);
      const roleCat = sectionToRole(target);
      if (roleCat) {
        void loadAccountsCategory({ category: roleCat });
      }
    },
    [loadAccountsCategory, sectionToRole],
  );

  // Sidebar structure modeled cleanly after the GG Builder SaaS reference
  const unreadAlerts = useMemo(
    () => alerts.filter((a) => !a.isRead).length,
    [alerts],
  );

  const navSections = useMemo<DashboardNavSection[]>(() => {
    const custBadge =
      accountCounts?.customers ?? overview?.customerPulse?.allCustomers ?? undefined;
    const userBadge = accountCounts?.users ?? overview?.customerPulse?.users ?? undefined;
    const adminBadge = accountCounts?.admins ?? overview?.customerPulse?.admins ?? undefined;
    const superBadge =
      accountCounts?.superAdmins ?? overview?.customerPulse?.superAdmins ?? undefined;
    const isSuperAdmin = myRole === 'SUPER_ADMIN';

    return [
      {
        title: 'OVERVIEW',
        items: [
          { id: 'home', label: 'Overview', icon: LayoutDashboard },
          { id: 'analytics', label: 'Analytics', icon: BarChart3 },
        ],
      },
      {
        title: 'COMMERCE',
        items: [
          {
            id: 'products',
            label: 'Products',
            icon: Package,
            badge: overview?.metrics.totalProducts || undefined,
          },
          { id: 'categories', label: 'Categories', icon: FolderKanban },
          { id: 'api_products', label: 'API Products', icon: Server },
          {
            id: 'orders',
            label: 'Orders',
            icon: ShoppingCart,
            badge: overview?.metrics.pendingPayments || undefined,
          },
          { id: 'inventory', label: 'Inventory', icon: Boxes },
        ],
      },
      {
        title: 'ACCOUNTS',
        items: [
          { id: 'customers', label: 'Customers', icon: Users, badge: custBadge },
          { id: 'users', label: 'Users', icon: UserIcon, badge: userBadge },
          ...(isSuperAdmin
            ? [
                {
                  id: 'admins',
                  label: 'Admin Management',
                  icon: Shield,
                  badge: adminBadge,
                },
                {
                  id: 'super_admins',
                  label: 'Super Admin Management',
                  icon: Crown,
                  badge: superBadge,
                },
              ]
            : []),
        ],
      },
      {
        title: 'PAYMENTS',
        items: [
          {
            id: 'payment_methods',
            label: 'Payments',
            icon: CreditCard,
            badge: overview?.metrics.pendingPayments || undefined,
          },
          { id: 'wallets', label: 'Customer Wallets', icon: Wallet },
          { id: 'transactions', label: 'Transactions', icon: ArrowLeftRight },
        ],
      },
      {
        title: 'SUPPLIERS & SYNC',
        items: [
          {
            id: 'suppliers',
            label: 'Suppliers',
            icon: Server,
            badge: suppliersData?.summary.totalSuppliers || undefined,
          },
          {
            id: 'stock_sync',
            label: 'Stock Sync',
            icon: RefreshCw,
            badge: stockSyncData?.metrics.autoHiddenOutOfStockCount || undefined,
          },
          {
            id: 'supplier_wallets',
            label: 'Supplier Wallets',
            icon: Wallet,
            badge:
              supplierWalletsData && supplierWalletsData.summary.lowBalanceCount > 0
                ? 'Low'
                : undefined,
          },
          { id: 'api_logs', label: 'API Logs', icon: Terminal },
        ],
      },
      {
        title: 'CHANNEL',
        items: [
          {
            id: 'bot_settings',
            label: 'Bot Settings',
            icon: Bot,
            badge:
              botStudio?.updateCycle.current.status === 'ACTIVE'
                ? `Ref #${botStudio.updateCycle.current.refNumber}`
                : undefined,
          },
          { id: 'bot_design', label: 'Bot Design', icon: Palette },
          { id: 'broadcast', label: 'Broadcast', icon: Send },
        ],
      },
      {
        title: 'SYSTEM',
        items: [
          {
            id: 'notifications',
            label: 'Notifications',
            icon: Bell,
            badge: unreadAlerts || undefined,
          },
          { id: 'audit_logs', label: 'Audit logs', icon: ShieldAlert },
          { id: 'settings', label: 'Settings', icon: Settings },
        ],
      },
    ];
  }, [
    overview,
    accountCounts,
    myRole,
    unreadAlerts,
    botStudio,
    suppliersData,
    stockSyncData,
    supplierWalletsData,
  ]);

  const shellNotifications = useMemo<DashboardNotification[]>(
    () =>
      alerts.slice(0, 8).map((a) => ({
        _id: a._id,
        title: a.title,
        body: a.body,
        type: a.type,
        isRead: a.isRead,
        createdAt: a.createdAt,
      })),
    [alerts],
  );

  // Loading & auth/role gate screens
  if (!isLoaded || (!roleChecked && isSignedIn)) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] p-6 dark:bg-[#0B1120] lg:p-10">
        <div className="mx-auto max-w-6xl">
          <DashboardSkeleton />
        </div>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-4 py-12 dark:bg-[#0B1120]">
        <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center shadow-sm dark:border-[#273449] dark:bg-[#111827]">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
            <Lock className="h-6 w-6" />
          </span>
          <h1 className="mt-4 text-lg font-bold text-[#0F172A] dark:text-white">
            Staff Authentication Required
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Sign in with your authorized SSoma Clerk administrator account to access the Staff Console.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link href="/sign-in?redirect_url=/admin" className="ssoma-btn-primary !py-2.5 !text-xs">
              Sign In to Console
            </Link>
            <Link href="/" className="ssoma-btn-outline !py-2.5 !text-xs">
              Back to Storefront
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (myRole !== 'ADMIN' && myRole !== 'SUPER_ADMIN') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-4 py-12 dark:bg-[#0B1120]">
        <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center shadow-sm dark:border-[#273449] dark:bg-[#111827]">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400">
            <ShieldAlert className="h-6 w-6" />
          </span>
          <h1 className="mt-4 text-lg font-bold text-[#0F172A] dark:text-white">
            Access Restricted
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Signed in as <strong className="text-[#0F172A] dark:text-slate-100">{email}</strong>{' '}
            (role:{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 dark:bg-slate-800 dark:text-slate-200">
              {myRole ?? 'CUSTOMER'}
            </code>
            ). Admin or Super Admin privileges are required to operate this console.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link href="/dashboard" className="ssoma-btn-primary !py-2.5 !text-xs">
              Open Customer Portal
            </Link>
            <Link href="/" className="ssoma-btn-outline !py-2.5 !text-xs">
              Storefront Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Modal descriptor computation
  const modalConfig = (() => {
    if (!pendingModal) return null;
    if (pendingModal.kind === 'delete_product') {
      return {
        title: `Delete "${pendingModal.product.name}"?`,
        description:
          'This removes the product listing and unpublishes it from storefront and Customer Bot queries.',
        confirmLabel: 'Delete Product',
        tone: 'danger' as const,
      };
    }
    if (pendingModal.kind === 'delete_category') {
      return {
        title: `Delete category "${pendingModal.category.name}"?`,
        description: 'Existing products will remain intact without this category tag.',
        confirmLabel: 'Delete Category',
        tone: 'danger' as const,
      };
    }
    if (pendingModal.kind === 'order_action') {
      const label =
        pendingModal.action === 'RETRY_FULFILLMENT'
          ? 'Retry Fulfillment'
          : pendingModal.action === 'REOPEN_PAYMENT'
            ? 'Unlock Payment Retry'
            : pendingModal.action === 'CANCEL'
              ? 'Cancel Order'
              : 'Issue Refund';
      return {
        title: `${label} — ${pendingModal.orderCode}`,
        description:
          pendingModal.action === 'RETRY_FULFILLMENT'
            ? 'Verifies completed customer payment, checks for an existing GG Soma order with the same externalOrderId, validates the supplier integer product ID, and fulfills without re-charging the customer.'
            : pendingModal.action === 'REOPEN_PAYMENT'
              ? 'Validates that no payment was collected and no supplier order is active, preserves failed payment references, and reopens this existing order so the customer can safely pay without creating a duplicate order.'
              : 'This manual intervention writes to MongoDB Audit Logs and updates order state.',
        confirmLabel: label,
        tone: (pendingModal.action === 'RETRY_FULFILLMENT' ||
        pendingModal.action === 'REOPEN_PAYMENT'
          ? 'primary'
          : 'danger') as 'primary' | 'danger',
        inputLabel: 'Operator Note (Optional)',
        inputPlaceholder: 'Reason or internal support reference...',
      };
    }
    if (pendingModal.kind === 'discard_bot_design_nav') {
      return {
        title: 'Leave Bot Design with unsaved changes?',
        description:
          'You have pending menu, browsing, welcome message, or command edits in Bot Design. Discarding leaves the live bot unchanged.',
        confirmLabel: 'Discard & Switch Section',
        tone: 'danger' as const,
      };
    }
    return {
      title: `${
        pendingModal.decision === 'APPROVE' ? 'Approve Payment' : 'Reject Payment'
      } — ${pendingModal.paymentCode}`,
      description:
        pendingModal.decision === 'APPROVE'
          ? 'Approving records a verified capture and triggers immediate order fulfillment & encrypted vault delivery.'
          : 'Rejecting marks this payment verification failed and notifies the customer.',
      confirmLabel:
        pendingModal.decision === 'APPROVE' ? 'Approve & Deliver' : 'Reject Payment',
      tone: (pendingModal.decision === 'APPROVE' ? 'primary' : 'danger') as
        | 'primary'
        | 'danger',
      inputLabel: 'Review Note (Optional)',
      inputPlaceholder: 'Transaction verification remark...',
    };
  })();

  return (
    <DashboardShell
      workspaceName={settingsForm.siteName || 'SSoma'}
      workspaceSubtitle={myRole === 'SUPER_ADMIN' ? 'Super Admin Studio' : 'Admin Console'}
      navSections={navSections}
      activeId={section}
      onSelectNav={(id) => {
        if (VALID_SECTIONS.includes(id as AdminSectionId)) {
          const target = id as AdminSectionId;
          if (section === 'bot_design' && botDesignDirty && target !== 'bot_design') {
            setPendingModal({ kind: 'discard_bot_design_nav', targetSection: target });
            return;
          }
          navigateToSection(target);
        }
      }}
      userEmail={email}
      userName={fullName}
      userRole={myRole}
      notifications={shellNotifications}
      unreadCount={unreadAlerts}
      onOpenNotifications={() => setSection('notifications')}
      portalSwitch={{ href: '/dashboard', label: 'Customer View' }}
    >
      {/* Inline Operational Toast Banner */}
      {statusNotice && (
        <div
          role="status"
          className={`mb-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium shadow-sm ${
            statusNotice.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
              : 'border-red-200 bg-red-50 text-red-800 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300'
          }`}
        >
          <span className="flex items-center gap-2">
            {statusNotice.tone === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{statusNotice.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            aria-label="Dismiss notification"
            className="rounded-md p-1 hover:bg-black/5"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {loading && !overview ? (
        <DashboardSkeleton />
      ) : (
        <>
          {section === 'home' && overview && (
            <AdminHomeOverviewSection
              overview={overview}
              analytics={analytics}
              accountCounts={accountCounts}
              myRole={myRole}
              onNavigate={navigateToSection}
            />
          )}

          {(section === 'customers' ||
            section === 'users' ||
            section === 'admins' ||
            section === 'super_admins') && (
            <AdminAccountsSection
              activeSection={section as AccountSectionKey}
              accounts={customers}
              accountCounts={accountCounts}
              overview={overview}
              myRole={myRole}
              myClerkUserId={myClerkUserId}
              page={accountPage}
              total={accountTotal}
              limit={ACCOUNT_PAGE_LIMIT}
              hasMore={accountHasMore}
              loadingList={loadingAccounts}
              onSelectSection={navigateToSection}
              onQueryServer={(params) => loadAccountsCategory(params)}
              onRoleChange={handleRoleChange}
              onToggleStatus={handleToggleAccountStatus}
              onToggleAdminBot={handleToggleAccountAdminBot}
              onNavigateHome={() => setSection('home')}
            />
          )}

          {section === 'products' && (
            <AdminCatalogProductsSection
              products={products}
              categories={categories}
              onOpenNew={openNewProductModal}
              onOpenEdit={openEditProductModal}
              onTogglePublish={handleTogglePublish}
              onToggleVisibility={handleToggleChannelVisibility}
              onRequestDelete={(p) => setPendingModal({ kind: 'delete_product', product: p })}
              onNavigateHome={() => setSection('home')}
            />
          )}

          {section === 'categories' && (
            <AdminCategoriesSection
              categories={categories}
              products={products}
              onSaveCategory={handleSaveCategory}
              onToggleCategoryFlag={handleToggleCategoryFlag}
              onAssignProducts={handleAssignCategoryProducts}
              onUploadImage={handleUploadProductImage}
              onRequestDeleteCategory={(c) =>
                setPendingModal({ kind: 'delete_category', category: c })
              }
              onNavigateHome={() => setSection('home')}
            />
          )}

          {section === 'suppliers' && (
            <AdminSuppliersSection
              data={suppliersData}
              testingId={testingSupplierId}
              syncingId={syncingSupplierId}
              onSaveSupplier={handleSaveSupplier}
              onToggleEnabled={handleToggleSupplierEnabled}
              onTestConnection={handleTestSupplierConnection}
              onSyncSupplier={(s) => handleSyncSupplierById(s, false)}
              onViewApiLogs={(code) => {
                setApiLogSupplierFilter(code);
                void loadSupplierApiLogs(code, apiLogStatusFilter, apiLogSearch);
                setSection('api_logs');
              }}
              onUploadImage={handleUploadProductImage}
              onNavigateHome={() => setSection('home')}
            />
          )}

          {section === 'stock_sync' && (
            <AdminStockSyncSection
              data={stockSyncData}
              syncing={syncingSupplier}
              savingSettings={savingSyncSettings}
              onRunStockOnlySync={handleFastStockSync}
              onRunFullSync={handleSyncSupplier}
              onSaveSyncSettings={handleSaveSupplierSyncSettings}
              onRefresh={() => void loadSuppliersAndSyncOps()}
              onNavigateHome={() => setSection('home')}
            />
          )}

          {section === 'supplier_wallets' && (
            <AdminSupplierWalletsSection
              data={supplierWalletsData}
              testingId={testingSupplierId}
              onRefreshWallet={handleTestSupplierConnection}
              onNavigateSuppliers={() => setSection('suppliers')}
              onNavigateHome={() => setSection('home')}
            />
          )}

          {section === 'api_logs' && (
            <AdminSupplierApiLogsSection
              logs={apiLogs}
              suppliers={suppliersData?.items ?? []}
              supplierFilter={apiLogSupplierFilter}
              statusFilter={apiLogStatusFilter}
              search={apiLogSearch}
              loading={loadingApiLogs}
              onSupplierFilterChange={(val) => {
                setApiLogSupplierFilter(val);
                void loadSupplierApiLogs(val, apiLogStatusFilter, apiLogSearch);
              }}
              onStatusFilterChange={(val) => {
                setApiLogStatusFilter(val);
                void loadSupplierApiLogs(apiLogSupplierFilter, val, apiLogSearch);
              }}
              onSearchChange={(val) => {
                setApiLogSearch(val);
                void loadSupplierApiLogs(apiLogSupplierFilter, apiLogStatusFilter, val);
              }}
              onRefresh={() =>
                void loadSupplierApiLogs(apiLogSupplierFilter, apiLogStatusFilter, apiLogSearch)
              }
              onNavigateHome={() => setSection('home')}
            />
          )}

          {section === 'api_products' && (
            <AdminApiProductsSection
              supplierStatus={supplierStatus}
              overview={overview}
              products={products}
              syncPublishNew={syncPublishNew}
              syncOverwritePrices={syncOverwritePrices}
              syncing={syncingSupplier}
              savingSyncSettings={savingSyncSettings}
              onSyncPublishChange={setSyncPublishNew}
              onSyncOverwriteChange={setSyncOverwritePrices}
              onSyncNow={handleSyncSupplier}
              onRefreshSupplierStatus={() => void handleRefreshSupplierStatus()}
              onSaveSyncSettings={handleSaveSupplierSyncSettings}
              onOpenSettings={() => setSection('settings')}
              onTogglePublish={handleTogglePublish}
              onToggleVisibility={handleToggleChannelVisibility}
              onOpenEdit={openEditProductModal}
              onNavigateHome={() => setSection('home')}
            />
          )}

          {section === 'inventory' && (
            <AdminInventorySection
              products={products}
              onAppendStock={handleAppendStock}
              onOpenNewProduct={openNewProductModal}
              onNavigateHome={() => setSection('home')}
            />
          )}

          {section === 'orders' && (
            <AdminOrdersSection
              orders={orders}
              overview={overview}
              orderViewFilter={orderViewFilter}
              orderStatusFilter={orderStatusFilter}
              orderSearch={orderSearch}
              onViewFilterChange={(nextView) => {
                setOrderViewFilter(nextView);
                void loadOrders(orderStatusFilter, orderSearch, nextView);
              }}
              onStatusFilterChange={(next) => {
                setOrderStatusFilter(next);
                void loadOrders(next, orderSearch, orderViewFilter);
              }}
              onSearchChange={setOrderSearch}
              onSearchSubmit={() =>
                void loadOrders(orderStatusFilter, orderSearch, orderViewFilter)
              }
              onRequestOrderAction={(orderCode, action) => {
                setModalNote('');
                setPendingModal({ kind: 'order_action', orderCode, action });
              }}
              onOpenManualFulfill={(ord) => setManualFulfillTarget(ord)}
              onOpenRefundModal={(ord) => setRefundOrderTarget(ord)}
              onRetrySupplierDirect={(orderCode) => void handleRetrySupplierDirect(orderCode)}
              onInspectOrder={(orderCode) => void openOrderDetail(orderCode)}
              onNavigateHome={() => setSection('home')}
            />
          )}

          {section === 'analytics' && (
            <AdminAnalyticsSection
              analytics={analytics}
              range={analyticsRange}
              fromDate={fromDate}
              toDate={toDate}
              onSelectRange={(r) => {
                setAnalyticsRange(r);
                void fetchAnalytics(r);
              }}
              onFromDateChange={setFromDate}
              onToDateChange={setToDate}
              onApplyCustomRange={() => {
                setAnalyticsRange('custom');
                void fetchAnalytics('custom', fromDate, toDate);
              }}
              loadingRange={loadingAnalytics}
              onNavigateHome={() => setSection('home')}
            />
          )}

          {section === 'bot_design' && botStudio && (
            <BotDesignStudioSection
              savedConfig={botStudio.config}
              categories={botStudio.categories}
              productsSample={products
                .filter((p) => p.isPublished && p.isAvailable !== false)
                .slice(0, 8)
                .map((p) => ({
                  name: p.name,
                  price: p.price,
                  availability: p.availability,
                  deliveryType: p.deliveryType,
                  image: p.image ? resolveMediaUrl(p.image) : undefined,
                  shortDescription: p.shortDescription,
                  stockCount: p.stockCount,
                }))}
              catalogPreview={catalogPreview}
              saving={botBusyAction === 'apply_design'}
              onApplyChanges={handleApplyBotDesign}
              onNavigateHome={() => setSection('home')}
              onDirtyChange={setBotDesignDirty}
            />
          )}

          {section === 'bot_settings' && botStudio && (
            <BotSettingsAccessSection
              config={botStudio.config}
              updateCycle={botStudio.updateCycle}
              auditLogs={botStudio.recentAuditLogs}
              recentAnnouncements={botStudio.recentAnnouncements}
              catalogPreview={catalogPreview}
              busyAction={botBusyAction}
              onTestConnection={handleTestBotConnection}
              onTestGroupConnection={handleTestBotGroup}
              onTestUpdatesChannelConnection={handleTestUpdatesChannel}
              onPreviewChannelCatalog={handlePreviewChannelCatalog}
              onPublishChannelCatalog={handlePublishChannelCatalog}
              onPublishChannelAnnouncement={handlePublishChannelAnnouncement}
              onTestPurchaseNotification={handleTestPurchaseNotification}
              onSaveBotSettings={handleSaveBotSettings}
              onVerifyBotAdmin={handleVerifyBotAdmin}
              onStartUpdateCycle={handleStartUpdateCycle}
              onStopUpdateCycle={handleStopUpdateCycle}
              onNavigateHome={() => setSection('home')}
              onOpenBotDesign={() => setSection('bot_design')}
            />
          )}

          {section === 'broadcast' && botStudio && (
            <BotBroadcastSection
              audienceCounts={botStudio.audienceCounts}
              jobs={broadcastJobs}
              loadingJobs={loadingBroadcasts}
              onRefreshJobs={loadBroadcastJobs}
              onSendTest={handleSendBroadcastTest}
              onStartBroadcast={handleStartBroadcast}
              onCancelBroadcast={handleCancelBroadcast}
              onNavigateHome={() => setSection('home')}
            />
          )}

          {(section === 'bot_design' || section === 'bot_settings' || section === 'broadcast') &&
            !botStudio && (
              <div className="ssoma-card p-8 text-center">
                <p className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Telegram Bot Studio is loading...
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Fetching live configuration, destinations, and subscriber audiences from SSoma backend.
                </p>
                <button
                  type="button"
                  onClick={() => void loadBotStudio()}
                  className="ssoma-btn-primary mt-4 !py-2 !text-xs"
                >
                  Retry Loading Studio
                </button>
              </div>
            )}

          {section === 'payment_methods' && (
            <AdminPaymentsSection
              payments={payments}
              overview={overview}
              paymentStatusFilter={paymentStatusFilter}
              paymentMethodFilter={paymentMethodFilter}
              paymentSearch={paymentSearch}
              onStatusFilterChange={(next) => {
                setPaymentStatusFilter(next);
                void loadPayments(next, paymentMethodFilter, paymentSearch);
              }}
              onMethodFilterChange={(next) => {
                setPaymentMethodFilter(next);
                void loadPayments(paymentStatusFilter, next, paymentSearch);
              }}
              onSearchChange={setPaymentSearch}
              onSearchSubmit={() =>
                void loadPayments(paymentStatusFilter, paymentMethodFilter, paymentSearch)
              }
              onRequestPaymentDecision={(paymentCode, decision) => {
                setModalNote('');
                setPendingModal({ kind: 'payment_decision', paymentCode, decision });
              }}
              onVerifySifaloAdmin={(code) => void handleVerifySifaloAdmin(code)}
              onNavigateTransactions={() => setSection('transactions')}
              onNavigateSettings={() => setSection('settings')}
              onNavigateHome={() => setSection('home')}
            />
          )}

          {section === 'wallets' && (
            <AdminWalletSection
              myRole={myRole}
              getToken={getToken}
              onNavigateHome={() => setSection('home')}
              onSuccessToast={(msg) => flashNotice('success', msg)}
              onErrorToast={(msg) => flashNotice('error', msg)}
            />
          )}

          {section === 'transactions' && (
            <AdminTransactionsSection
              transactions={transactions}
              onNavigateHome={() => setSection('home')}
            />
          )}

          {(section === 'notifications' || section === 'audit_logs') && (
            <AdminNotificationsAuditSection
              mode={section}
              alerts={alerts}
              auditLogs={auditLogs}
              onNavigateHome={() => setSection('home')}
            />
          )}

          {section === 'settings' && (
            <AdminSettingsSection
              myRole={myRole}
              settingsForm={settingsForm}
              onSettingsChange={setSettingsForm}
              onSaveSettings={handleSaveSettings}
              enrollTgId={enrollTgId}
              onEnrollTgIdChange={setEnrollTgId}
              enrollTokenResult={enrollTokenResult}
              onIssueAdminEnrollToken={handleIssueAdminEnrollToken}
              onNavigateHome={() => setSection('home')}
            />
          )}
        </>
      )}

      {/* Product Create / Edit Dialog */}
      <AdminProductEditorModal
        open={productModalOpen}
        editingProductId={editingProductId}
        form={productForm}
        categories={categories}
        saving={savingProduct}
        onUploadImage={handleUploadProductImage}
        onChange={setProductForm}
        onSubmit={handleSaveProduct}
        onClose={() => setProductModalOpen(false)}
      />

      {/* Admin Order Recovery, Payment Verification & Fulfillment History Drawer */}
      <AdminOrderHistoryInspectorModal
        orderCode={orderDetailCode}
        detail={orderDetail}
        historyData={orderHistoryData}
        loading={loadingOrderDetail}
        retryingNotification={retryingNotification}
        onClose={() => {
          setOrderDetailCode(null);
          setOrderDetail(null);
          setOrderHistoryData(null);
        }}
        onRefresh={() => {
          if (orderDetailCode) void openOrderDetail(orderDetailCode);
        }}
        onOpenManualFulfill={(ord) => setManualFulfillTarget(ord)}
        onEscalateManualReview={(code) => void handleEscalateManualReview(code)}
        onRetrySupplier={(code) => void handleRetrySupplierDirect(code)}
        onOpenRefund={(ord) => setRefundOrderTarget(ord)}
        onUnlockPayment={(code) => {
          setModalNote('');
          setPendingModal({ kind: 'order_action', orderCode: code, action: 'REOPEN_PAYMENT' });
        }}
        onRetryNotification={(code) => void handleRetryOrderNotification(code)}
      />

      {/* Admin Manual Fulfillment Modal */}
      <AdminManualFulfillModal
        open={Boolean(manualFulfillTarget)}
        order={manualFulfillTarget}
        busy={manualFulfillBusy}
        onClose={() => {
          if (!manualFulfillBusy) setManualFulfillTarget(null);
        }}
        onSubmit={handleManualFulfillSubmit}
      />

      {/* Admin Refund Customer Modal */}
      <AdminOrderRefundModal
        open={Boolean(refundOrderTarget)}
        order={refundOrderTarget}
        busy={refundOrderBusy}
        onClose={() => {
          if (!refundOrderBusy) setRefundOrderTarget(null);
        }}
        onSubmit={handleRefundOrderSubmit}
      />

      {/* Unified Confirmation & Review Dialog */}
      {modalConfig && (
        <ActionModal
          open={Boolean(pendingModal)}
          title={modalConfig.title}
          description={modalConfig.description}
          confirmLabel={modalConfig.confirmLabel}
          tone={modalConfig.tone}
          inputLabel={modalConfig.inputLabel}
          inputValue={modalNote}
          inputPlaceholder={modalConfig.inputPlaceholder}
          onInputChange={modalConfig.inputLabel ? setModalNote : undefined}
          busy={modalBusy}
          onClose={() => {
            if (!modalBusy) {
              setPendingModal(null);
              setModalNote('');
            }
          }}
          onConfirm={() => void handleConfirmActionModal()}
        />
      )}
    </DashboardShell>
  );
}
