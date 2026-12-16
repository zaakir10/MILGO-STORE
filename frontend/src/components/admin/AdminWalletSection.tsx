'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  DollarSign,
  ExternalLink,
  Eye,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  Unlock,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  ActionModal,
  EmptyStateCard,
  PageHeader,
  PulseStatCard,
  UnderlineTabs,
} from '@/components/dashboard/DashboardPrimitives';
import type { AccountRole } from '@/components/admin/types';
import {
  apiFetch,
  ApiClientError,
  type AdminWalletDepositDiagnosticsResponse,
  type Paged,
  type TopUpPaymentMethodId,
  type WalletDepositItem,
  type WalletSummary,
  type WalletTransactionItem,
  type WalletTransactionType,
} from '@/lib/api';
import {
  formatDateTime,
  formatUsd,
  orderStatusBadge,
  paymentMethodLabel,
  paymentStatusBadge,
  toneClasses,
  walletTxTypeBadge,
} from '@/lib/format';

export interface AdminWalletCustomerRow extends WalletSummary {
  customer: {
    clerkUserId: string;
    email: string | null;
    fullName: string | null;
    phone: string | null;
    telegramUserId: number | null;
    telegramUsername: string | null;
    role: string;
  };
}

export interface AdminWalletsListResponse extends Paged<AdminWalletCustomerRow> {
  summary: {
    totalWallets: number;
    totalAvailableMinor: number;
    totalDepositedMinor: number;
    totalSpentMinor: number;
    totalRefundedMinor: number;
    frozenCount: number;
    pendingDepositsCount: number;
    pendingDepositsMinor: number;
    reviewDepositsCount: number;
  };
}

export interface AdminWalletDepositRow extends WalletDepositItem {
  providerSid?: string | null;
  sifaloPaymentType?: string | null;
  providerResponseCode?: string | null;
  providerResponseMessage?: string | null;
  customer: {
    clerkUserId: string;
    email: string | null;
    fullName: string | null;
    phone: string | null;
    telegramUserId: number | null;
    telegramUsername: string | null;
  } | null;
}

export interface AdminWalletTxRow extends WalletTransactionItem {
  customer?: {
    clerkUserId: string;
    email: string | null;
    fullName: string | null;
  } | null;
}

export interface AdminCustomerWalletDetailResponse {
  customer: {
    clerkUserId: string;
    email: string | null;
    fullName: string | null;
    phone: string | null;
    telegramUserId: number | null;
    telegramUsername: string | null;
    role: string;
    isActive?: boolean;
  };
  wallet: WalletSummary;
  deposits?: WalletDepositItem[];
  transactions?: WalletTransactionItem[];
  recentDeposits?: WalletDepositItem[];
  recentTransactions?: WalletTransactionItem[];
  walletOrders: Array<{
    orderCode: string;
    productName: string;
    quantity: number;
    amount: number;
    status: string;
    failureReason?: string | null;
    createdAt?: string;
  }>;
}

interface AdminWalletSectionProps {
  myRole: AccountRole | null;
  getToken: () => Promise<string | null>;
  onNavigateHome: () => void;
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
}

type WalletTab = 'wallets' | 'deposits' | 'transactions';

export function AdminWalletSection({
  myRole,
  getToken,
  onNavigateHome,
  onSuccessToast,
  onErrorToast,
}: AdminWalletSectionProps) {
  const isSuperAdmin = myRole === 'SUPER_ADMIN';

  const [activeTab, setActiveTab] = useState<WalletTab>('deposits');
  const [loading, setLoading] = useState(false);

  const [walletsData, setWalletsData] = useState<AdminWalletsListResponse | null>(null);
  const [walletSearch, setWalletSearch] = useState('');

  const [deposits, setDeposits] = useState<AdminWalletDepositRow[]>([]);
  const [depositStatusFilter, setDepositStatusFilter] = useState<string>('ALL');
  const [depositMethodFilter, setDepositMethodFilter] = useState<string>('ALL');
  const [depositSearch, setDepositSearch] = useState('');

  const [transactions, setTransactions] = useState<AdminWalletTxRow[]>([]);
  const [txTypeFilter, setTxTypeFilter] = useState<string>('ALL');
  const [txSearch, setTxSearch] = useState('');

  // Pending Approve/Reject deposit modal
  const [depositDecisionModal, setDepositDecisionModal] = useState<{
    depositCode: string;
    amount: number;
    method: TopUpPaymentMethodId;
    customerLabel: string;
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [verifyingDepositCode, setVerifyingDepositCode] = useState<string | null>(null);
  const [reconcilingSifalo, setReconcilingSifalo] = useState(false);

  // Sifalo Payment & Verification Diagnostics Modal
  const [diagDepositCode, setDiagDepositCode] = useState<string | null>(null);
  const [diagData, setDiagData] = useState<AdminWalletDepositDiagnosticsResponse | null>(null);
  const [loadingDiag, setLoadingDiag] = useState(false);

  // Customer Wallet Detail Drawer
  const [detailUserClerkId, setDetailUserClerkId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<AdminCustomerWalletDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // SUPER_ADMIN balance adjustment form inside detail drawer
  const [adjustDirection, setAdjustDirection] = useState<'CREDIT' | 'DEBIT'>('CREDIT');
  const [adjustAmountUsd, setAdjustAmountUsd] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [submittingAdjust, setSubmittingAdjust] = useState(false);
  const adjustKeyRef = useRef<string | null>(null);

  // SUPER_ADMIN freeze modal / state
  const [freezeReason, setFreezeReason] = useState('');
  const [submittingFreeze, setSubmittingFreeze] = useState(false);

  const loadWallets = useCallback(
    async (search = walletSearch) => {
      const token = await getToken();
      if (!token) return;
      const qs = new URLSearchParams({ limit: '40' });
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiFetch<AdminWalletsListResponse>(`/admin/wallets?${qs.toString()}`, {
        token,
        cache: 'no-store',
      });
      setWalletsData(res);
    },
    [getToken, walletSearch],
  );

  const loadDeposits = useCallback(
    async (status = depositStatusFilter, method = depositMethodFilter, search = depositSearch) => {
      const token = await getToken();
      if (!token) return;
      const qs = new URLSearchParams({ limit: '50' });
      if (status !== 'ALL') qs.set('status', status);
      if (method !== 'ALL') qs.set('method', method);
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiFetch<Paged<AdminWalletDepositRow>>(
        `/admin/wallets/deposits?${qs.toString()}`,
        { token, cache: 'no-store' },
      );
      setDeposits(res.items ?? []);
    },
    [getToken, depositStatusFilter, depositMethodFilter, depositSearch],
  );

  const loadTransactions = useCallback(
    async (type = txTypeFilter, search = txSearch) => {
      const token = await getToken();
      if (!token) return;
      const qs = new URLSearchParams({ limit: '60' });
      if (type !== 'ALL') qs.set('type', type);
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiFetch<Paged<AdminWalletTxRow>>(
        `/admin/wallets/transactions?${qs.toString()}`,
        { token, cache: 'no-store' },
      );
      setTransactions(res.items ?? []);
    },
    [getToken, txTypeFilter, txSearch],
  );

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      await Promise.all([loadWallets(), loadDeposits(), loadTransactions()]);
    } catch (err) {
      onErrorToast(
        err instanceof ApiClientError ? err.message : 'Unable to refresh wallet operations data.',
      );
    } finally {
      setLoading(false);
    }
  }, [loadWallets, loadDeposits, loadTransactions, onErrorToast]);

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openWalletDetail = useCallback(
    async (userClerkId: string) => {
      setDetailUserClerkId(userClerkId);
      setDetailData(null);
      setLoadingDetail(true);
      adjustKeyRef.current = null;
      setAdjustAmountUsd('');
      setAdjustReason('');
      setFreezeReason('');
      try {
        const token = await getToken();
        if (!token) return;
        const data = await apiFetch<AdminCustomerWalletDetailResponse>(
          `/admin/wallets/${encodeURIComponent(userClerkId)}`,
          { token, cache: 'no-store' },
        );
        setDetailData(data);
        setFreezeReason(data.wallet.frozenReason || '');
      } catch (err) {
        onErrorToast(
          err instanceof ApiClientError ? err.message : 'Failed to load customer wallet details.',
        );
        setDetailUserClerkId(null);
      } finally {
        setLoadingDetail(false);
      }
    },
    [getToken, onErrorToast],
  );

  async function handleConfirmDepositDecision() {
    if (!depositDecisionModal || submittingReview) return;
    setSubmittingReview(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired');

      await apiFetch(
        `/admin/wallets/deposits/${encodeURIComponent(depositDecisionModal.depositCode)}/review`,
        {
          method: 'POST',
          token,
          body: {
            decision: depositDecisionModal.decision,
            ...(reviewNote.trim() ? { reviewNote: reviewNote.trim() } : {}),
          },
        },
      );

      onSuccessToast(
        depositDecisionModal.decision === 'APPROVE'
          ? `Deposit ${depositDecisionModal.depositCode} approved and credited to customer wallet.`
          : `Deposit ${depositDecisionModal.depositCode} rejected.`,
      );
      setDepositDecisionModal(null);
      setReviewNote('');
      await refreshAll();
      if (detailUserClerkId) {
        await openWalletDetail(detailUserClerkId);
      }
    } catch (err) {
      onErrorToast(
        err instanceof ApiClientError ? err.message : 'Failed to review wallet deposit.',
      );
    } finally {
      setSubmittingReview(false);
    }
  }

  const openDepositDiagnostics = useCallback(
    async (depositCode: string) => {
      setDiagDepositCode(depositCode);
      setDiagData(null);
      setLoadingDiag(true);
      try {
        const token = await getToken();
        if (!token) return;
        const data = await apiFetch<AdminWalletDepositDiagnosticsResponse>(
          `/admin/wallets/deposits/${encodeURIComponent(depositCode)}/diagnostics`,
          { token, cache: 'no-store' },
        );
        setDiagData(data);
      } catch (err) {
        onErrorToast(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load Sifalo Pay deposit diagnostics.',
        );
        setDiagDepositCode(null);
      } finally {
        setLoadingDiag(false);
      }
    },
    [getToken, onErrorToast],
  );

  async function handleAdminVerifySifaloDeposit(dep: {
    depositId?: string;
    depositCode: string;
    sifaloSid?: string | null;
    providerSid?: string | null;
  }) {
    const depRef = dep.depositId || dep.depositCode;
    if (verifyingDepositCode || !depRef) return;
    setVerifyingDepositCode(depRef);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired');
      const knownSid = dep.sifaloSid || dep.providerSid;
      const res = await apiFetch<{
        status: string;
        providerCode?: string;
        providerMessage?: string;
        deposit?: { sifaloSid?: string | null };
        payment?: { providerSid?: string | null };
      }>(`/admin/wallets/deposits/${encodeURIComponent(depRef)}/verify-sifalo`, {
        method: 'POST',
        token,
        body: knownSid ? { sid: knownSid } : {},
      });
      if (res.status === 'COMPLETED') {
        const verifiedSid =
          res.deposit?.sifaloSid || res.payment?.providerSid || knownSid || depRef;
        onSuccessToast(
          `Sifalo Pay deposit ${depRef} verified (${verifiedSid}) and credited to customer wallet.`,
        );
      } else {
        onSuccessToast(
          `Sifalo status for ${depRef}: ${res.status}${res.providerMessage ? ` — ${res.providerMessage}` : ''}`,
        );
      }
      await refreshAll();
      if (detailUserClerkId) {
        await openWalletDetail(detailUserClerkId);
      }
      if (diagDepositCode === depRef) {
        await openDepositDiagnostics(depRef);
      }
    } catch (err) {
      onErrorToast(
        err instanceof ApiClientError ? err.message : 'Unable to verify Sifalo Pay deposit.',
      );
    } finally {
      setVerifyingDepositCode(null);
    }
  }

  async function handleAdminReconcileSifaloDeposits() {
    if (reconcilingSifalo) return;
    setReconcilingSifalo(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired');
      const res = await apiFetch<{
        checkedCount: number;
        creditedCount: number;
      }>('/admin/wallets/deposits/reconcile', {
        method: 'POST',
        token,
        timeoutMs: 45_000,
        body: { limit: 50 },
      });
      onSuccessToast(
        `Reconciled ${res.checkedCount} Sifalo Pay deposit(s) — ${res.creditedCount} newly credited.`,
      );
      await refreshAll();
      if (detailUserClerkId) {
        await openWalletDetail(detailUserClerkId);
      }
    } catch (err) {
      onErrorToast(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to reconcile Sifalo Pay wallet deposits.',
      );
    } finally {
      setReconcilingSifalo(false);
    }
  }

  async function handleAdminAdjustBalance(e: React.FormEvent) {
    e.preventDefault();
    if (!detailData || !isSuperAdmin || submittingAdjust) return;

    const parsedUsd = Number(adjustAmountUsd);
    if (!Number.isFinite(parsedUsd) || parsedUsd <= 0) {
      onErrorToast('Enter a valid positive USD adjustment amount.');
      return;
    }
    if (adjustReason.trim().length < 5) {
      onErrorToast('Audit reason must be at least 5 characters.');
      return;
    }

    setSubmittingAdjust(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired');
      if (!adjustKeyRef.current) {
        adjustKeyRef.current = `adj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      }
      await apiFetch(
        `/admin/wallets/${encodeURIComponent(detailData.customer.clerkUserId)}/adjust`,
        {
          method: 'POST',
          token,
          body: {
            direction: adjustDirection,
            amountUsd: parsedUsd,
            reason: adjustReason.trim(),
            idempotencyKey: adjustKeyRef.current,
          },
        },
      );
      adjustKeyRef.current = null;
      setAdjustAmountUsd('');
      setAdjustReason('');
      onSuccessToast(
        `Wallet ${adjustDirection === 'CREDIT' ? 'credited' : 'debited'} by $${parsedUsd.toFixed(2)} USD.`,
      );
      await Promise.all([openWalletDetail(detailData.customer.clerkUserId), refreshAll()]);
    } catch (err) {
      if (err instanceof ApiClientError && err.status < 500) {
        adjustKeyRef.current = null;
      }
      onErrorToast(
        err instanceof ApiClientError ? err.message : 'Unable to execute wallet adjustment.',
      );
    } finally {
      setSubmittingAdjust(false);
    }
  }

  async function handleToggleFreeze(targetFrozen: boolean) {
    if (!detailData || !isSuperAdmin || submittingFreeze) return;
    setSubmittingFreeze(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired');
      await apiFetch(
        `/admin/wallets/${encodeURIComponent(detailData.customer.clerkUserId)}/freeze`,
        {
          method: 'PATCH',
          token,
          body: {
            isFrozen: targetFrozen,
            ...(freezeReason.trim() ? { reason: freezeReason.trim() } : {}),
          },
        },
      );
      onSuccessToast(
        targetFrozen
          ? 'Customer wallet frozen successfully.'
          : 'Customer wallet unfrozen and re-enabled.',
      );
      await Promise.all([openWalletDetail(detailData.customer.clerkUserId), refreshAll()]);
    } catch (err) {
      onErrorToast(
        err instanceof ApiClientError ? err.message : 'Unable to update wallet freeze state.',
      );
    } finally {
      setSubmittingFreeze(false);
    }
  }

  const summary = walletsData?.summary;

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[{ label: 'Overview', onClick: onNavigateHome }, { label: 'Customer Wallets' }]}
        title="Customer Wallet Management"
        subtitle="Audit internal USD balances, verify manual top-up deposits, inspect immutable ledger history, and manage wallet controls."
        badge={
          summary?.reviewDepositsCount
            ? {
                label: `${summary.reviewDepositsCount} awaiting review`,
                tone: 'amber',
              }
            : { label: 'Atomic Ledger', tone: 'purple' }
        }
        actions={
          <button
            type="button"
            disabled={loading}
            onClick={() => void refreshAll()}
            className="ssoma-btn-outline !py-2 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        }
      />

      {/* Top KPI Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <PulseStatCard
          label="Customer Wallet Float"
          value={formatUsd(summary?.totalAvailableMinor ?? 0)}
          sublabel={`${summary?.totalWallets ?? 0} total wallets (${summary?.frozenCount ?? 0} frozen)`}
          accent="purple"
          icon={Wallet}
          onClick={() => setActiveTab('wallets')}
        />
        <PulseStatCard
          label="Pending / Review Deposits"
          value={summary?.pendingDepositsCount ?? 0}
          sublabel={`${formatUsd(summary?.pendingDepositsMinor ?? 0)} total · ${summary?.reviewDepositsCount ?? 0} proof submitted`}
          accent="amber"
          tinted={(summary?.reviewDepositsCount ?? 0) > 0}
          icon={Clock}
          onClick={() => setActiveTab('deposits')}
        />
        <PulseStatCard
          label="Cumulative Deposits"
          value={formatUsd(summary?.totalDepositedMinor ?? 0)}
          sublabel="Verified & credited top-ups"
          accent="emerald"
          icon={ArrowDownLeft}
        />
        <PulseStatCard
          label="Wallet Spend & Refunds"
          value={formatUsd(summary?.totalSpentMinor ?? 0)}
          sublabel={`Refunded: ${formatUsd(summary?.totalRefundedMinor ?? 0)}`}
          accent="sky"
          icon={DollarSign}
          onClick={() => setActiveTab('transactions')}
        />
      </div>

      <UnderlineTabs
        tabs={[
          {
            id: 'deposits',
            label: 'Deposit Queue',
            count: summary?.pendingDepositsCount ?? undefined,
          },
          {
            id: 'wallets',
            label: 'Customer Wallets',
            count: summary?.totalWallets ?? undefined,
          },
          { id: 'transactions', label: 'Transaction Ledger' },
        ]}
        activeId={activeTab}
        onChange={(id) => setActiveTab(id as WalletTab)}
      />

      {/* TAB 1: DEPOSIT APPROVAL QUEUE */}
      {activeTab === 'deposits' && (
        <div className="space-y-4">
          <div className="ssoma-dash-card flex flex-wrap items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-[#273449] dark:bg-[#111827]">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={depositSearch}
                onChange={(e) => setDepositSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadDeposits(depositStatusFilter, depositMethodFilter, depositSearch);
                }}
                placeholder="Search deposit ref, Sifalo SID, payment code, TxHash, customer..."
                className="ssoma-input pl-9"
              />
            </div>

            <select
              value={depositStatusFilter}
              onChange={(e) => {
                setDepositStatusFilter(e.target.value);
                void loadDeposits(e.target.value, depositMethodFilter, depositSearch);
              }}
              className="ssoma-input w-auto min-w-[140px]"
            >
              <option value="ALL">All Statuses</option>
              <option value="REVIEW">Awaiting Review</option>
              <option value="PENDING">Pending</option>
              <option value="PROCESSING">Processing</option>
              <option value="COMPLETED">Completed</option>
              <option value="FAILED">Failed / Rejected</option>
              <option value="CANCELLED">Cancelled</option>
            </select>

            <select
              value={depositMethodFilter}
              onChange={(e) => {
                setDepositMethodFilter(e.target.value);
                void loadDeposits(depositStatusFilter, e.target.value, depositSearch);
              }}
              className="ssoma-input w-auto min-w-[140px]"
            >
              <option value="ALL">All Methods</option>
              <option value="EVC_PLUS">Manual EVC</option>
              <option value="SIFALO_PAY">Sifalo Pay</option>
              <option value="BINANCE">Binance</option>
            </select>

            <button
              type="button"
              onClick={() => void loadDeposits(depositStatusFilter, depositMethodFilter, depositSearch)}
              className="ssoma-btn-primary !py-2 !text-xs"
            >
              Apply
            </button>

            <div className="flex w-full flex-wrap items-center gap-2 border-t border-[#E2E8F0] pt-3 text-[11px] dark:border-[#273449]">
              <span className="font-semibold text-slate-500">Quick Filters:</span>
              <button
                type="button"
                onClick={() => {
                  setDepositStatusFilter('REVIEW');
                  setDepositMethodFilter('ALL');
                  void loadDeposits('REVIEW', 'ALL', depositSearch);
                }}
                className={`rounded-lg border px-2.5 py-1 font-semibold transition-colors ${
                  depositStatusFilter === 'REVIEW'
                    ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA] dark:border-[#818CF8] dark:bg-[#4F46E5]/20 dark:text-[#A5B4FC]'
                    : 'border-[#E2E8F0] text-slate-600 hover:bg-slate-50 dark:border-[#273449] dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                Manual Review Queue
              </button>
              <button
                type="button"
                onClick={() => {
                  setDepositStatusFilter('FAILED');
                  setDepositMethodFilter('ALL');
                  void loadDeposits('FAILED', 'ALL', depositSearch);
                }}
                className={`rounded-lg border px-2.5 py-1 font-semibold transition-colors ${
                  depositStatusFilter === 'FAILED'
                    ? 'border-red-500 bg-red-50 text-red-700 dark:border-red-700 dark:bg-red-950/50 dark:text-red-300'
                    : 'border-[#E2E8F0] text-slate-600 hover:bg-slate-50 dark:border-[#273449] dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                Failed Transactions
              </button>
              <button
                type="button"
                onClick={() => {
                  setDepositStatusFilter('ALL');
                  setDepositMethodFilter('SIFALO_PAY');
                  void loadDeposits('ALL', 'SIFALO_PAY', depositSearch);
                }}
                className={`rounded-lg border px-2.5 py-1 font-semibold transition-colors ${
                  depositMethodFilter === 'SIFALO_PAY'
                    ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA] dark:border-[#818CF8] dark:bg-[#4F46E5]/20 dark:text-[#A5B4FC]'
                    : 'border-[#E2E8F0] text-slate-600 hover:bg-slate-50 dark:border-[#273449] dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                Sifalo Pay Only
              </button>
              <button
                type="button"
                disabled={reconcilingSifalo}
                onClick={() => void handleAdminReconcileSifaloDeposits()}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-[#4F46E5]/30 bg-[#EEF2FF] px-2.5 py-1 font-semibold text-[#4338CA] hover:bg-[#E0E7FF] disabled:opacity-50 dark:border-[#818CF8]/30 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {reconcilingSifalo ? 'Reconciling Sifalo...' : 'Reconcile Sifalo Deposits'}
              </button>
            </div>
          </div>

          {deposits.length === 0 ? (
            <EmptyStateCard
              icon={Wallet}
              title="No Wallet Deposits Match Filter"
              description="Customer top-ups initiated via Sifalo Pay, Binance, or Manual EVC appear here with their verification proof."
            />
          ) : (
            <div className="ssoma-dash-card overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white dark:border-[#273449] dark:bg-[#111827]">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-[#273449] dark:bg-[#0B1120] dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Deposit &amp; Customer</th>
                      <th className="px-4 py-3">Method &amp; Channel</th>
                      <th className="px-4 py-3">Amount</th>
                      <th className="px-4 py-3">Proof / Sifalo Reference</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#273449]">
                    {deposits.map((dep) => {
                      const depRef = dep.depositId || dep.depositCode;
                      const depStatus = dep.paymentStatus || dep.status;
                      const depMethod = dep.paymentProvider || dep.method;
                      const depSid = dep.sifaloSid || dep.providerSid;
                      const depTxRef = dep.transactionReference || dep.providerReference;
                      const badge = paymentStatusBadge(depStatus);
                      const customerLabel =
                        dep.customer?.fullName ||
                        dep.customer?.email ||
                        dep.customer?.telegramUsername ||
                        dep.userId ||
                        dep.userClerkId;
                      const canReview = ['PENDING', 'PROCESSING', 'REVIEW'].includes(depStatus);
                      return (
                        <tr
                          key={depRef}
                          className="hover:bg-[#F8FAFC]/80 dark:hover:bg-[#1E293B]/40"
                        >
                          <td className="px-4 py-3.5 align-top">
                            <p className="font-mono font-bold text-[#0F172A] dark:text-white">
                              {depRef}
                            </p>
                            <p className="mt-0.5 font-medium text-slate-700 dark:text-slate-200">
                              {customerLabel}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              {formatDateTime(dep.createdAt)}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 align-top">
                            <span className="font-semibold text-[#0F172A] dark:text-slate-200">
                              {paymentMethodLabel(depMethod, dep.sifaloPaymentType || dep.sifaloGateway)}
                            </span>
                            <span className="mt-0.5 block font-mono text-[11px] text-slate-500">
                              {dep.paymentCode && dep.paymentCode !== depRef
                                ? dep.paymentCode
                                : 'Dedicated Deposit'}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 align-top font-bold tabular-nums text-[#0F172A] dark:text-white">
                            {formatUsd(dep.amount, dep.currency)}
                          </td>
                          <td className="max-w-xs px-4 py-3.5 align-top">
                            {depSid && (
                              <p className="break-all font-mono text-[11px] font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                                SID: {depSid}
                              </p>
                            )}
                            {depTxRef && depTxRef !== depSid && (
                              <p className="mt-0.5 break-all font-mono text-[11px] text-slate-600 dark:text-slate-300">
                                Provider Ref: {depTxRef}
                              </p>
                            )}
                            {dep.customerClaim?.reference || dep.customerClaim?.txHash ? (
                              <p className="mt-0.5 break-all font-mono text-[11px] text-[#4F46E5] dark:text-[#818CF8]">
                                {dep.customerClaim.reference || dep.customerClaim.txHash}
                              </p>
                            ) : !depSid && !depTxRef ? (
                              <p className="text-[11px] text-slate-400">
                                {depMethod === 'SIFALO_PAY'
                                  ? 'Awaiting Sifalo Pay callback'
                                  : 'No ref submitted'}
                              </p>
                            ) : null}
                            {(dep.providerResponseCode || dep.providerResponseMessage) && (
                              <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                                {dep.providerResponseCode ? `[Code ${dep.providerResponseCode}] ` : ''}
                                {dep.providerResponseMessage}
                              </p>
                            )}
                            {dep.customerClaim?.payerPhone && (
                              <p className="mt-0.5 text-[11px] text-slate-500">
                                Phone: {dep.customerClaim.payerPhone}
                              </p>
                            )}
                            {dep.customerClaim?.proofNote && (
                              <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                                {dep.customerClaim.proofNote}
                              </p>
                            )}
                            {dep.customerClaim?.proofUrl && (
                              <a
                                href={dep.customerClaim.proofUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
                              >
                                View Proof <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                            {dep.reviewNote && (
                              <p className="mt-1 text-[11px] italic text-slate-500">
                                Note: {dep.reviewNote}
                              </p>
                            )}
                            {depMethod === 'SIFALO_PAY' && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono dark:bg-slate-800">
                                  Verify checks: {dep.verificationAttempts ?? 0}
                                </span>
                                {dep.lastHttpStatus && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono dark:bg-slate-800">
                                    HTTP {dep.lastHttpStatus}
                                  </span>
                                )}
                                {dep.lastWebhookAt && (
                                  <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                                    Webhook delivered
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3.5 align-top">
                            <span
                              className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${toneClasses(
                                badge.tone,
                              )}`}
                            >
                              {badge.label}
                            </span>
                            {dep.verificationSource && (
                              <p className="mt-1 text-[10px] text-slate-400">
                                via {dep.verificationSource}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3.5 align-top text-right">
                            <div className="flex flex-wrap justify-end gap-1.5">
                              {depMethod === 'SIFALO_PAY' &&
                                ['PENDING', 'PROCESSING', 'FAILED'].includes(depStatus) && (
                                  <button
                                    type="button"
                                    disabled={verifyingDepositCode === depRef}
                                    onClick={() => void handleAdminVerifySifaloDeposit(dep)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-[#4F46E5]/30 bg-[#EEF2FF] px-2.5 py-1.5 text-[11px] font-semibold text-[#4338CA] hover:bg-[#E0E7FF] disabled:opacity-50 dark:border-[#818CF8]/30 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]"
                                  >
                                    <ShieldCheck className="h-3.5 w-3.5" />
                                    {verifyingDepositCode === depRef
                                      ? 'Verifying...'
                                      : 'Verify Sifalo'}
                                  </button>
                                )}
                              {canReview && (
                                <>
                                  {dep.method !== 'SIFALO_PAY' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReviewNote('');
                                        setDepositDecisionModal({
                                          depositCode: dep.depositCode,
                                          amount: dep.amount,
                                          method: dep.method,
                                          customerLabel,
                                          decision: 'APPROVE',
                                        });
                                      }}
                                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                      Approve
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReviewNote('');
                                      setDepositDecisionModal({
                                        depositCode: dep.depositCode,
                                        amount: dep.amount,
                                        method: dep.method,
                                        customerLabel,
                                        decision: 'REJECT',
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/40"
                                  >
                                    <XCircle className="h-3.5 w-3.5" />
                                    Reject
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => void openDepositDiagnostics(depRef)}
                                className="ssoma-btn-outline !px-2.5 !py-1.5 !text-[11px]"
                              >
                                <Activity className="h-3.5 w-3.5" />
                                Diagnostics
                              </button>
                              <button
                                type="button"
                                onClick={() => void openWalletDetail(dep.userClerkId)}
                                className="ssoma-btn-outline !px-2.5 !py-1.5 !text-[11px]"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                Wallet
                              </button>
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

      {/* TAB 2: CUSTOMER WALLETS DIRECTORY */}
      {activeTab === 'wallets' && (
        <div className="space-y-4">
          <div className="ssoma-dash-card flex flex-wrap items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-[#273449] dark:bg-[#111827]">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={walletSearch}
                onChange={(e) => setWalletSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadWallets(walletSearch);
                }}
                placeholder="Search customer by name, email, Telegram username, or Clerk ID..."
                className="ssoma-input pl-9"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadWallets(walletSearch)}
              className="ssoma-btn-primary !py-2 !text-xs"
            >
              Search Wallets
            </button>
          </div>

          {!walletsData || walletsData.items.length === 0 ? (
            <EmptyStateCard
              icon={Wallet}
              title="No Customer Wallets Found"
              description="Wallets are created automatically when customers open their Wallet page, initiate a top-up, or receive a refund."
            />
          ) : (
            <div className="ssoma-dash-card overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white dark:border-[#273449] dark:bg-[#111827]">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-[#273449] dark:bg-[#0B1120] dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Customer</th>
                      <th className="px-4 py-3">Available Balance</th>
                      <th className="px-4 py-3">Pending Deposits</th>
                      <th className="px-4 py-3">Deposited / Spent</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Manage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#273449]">
                    {walletsData.items.map((row) => (
                      <tr
                        key={row.userClerkId}
                        className="hover:bg-[#F8FAFC]/80 dark:hover:bg-[#1E293B]/40"
                      >
                        <td className="px-4 py-3.5">
                          <p className="font-semibold text-[#0F172A] dark:text-white">
                            {row.customer.fullName ||
                              row.customer.email ||
                              (row.customer.telegramUsername
                                ? `@${row.customer.telegramUsername}`
                                : row.userClerkId)}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {row.customer.email || row.userClerkId}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 font-extrabold tabular-nums text-[#4F46E5] dark:text-[#818CF8]">
                          {formatUsd(row.availableBalanceMinor)}
                        </td>
                        <td className="px-4 py-3.5 tabular-nums text-slate-600 dark:text-slate-300">
                          {row.pendingDepositsCount > 0 ? (
                            <span className="font-semibold text-[#D97706] dark:text-amber-300">
                              {formatUsd(row.pendingDepositsMinor)} ({row.pendingDepositsCount})
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-4 py-3.5 tabular-nums text-slate-600 dark:text-slate-300">
                          <span>In: {formatUsd(row.totalDepositedMinor)}</span>
                          <span className="mx-1.5 text-slate-300">/</span>
                          <span>Out: {formatUsd(row.totalSpentMinor)}</span>
                        </td>
                        <td className="px-4 py-3.5">
                          {row.isFrozen ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                              <Snowflake className="h-3 w-3" />
                              Frozen
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300">
                              Active
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => void openWalletDetail(row.userClerkId)}
                            className="ssoma-btn-outline !px-2.5 !py-1.5 !text-[11px]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Inspect
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: IMMUTABLE WALLET LEDGER */}
      {activeTab === 'transactions' && (
        <div className="space-y-4">
          <div className="ssoma-dash-card flex flex-wrap items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-[#273449] dark:bg-[#111827]">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={txSearch}
                onChange={(e) => setTxSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadTransactions(txTypeFilter, txSearch);
                }}
                placeholder="Search WTX code, order code, deposit code, reference, or customer..."
                className="ssoma-input pl-9"
              />
            </div>

            <select
              value={txTypeFilter}
              onChange={(e) => {
                setTxTypeFilter(e.target.value);
                void loadTransactions(e.target.value, txSearch);
              }}
              className="ssoma-input w-auto min-w-[160px]"
            >
              <option value="ALL">All Types</option>
              <option value="DEPOSIT">Deposit</option>
              <option value="PURCHASE">Purchase</option>
              <option value="REFUND">Refund</option>
              <option value="ADJUSTMENT_CREDIT">Admin Credit</option>
              <option value="ADJUSTMENT_DEBIT">Admin Debit</option>
            </select>

            <button
              type="button"
              onClick={() => void loadTransactions(txTypeFilter, txSearch)}
              className="ssoma-btn-primary !py-2 !text-xs"
            >
              Filter
            </button>
          </div>

          {transactions.length === 0 ? (
            <EmptyStateCard
              icon={ArrowUpRight}
              title="No Wallet Ledger Entries"
              description="Every deposit, wallet purchase, supplier failure refund, and SUPER_ADMIN adjustment is permanently recorded here."
            />
          ) : (
            <div className="ssoma-dash-card overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white dark:border-[#273449] dark:bg-[#111827]">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-[#273449] dark:bg-[#0B1120] dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Transaction &amp; Customer</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Amount</th>
                      <th className="px-4 py-3">Balance Trail</th>
                      <th className="px-4 py-3">Actor &amp; Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#273449]">
                    {transactions.map((tx) => {
                      const badge = walletTxTypeBadge(tx.type as WalletTransactionType);
                      const isCredit = tx.direction === 'CREDIT';
                      return (
                        <tr
                          key={tx.transactionCode}
                          className="hover:bg-[#F8FAFC]/80 dark:hover:bg-[#1E293B]/40"
                        >
                          <td className="px-4 py-3.5 align-top">
                            <p className="font-mono font-bold text-[#0F172A] dark:text-white">
                              {tx.transactionCode}
                            </p>
                            <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                              {tx.customer?.fullName || tx.customer?.email || tx.userClerkId}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              {formatDateTime(tx.createdAt)}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 align-top">
                            <span
                              className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${toneClasses(
                                badge.tone,
                              )}`}
                            >
                              {badge.label}
                            </span>
                            {(tx.orderCode || tx.depositCode) && (
                              <p className="mt-1 font-mono text-[11px] text-slate-500">
                                {tx.orderCode || tx.depositCode}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3.5 align-top font-bold tabular-nums">
                            <span
                              className={
                                isCredit
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-[#0F172A] dark:text-white'
                              }
                            >
                              {isCredit ? '+' : '-'}
                              {formatUsd(tx.amount, tx.currency)}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 align-top tabular-nums text-slate-500 dark:text-slate-400">
                            {formatUsd(tx.balanceBefore)} &rarr;{' '}
                            <strong className="text-[#0F172A] dark:text-slate-200">
                              {formatUsd(tx.balanceAfter)}
                            </strong>
                          </td>
                          <td className="max-w-xs px-4 py-3.5 align-top text-slate-600 dark:text-slate-300">
                            <p className="font-mono text-[11px] text-slate-400">{tx.actor}</p>
                            <p className="mt-0.5">{tx.note}</p>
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

      {/* DEPOSIT APPROVE / REJECT MODAL */}
      <ActionModal
        open={Boolean(depositDecisionModal)}
        title={
          depositDecisionModal?.decision === 'APPROVE'
            ? `Approve & Credit ${depositDecisionModal.depositCode}`
            : `Reject Deposit ${depositDecisionModal?.depositCode ?? ''}`
        }
        description={
          depositDecisionModal
            ? depositDecisionModal.decision === 'APPROVE'
              ? `This permanently marks ${depositDecisionModal.depositCode} (${paymentMethodLabel(depositDecisionModal.method)}) as verified and credits ${formatUsd(depositDecisionModal.amount)} USD to ${depositDecisionModal.customerLabel}.`
              : `This rejects ${depositDecisionModal.depositCode} for ${depositDecisionModal.customerLabel}. No funds will be credited.`
            : ''
        }
        confirmLabel={
          depositDecisionModal?.decision === 'APPROVE' ? 'Confirm Credit' : 'Reject Deposit'
        }
        tone={depositDecisionModal?.decision === 'REJECT' ? 'danger' : 'primary'}
        inputLabel="Verification / Rejection Note"
        inputValue={reviewNote}
        inputPlaceholder="e.g. Verified SMS receipt #94821 on EVC phone"
        onInputChange={setReviewNote}
        busy={submittingReview}
        onClose={() => {
          if (!submittingReview) setDepositDecisionModal(null);
        }}
        onConfirm={() => void handleConfirmDepositDecision()}
      />

      {/* CUSTOMER WALLET INSPECTOR MODAL */}
      {detailUserClerkId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-end bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Customer Wallet Inspector"
        >
          <div className="flex h-full w-full max-w-2xl flex-col overflow-y-auto border-l border-[#E2E8F0] bg-white p-6 shadow-2xl dark:border-[#273449] dark:bg-[#111827]">
            <div className="flex items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4 dark:border-[#273449]">
              <div>
                <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                  Customer Wallet Inspector
                </h2>
                <p className="mt-0.5 font-mono text-xs text-slate-500">{detailUserClerkId}</p>
              </div>
              <button
                type="button"
                onClick={() => setDetailUserClerkId(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close wallet inspector"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {loadingDetail || !detailData ? (
              <div className="py-12 text-center text-xs text-slate-500">
                Loading wallet details...
              </div>
            ) : (
              <div className="mt-5 space-y-6">
                {/* Identity & Live Balances */}
                <div className="grid grid-cols-1 gap-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#273449] dark:bg-[#0B1120] sm:grid-cols-2">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Account Holder
                    </p>
                    <p className="mt-1 text-sm font-bold text-[#0F172A] dark:text-white">
                      {detailData.customer.fullName || 'Customer Account'}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {detailData.customer.email || 'No email'}
                    </p>
                    {detailData.customer.telegramUserId && (
                      <p className="mt-0.5 text-xs text-slate-500">
                        TG: {detailData.customer.telegramUserId}{' '}
                        {detailData.customer.telegramUsername
                          ? `(@${detailData.customer.telegramUsername})`
                          : ''}
                      </p>
                    )}
                  </div>
                  <div className="sm:text-right">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Available Balance
                    </p>
                    <p className="mt-1 text-2xl font-extrabold tabular-nums text-[#4F46E5] dark:text-[#818CF8]">
                      {formatUsd(detailData.wallet.availableBalanceMinor)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Deposited: {formatUsd(detailData.wallet.totalDepositedMinor)} &middot; Pending:{' '}
                      {formatUsd(detailData.wallet.pendingDepositsMinor)} &middot; Spent:{' '}
                      {formatUsd(detailData.wallet.totalSpentMinor)} &middot; Refunded:{' '}
                      {formatUsd(detailData.wallet.totalRefundedMinor)}
                    </p>
                  </div>
                </div>

                {/* SUPER_ADMIN Governance Controls */}
                <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-[#273449]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {isSuperAdmin ? (
                        <ShieldCheck className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                      ) : (
                        <Lock className="h-4 w-4 text-amber-500" />
                      )}
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F172A] dark:text-white">
                        Super Admin Controls
                      </h3>
                    </div>
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {isSuperAdmin ? 'Authorized' : 'SUPER_ADMIN Only'}
                    </span>
                  </div>

                  {!isSuperAdmin ? (
                    <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
                      Manual balance credits/debits and wallet freeze toggles require SUPER_ADMIN
                      privileges. Regular ADMIN accounts can inspect balances and approve/reject
                      customer deposits.
                    </p>
                  ) : (
                    <div className="mt-4 space-y-5">
                      {/* Freeze / Unfreeze */}
                      <div className="flex flex-col gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-[#273449] dark:bg-[#0B1120] sm:flex-row sm:items-center">
                        <input
                          type="text"
                          value={freezeReason}
                          onChange={(e) => setFreezeReason(e.target.value)}
                          placeholder="Reason for freezing or unfreezing wallet..."
                          className="ssoma-input flex-1"
                        />
                        {detailData.wallet.isFrozen ? (
                          <button
                            type="button"
                            disabled={submittingFreeze}
                            onClick={() => void handleToggleFreeze(false)}
                            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            <Unlock className="h-3.5 w-3.5" />
                            Unfreeze Wallet
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={submittingFreeze}
                            onClick={() => void handleToggleFreeze(true)}
                            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                          >
                            <Snowflake className="h-3.5 w-3.5" />
                            Freeze Wallet
                          </button>
                        )}
                      </div>

                      {/* Manual Adjustment Form */}
                      <form onSubmit={(e) => void handleAdminAdjustBalance(e)} className="space-y-3">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div>
                            <label className="ssoma-label">Action</label>
                            <select
                              value={adjustDirection}
                              onChange={(e) =>
                                setAdjustDirection(e.target.value as 'CREDIT' | 'DEBIT')
                              }
                              className="ssoma-input"
                            >
                              <option value="CREDIT">Credit (+ USD)</option>
                              <option value="DEBIT">Debit (- USD)</option>
                            </select>
                          </div>
                          <div>
                            <label className="ssoma-label">Amount (USD)</label>
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              required
                              value={adjustAmountUsd}
                              onChange={(e) => setAdjustAmountUsd(e.target.value)}
                              placeholder="5.00"
                              className="ssoma-input"
                            />
                          </div>
                          <div>
                            <label className="ssoma-label">Mandatory Audit Reason</label>
                            <input
                              type="text"
                              minLength={5}
                              required
                              value={adjustReason}
                              onChange={(e) => setAdjustReason(e.target.value)}
                              placeholder="Min 5 chars reason"
                              className="ssoma-input"
                            />
                          </div>
                        </div>
                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={submittingAdjust}
                            className="ssoma-btn-primary !py-2 !text-xs"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />
                            {submittingAdjust
                              ? 'Applying Adjustment...'
                              : `Execute ${adjustDirection === 'CREDIT' ? 'Credit' : 'Debit'} Adjustment`}
                          </button>
                        </div>
                      </form>
                    </div>
                  )}
                </div>

                {/* Recent Wallet Orders (including failed/refunded) */}
                {(() => {
                  const inspectorOrders = detailData.walletOrders ?? [];
                  return (
                    <div>
                      <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-500">
                        Recent Wallet-Paid Orders ({inspectorOrders.length})
                      </h3>
                      {inspectorOrders.length === 0 ? (
                        <p className="text-xs text-slate-400">No wallet-paid orders yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {inspectorOrders.map((ord) => {
                            const ob = orderStatusBadge(ord.status);
                            return (
                              <div
                                key={ord.orderCode}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] p-3 text-xs dark:border-[#273449]"
                              >
                                <div>
                                  <p className="font-semibold text-[#0F172A] dark:text-white">
                                    {ord.productName} &times; {ord.quantity}
                                  </p>
                                  <p className="font-mono text-[11px] text-slate-500">
                                    {ord.orderCode} &middot; {formatDateTime(ord.createdAt)}
                                  </p>
                                  {ord.failureReason && (
                                    <p className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300">
                                      <AlertTriangle className="h-3 w-3 shrink-0" />
                                      {ord.failureReason}
                                    </p>
                                  )}
                                </div>
                                <div className="text-right">
                                  <span className="block font-bold tabular-nums text-[#0F172A] dark:text-white">
                                    {formatUsd(ord.amount)}
                                  </span>
                                  <span
                                    className={`mt-1 inline-flex rounded-md border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(
                                      ob.tone,
                                    )}`}
                                  >
                                    {ob.label}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Recent Deposits & Sifalo References */}
                {(() => {
                  const inspectorDeposits =
                    detailData.deposits ?? detailData.recentDeposits ?? [];
                  return (
                    <div>
                      <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-500">
                        Deposit Attempts ({inspectorDeposits.length})
                      </h3>
                      {inspectorDeposits.length === 0 ? (
                        <p className="text-xs text-slate-400">No deposits recorded yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {inspectorDeposits.slice(0, 10).map((dep) => {
                            const ds = paymentStatusBadge(dep.status);
                            return (
                              <div
                                key={dep.depositCode}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] p-3 text-xs dark:border-[#273449]"
                              >
                                <div>
                                  <p className="font-mono font-semibold text-[#0F172A] dark:text-white">
                                    {dep.depositCode} &middot;{' '}
                                    {paymentMethodLabel(
                                      dep.method,
                                      dep.sifaloPaymentType || dep.sifaloGateway,
                                    )}
                                  </p>
                                  <p className="text-[11px] text-slate-500">
                                    Pay: {dep.paymentCode}
                                    {dep.providerSid ? ` · SID: ${dep.providerSid}` : ''}
                                    {dep.providerResponseMessage
                                      ? ` · ${dep.providerResponseMessage}`
                                      : ''}
                                  </p>
                                </div>
                                <div className="text-right">
                                  <span className="block font-bold tabular-nums text-[#0F172A] dark:text-white">
                                    +{formatUsd(dep.amount)}
                                  </span>
                                  <span
                                    className={`mt-1 inline-flex rounded-md border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(
                                      ds.tone,
                                    )}`}
                                  >
                                    {ds.label}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Recent Ledger Entries */}
                {(() => {
                  const inspectorTxs =
                    detailData.transactions ?? detailData.recentTransactions ?? [];
                  return (
                    <div>
                      <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-500">
                        Recent Ledger Transactions ({inspectorTxs.length})
                      </h3>
                      {inspectorTxs.length === 0 ? (
                        <p className="text-xs text-slate-400">No ledger activity yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {inspectorTxs.map((tx) => {
                            const badge = walletTxTypeBadge(tx.type);
                            return (
                              <div
                                key={tx.transactionCode}
                                className="flex items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] p-3 text-xs dark:border-[#273449]"
                              >
                                <div>
                                  <span
                                    className={`inline-flex rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${toneClasses(
                                      badge.tone,
                                    )}`}
                                  >
                                    {badge.label}
                                  </span>
                                  <p className="mt-1 text-slate-700 dark:text-slate-200">{tx.note}</p>
                                  <p className="font-mono text-[10px] text-slate-400">
                                    {tx.transactionCode} &middot; {formatDateTime(tx.createdAt)}
                                  </p>
                                </div>
                                <div className="text-right tabular-nums">
                                  <span
                                    className={`font-bold ${
                                      tx.direction === 'CREDIT'
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-[#0F172A] dark:text-white'
                                    }`}
                                  >
                                    {tx.direction === 'CREDIT' ? '+' : '-'}
                                    {formatUsd(tx.amount)}
                                  </span>
                                  <p className="text-[10px] text-slate-400">
                                    Bal: {formatUsd(tx.balanceAfter)}
                                  </p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SIFALO PAYMENT & VERIFICATION DIAGNOSTICS MODAL */}
      {diagDepositCode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xl dark:border-[#273449] dark:bg-[#111827] sm:p-6">
            <div className="flex items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4 dark:border-[#273449]">
              <div>
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                  <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                    Sifalo Pay Deposit Diagnostics
                  </h2>
                </div>
                <p className="mt-0.5 font-mono text-xs text-slate-500">{diagDepositCode}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDiagDepositCode(null);
                  setDiagData(null);
                }}
                aria-label="Close diagnostics"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {loadingDiag || !diagData ? (
              <div className="space-y-3 py-10 text-center text-xs text-slate-500">
                <RefreshCw className="mx-auto h-6 w-6 animate-spin text-[#4F46E5]" />
                <p>Loading sanitized provider diagnostics, verification attempts, and webhook logs...</p>
              </div>
            ) : (
              <div className="mt-5 space-y-5 text-xs">
                {/* Root-Cause Classification Banner */}
                <div className="rounded-xl border border-[#4F46E5]/25 bg-[#EEF2FF]/70 p-4 dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/10">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-bold text-[#0F172A] dark:text-white">
                      {diagData.classification.title}
                    </p>
                    <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-[#4F46E5] dark:bg-[#0B1120] dark:text-[#818CF8]">
                      {diagData.classification.category}
                    </span>
                  </div>
                  <p className="mt-1.5 leading-relaxed text-slate-700 dark:text-slate-200">
                    {diagData.classification.summary}
                  </p>
                  <p className="mt-2 rounded-lg bg-white/80 p-2.5 text-[11px] leading-relaxed text-slate-600 dark:bg-[#0B1120]/70 dark:text-slate-300">
                    <strong className="text-[#0F172A] dark:text-white">Operator Guidance:</strong>{' '}
                    {diagData.classification.operatorGuidance}
                  </p>
                </div>

                {/* Live Re-Verify Action Bar */}
                {diagData.deposit.paymentProvider === 'SIFALO_PAY' && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-[#273449] dark:bg-[#0B1120]">
                    <div>
                      <p className="font-semibold text-[#0F172A] dark:text-white">
                        Environment: {diagData.environment.mode.toUpperCase()} &middot;{' '}
                        {diagData.deposit.isChargeInFlight
                          ? 'Active HTTP charge in-flight (120s window)'
                          : 'Idle'}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        Verify URL: {diagData.environment.verifyUrl}
                      </p>
                    </div>
                    {diagData.deposit.paymentStatus !== 'COMPLETED' && (
                      <button
                        type="button"
                        disabled={verifyingDepositCode === diagData.deposit.depositId}
                        onClick={() =>
                          void handleAdminVerifySifaloDeposit({
                            depositId: diagData.deposit.depositId,
                            depositCode: diagData.deposit.depositCode,
                            sifaloSid: diagData.deposit.sifaloSid,
                          })
                        }
                        className="ssoma-btn-primary !py-2 !text-xs"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        {verifyingDepositCode === diagData.deposit.depositId
                          ? 'Querying verify.php...'
                          : 'Live Re-Verify with Sifalo'}
                      </button>
                    )}
                  </div>
                )}

                {/* Sanitized Provider Response Grid */}
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E2E8F0] p-4 dark:border-[#273449] sm:grid-cols-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">SSOM Status</p>
                    <p className="mt-0.5 font-bold text-[#0F172A] dark:text-white">
                      {diagData.deposit.paymentStatus} (${diagData.deposit.amountUsd}{' '}
                      {diagData.deposit.currency})
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">Sifalo SID</p>
                    <p className="mt-0.5 font-mono font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                      {diagData.deposit.sifaloSid || 'Not assigned yet'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">
                      Gateway / Payment Type
                    </p>
                    <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-white">
                      {diagData.deposit.sifaloGateway || '—'} /{' '}
                      {diagData.deposit.sifaloPaymentType || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">
                      Provider Code &amp; HTTP
                    </p>
                    <p className="mt-0.5 font-mono text-[#0F172A] dark:text-slate-200">
                      Code: {diagData.deposit.providerResponseCode || '—'} &middot; HTTP:{' '}
                      {diagData.deposit.lastHttpStatus ?? '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">Masked Account</p>
                    <p className="mt-0.5 font-mono text-[#0F172A] dark:text-slate-200">
                      {diagData.deposit.maskedPayerPhone || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">
                      Verification Attempts
                    </p>
                    <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-200">
                      {diagData.deposit.verificationAttempts} check(s)
                      {diagData.deposit.lastVerifiedAt
                        ? ` · ${formatDateTime(diagData.deposit.lastVerifiedAt)}`
                        : ''}
                    </p>
                  </div>
                  <div className="sm:col-span-3">
                    <p className="text-[10px] font-bold uppercase text-slate-400">
                      Sanitized Provider Response
                    </p>
                    <p className="mt-0.5 font-mono text-slate-700 dark:text-slate-200">
                      {diagData.deposit.providerResponseMessage || 'No provider response recorded yet.'}
                    </p>
                  </div>
                </div>

                {/* Verification & Charge Timeline */}
                <div>
                  <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Gateway Charge &amp; Verification Timeline ({diagData.diagnosticEvents.length})
                  </h3>
                  {diagData.diagnosticEvents.length === 0 ? (
                    <p className="text-slate-400">
                      No live gateway/verification events recorded after diagnostics upgrade yet. Click
                      &ldquo;Live Re-Verify with Sifalo&rdquo; above to capture a fresh probe.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {diagData.diagnosticEvents.map((ev, idx) => (
                        <div
                          key={`${ev.at}-${idx}`}
                          className="rounded-xl border border-[#E2E8F0] p-3 dark:border-[#273449]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono font-bold text-[#0F172A] dark:text-white">
                              {ev.source}
                              {ev.httpStatus ? ` · HTTP ${ev.httpStatus}` : ''}
                              {ev.durationMs !== undefined && ev.durationMs !== null
                                ? ` (${ev.durationMs}ms)`
                                : ''}
                            </span>
                            <span className="text-[11px] text-slate-400">
                              {formatDateTime(ev.at)}
                            </span>
                          </div>
                          <p className="mt-1 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            Code: {ev.providerCode || '—'} &middot; Status:{' '}
                            {ev.providerStatus || '—'} &middot; SID: {ev.sid || '—'}
                            {ev.paymentType ? ` · Type: ${ev.paymentType}` : ''}
                            {ev.maskedAccount ? ` · Acct: ${ev.maskedAccount}` : ''}
                          </p>
                          {ev.message && (
                            <p className="mt-1 text-[11px] text-slate-700 dark:text-slate-200">
                              {ev.message}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Webhook Deliveries */}
                <div>
                  <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Webhook Delivery Log ({diagData.webhookDeliveries.length}) &middot;{' '}
                    {diagData.environment.webhookSecretConfigured
                      ? 'HMAC Secret Configured'
                      : 'Unsigned Mode (auto-verifies via verify.php)'}
                  </h3>
                  {diagData.webhookDeliveries.length === 0 ? (
                    <p className="text-slate-400">
                      No Sifalo Pay webhooks received for this deposit
                      {!diagData.environment.publicWebhookReachable
                        ? ' (BACKEND_PUBLIC_URL is localhost/unset; SSOM relies on direct verify.php polling).'
                        : '.'}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {diagData.webhookDeliveries.map((wh) => (
                        <div
                          key={wh.eventKey}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] p-3 dark:border-[#273449]"
                        >
                          <div>
                            <p className="font-mono font-semibold text-[#0F172A] dark:text-white">
                              {wh.eventKey}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Code: {wh.providerCode || '—'} &middot; Status:{' '}
                              {wh.providerStatus || wh.eventType || '—'} &middot;{' '}
                              {wh.signatureVerified ? 'HMAC Verified' : 'Unsigned'}
                              {wh.providerMessage ? ` · ${wh.providerMessage}` : ''}
                            </p>
                          </div>
                          <span className="text-[11px] text-slate-400">
                            {formatDateTime(wh.receivedAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
