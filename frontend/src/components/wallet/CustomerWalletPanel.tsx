'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  CheckoutPaymentSelector,
  getSelectedPaymentDisplayName,
  resolveSifaloChannelsFromConfig,
  type SifaloGatewayId,
} from '@/components/checkout/CheckoutPaymentSelector';
import { EmptyStateCard, PulseStatCard } from '@/components/dashboard/DashboardPrimitives';
import { useSsomaAuth } from '@/components/providers/AuthProvider';
import {
  apiFetch,
  ApiClientError,
  type CustomerWalletOverview,
  type PaymentMethodId,
  type PublicPlatformConfig,
  type SifaloChannelInfo,
  type TopUpPaymentMethodId,
  type WalletDepositItem,
  type WalletTransactionType,
} from '@/lib/api';
import {
  formatDateTime,
  formatUsd,
  paymentMethodLabel,
  paymentStatusBadge,
  toneClasses,
  walletTxTypeBadge,
} from '@/lib/format';

function formatCustomerSifaloMessage(raw?: string | null): string {
  const msg = (raw || '').trim();
  if (/failed to verify pin/i.test(msg)) {
    return `${msg} — Enter your 4-digit mobile-money wallet PIN (EVC Plus / ZAAD / Sahal PIN, not your SIM or bank PIN) and wait for any previous USSD popup to close. If you received a carrier debit SMS, click Verify to re-check directly with Sifalo Pay.`;
  }
  return msg || 'Payment could not be completed.';
}

function parseUsdToMinor(raw: string): number | null {
  const clean = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [whole = '0', frac = ''] = clean.split('.');
  const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents < 100 || cents > 500_000) return null;
  return cents;
}

interface TopUpInitiatedResponse {
  deposit: WalletDepositItem;
  payment: {
    paymentCode: string;
    orderCode: string;
    depositCode?: string;
    method: TopUpPaymentMethodId;
    sifaloGateway?: string;
    providerSid?: string;
    providerCheckoutUrl?: string;
    status: string;
    amount: number;
    currency: string;
  };
  instructions: {
    mode: string;
    ussdDial?: string;
    checkoutUrl?: string;
    gateway?: string;
    sid?: string;
    code?: string;
    network?: 'TRC20' | 'BEP20' | 'ERC20';
    recipientWallet?: string;
    walletConfigured?: boolean;
    amountUsd?: string;
    amountUsdt?: string;
    paymentReference?: string;
    message?: string;
    steps?: string[];
  };
}

export function CustomerWalletPanel({
  initialTopUpOpen = false,
  onWalletUpdated,
}: {
  initialTopUpOpen?: boolean;
  onWalletUpdated?: () => void;
}) {
  const { getToken } = useSsomaAuth();

  const [overview, setOverview] = useState<CustomerWalletOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<{
    kind: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Filters
  const [txTypeFilter, setTxTypeFilter] = useState<WalletTransactionType | ''>('');

  // Top-Up Modal / Drawer State
  const [topUpOpen, setTopUpOpen] = useState(initialTopUpOpen);
  const [amountInput, setAmountInput] = useState('25.00');
  const [enabledTopUpMethods, setEnabledTopUpMethods] = useState<TopUpPaymentMethodId[]>([
    'SIFALO_PAY',
    'EVC_PLUS',
    'BINANCE',
  ]);
  const [sifaloChannels, setSifaloChannels] = useState<SifaloChannelInfo[]>(() =>
    resolveSifaloChannelsFromConfig({ channels: ['WAAFI', 'EDAHAB', 'PBWALLET', 'CARD'] }),
  );
  const [sifaloConfigured, setSifaloConfigured] = useState(true);
  const [binanceMode, setBinanceMode] = useState<'BINANCE_PAY' | 'USDT_WALLET'>('USDT_WALLET');
  const [usdtNetwork, setUsdtNetwork] = useState<'TRC20' | 'BEP20' | 'ERC20'>('TRC20');
  const [selectedMethod, setSelectedMethod] = useState<TopUpPaymentMethodId>('SIFALO_PAY');
  const [sifaloGateway, setSifaloGateway] = useState<SifaloGatewayId>('waafi');
  const [payerPhone, setPayerPhone] = useState('');

  const [initiated, setInitiated] = useState<TopUpInitiatedResponse | null>(null);
  const [evcReference, setEvcReference] = useState('');
  const [txHash, setTxHash] = useState('');
  const [proofNote, setProofNote] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [sifaloPollTick, setSifaloPollTick] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const topUpAttemptKeyRef = useRef<string | null>(null);

  const loadWallet = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [walletData, cfg] = await Promise.all([
        apiFetch<CustomerWalletOverview>('/customer/wallet', { token, cache: 'no-store' }),
        apiFetch<PublicPlatformConfig>('/config').catch(() => null),
      ]);
      setOverview(walletData);
      if (cfg && cfg.enabledPaymentMethods?.length) {
        const filtered = cfg.enabledPaymentMethods.filter(
          (m): m is TopUpPaymentMethodId =>
            m === 'SIFALO_PAY' || m === 'EVC_PLUS' || m === 'BINANCE',
        );
        if (filtered.length > 0) setEnabledTopUpMethods(filtered);
        const sReady = cfg.paymentModes?.sifaloPay?.configured !== false;
        const resolved = resolveSifaloChannelsFromConfig(cfg.paymentModes?.sifaloPay);
        setSifaloConfigured(sReady);
        if (resolved.length > 0) setSifaloChannels(resolved);
        if (cfg.paymentModes?.binance) setBinanceMode(cfg.paymentModes.binance);
        if (cfg.paymentModes?.usdtNetwork) setUsdtNetwork(cfg.paymentModes.usdtNetwork);
        if (filtered.includes('SIFALO_PAY') && sReady && resolved.length > 0) {
          setSelectedMethod('SIFALO_PAY');
          setSifaloGateway(resolved[0]!.gateway);
        } else if (filtered[0]) {
          setSelectedMethod(filtered[0]);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to load wallet details.');
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    void loadWallet();
  }, [loadWallet]);

  useEffect(() => {
    if (initialTopUpOpen) setTopUpOpen(true);
  }, [initialTopUpOpen]);

  useEffect(() => {
    topUpAttemptKeyRef.current = null;
  }, [amountInput, selectedMethod, sifaloGateway]);

  function copyText(label: string, val: string) {
    void navigator.clipboard?.writeText(val);
    setCopiedKey(label);
    setTimeout(() => setCopiedKey(null), 1600);
  }

  function resetTopUpFlow() {
    topUpAttemptKeyRef.current = null;
    setSifaloPollTick(0);
    setInitiated(null);
    setEvcReference('');
    setTxHash('');
    setProofNote('');
    setProofUrl('');
    setNoticeMsg(null);
  }

  async function handleInitiateTopUp() {
    if (submitting) return;
    const minor = parseUsdToMinor(amountInput);
    if (minor === null) {
      setNoticeMsg({
        kind: 'error',
        text: 'Enter a valid USD amount between $1.00 and $5,000.00 (up to 2 decimal places).',
      });
      return;
    }

    if (selectedMethod === 'SIFALO_PAY') {
      const ch = sifaloChannels.find((c) => c.gateway === sifaloGateway);
      if (ch?.requiresAccount && !payerPhone.trim()) {
        setNoticeMsg({
          kind: 'error',
          text: `Please enter your ${ch.accountLabel || ch.name} number to initiate top-up.`,
        });
        return;
      }
    }

    setSubmitting(true);
    setNoticeMsg(null);
    if (!topUpAttemptKeyRef.current) {
      topUpAttemptKeyRef.current = `wlt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
    const initBody = {
      amountMinor: minor,
      method: selectedMethod,
      idempotencyKey: topUpAttemptKeyRef.current,
      ...(selectedMethod === 'EVC_PLUS' && payerPhone.trim()
        ? { payerPhone: payerPhone.trim() }
        : {}),
      ...(selectedMethod === 'SIFALO_PAY'
        ? {
            sifaloGateway,
            ...(sifaloGateway !== 'checkout' && payerPhone.trim()
              ? { payerPhone: payerPhone.trim() }
              : {}),
          }
        : {}),
    };
    try {
      const token = await getToken();
      if (!token) throw new Error('Please sign in to top up your wallet.');

      let res: TopUpInitiatedResponse;
      try {
        res = await apiFetch<TopUpInitiatedResponse>('/customer/wallet/topup/initiate', {
          method: 'POST',
          token,
          timeoutMs: 25_000,
          body: initBody,
        });
      } catch (initErr) {
        if (
          initErr instanceof ApiClientError &&
          (initErr.code === 'REQUEST_TIMEOUT' || initErr.code === 'NETWORK_ERROR')
        ) {
          res = await apiFetch<TopUpInitiatedResponse>('/customer/wallet/topup/initiate', {
            method: 'POST',
            token,
            timeoutMs: 25_000,
            body: initBody,
          });
        } else {
          throw initErr;
        }
      }
      setSifaloPollTick(0);
      setInitiated(res);
      if (res.payment.status === 'COMPLETED') {
        topUpAttemptKeyRef.current = null;
        setNoticeMsg({
          kind: 'success',
          text: `Deposit ${res.deposit.depositCode} confirmed! Your wallet has been credited.`,
        });
        await loadWallet();
        onWalletUpdated?.();
      } else if (res.payment.status === 'FAILED') {
        topUpAttemptKeyRef.current = null;
        setNoticeMsg({
          kind: 'error',
          text: formatCustomerSifaloMessage(res.instructions.message),
        });
        await loadWallet();
      } else {
        await loadWallet();
      }
    } catch (err) {
      const isPendingConflict =
        err instanceof ApiClientError &&
        (err.code === 'SIFALO_CHARGE_ALREADY_PENDING' ||
          err.code === 'SIFALO_PREVIOUS_STATUS_UNCERTAIN');
      if (
        err instanceof ApiClientError &&
        err.status >= 400 &&
        err.status < 500 &&
        err.status !== 408
      ) {
        topUpAttemptKeyRef.current = null;
      }
      await loadWallet().catch(() => undefined);
      setNoticeMsg({
        kind: isPendingConflict ? 'info' : 'error',
        text: err instanceof ApiClientError ? err.message : 'Unable to initialize wallet top-up.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  const handleVerifySifaloDeposit = useCallback(
    async (depositCode: string, opts?: { silent?: boolean }) => {
      if (verifying) return;
      setVerifying(true);
      if (!opts?.silent) setNoticeMsg(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Authentication expired.');
        const res = await apiFetch<{
          status: string;
          autoVerified: boolean;
          providerMessage?: string;
          deposit?: WalletDepositItem;
        }>('/customer/wallet/topup/sifalo/verify', {
          method: 'POST',
          token,
          timeoutMs: 25_000,
          body: { depositId: depositCode, depositCode },
        });
        if (res.status === 'COMPLETED') {
          topUpAttemptKeyRef.current = null;
          setNoticeMsg({
            kind: 'success',
            text: `Deposit ${depositCode} verified and credited to your SSoma wallet!`,
          });
          setInitiated(null);
          await loadWallet();
          onWalletUpdated?.();
        } else if (res.status === 'FAILED') {
          topUpAttemptKeyRef.current = null;
          setNoticeMsg({
            kind: 'error',
            text: formatCustomerSifaloMessage(res.providerMessage),
          });
          setInitiated((prev) =>
            prev ? { ...prev, payment: { ...prev.payment, status: 'FAILED' } } : prev,
          );
          await loadWallet();
        } else if (!opts?.silent) {
          setNoticeMsg({
            kind: 'info',
            text:
              res.providerMessage ||
              'Deposit is still awaiting confirmation on Sifalo Pay. Complete the prompt on your phone, then verify again.',
          });
        }
      } catch (err) {
        if (!opts?.silent) {
          const isNetworkOr503 =
            !(err instanceof ApiClientError) || err.status === 0 || err.status >= 500 || err.status === 408;
          setNoticeMsg({
            kind: isNetworkOr503 ? 'info' : 'error',
            text: isNetworkOr503
              ? 'Temporary connection issue reaching Sifalo Pay verification API. Your deposit remains active and has NOT been marked failed — please click Verify again in a few seconds.'
              : err.message,
          });
        }
      } finally {
        setVerifying(false);
      }
    },
    [getToken, loadWallet, onWalletUpdated, verifying],
  );

  // Automatic bounded polling while direct Sifalo wallet deposit is PROCESSING (up to ~3.5 minutes)
  useEffect(() => {
    if (
      !initiated ||
      initiated.payment.method !== 'SIFALO_PAY' ||
      initiated.payment.status !== 'PROCESSING' ||
      sifaloPollTick >= 40
    ) {
      return;
    }
    const delayMs = sifaloPollTick === 0 ? 8000 : 5000;
    const depRef = initiated.deposit.depositId || initiated.deposit.depositCode;
    const timer = setTimeout(() => {
      setSifaloPollTick((prev) => prev + 1);
      void handleVerifySifaloDeposit(depRef, { silent: true });
    }, delayMs);
    return () => clearTimeout(timer);
  }, [initiated, handleVerifySifaloDeposit, sifaloPollTick]);

  async function handleSubmitTopUpClaim(e: React.FormEvent) {
    e.preventDefault();
    if (!initiated || submitting) return;
    setSubmitting(true);
    setNoticeMsg(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Authentication expired.');
      const res = await apiFetch<{ status: string; autoVerified: boolean }>(
        '/customer/wallet/topup/claim',
        {
          method: 'POST',
          token,
          body: {
            depositCode: initiated.deposit.depositCode,
            ...(initiated.payment.method === 'EVC_PLUS'
              ? {
                  reference: evcReference.trim(),
                  payerPhone: payerPhone.trim() || undefined,
                }
              : {
                  txHash: txHash.trim() || undefined,
                  network: initiated.instructions.network,
                }),
            ...(proofNote.trim() ? { proofNote: proofNote.trim() } : {}),
            ...(proofUrl.trim() ? { proofUrl: proofUrl.trim() } : {}),
          },
        },
      );
      if (res.autoVerified || res.status === 'COMPLETED') {
        setNoticeMsg({
          kind: 'success',
          text: `Deposit ${initiated.deposit.depositCode} verified and credited to your wallet!`,
        });
        resetTopUpFlow();
        setTopUpOpen(false);
      } else {
        setNoticeMsg({
          kind: 'success',
          text: `Deposit ${initiated.deposit.depositCode} submitted for administrator verification. Balance credits once verified.`,
        });
        resetTopUpFlow();
        setTopUpOpen(false);
      }
      await loadWallet();
      onWalletUpdated?.();
    } catch (err) {
      setNoticeMsg({
        kind: 'error',
        text: err instanceof ApiClientError ? err.message : 'Unable to submit deposit proof.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelTopUp(depositCode: string) {
    setVerifying(true);
    setNoticeMsg(null);
    try {
      const token = await getToken();
      if (!token) return;
      await apiFetch('/customer/wallet/topup/cancel', {
        method: 'POST',
        token,
        body: { depositCode },
      });
      setInitiated(null);
      await loadWallet();
    } catch (err) {
      setNoticeMsg({
        kind: 'error',
        text: err instanceof ApiClientError ? err.message : 'Unable to cancel deposit.',
      });
    } finally {
      setVerifying(false);
    }
  }

  const filteredTransactions = useMemo(() => {
    const txs = overview?.transactions ?? [];
    if (!txTypeFilter) return txs;
    return txs.filter((t) => t.type === txTypeFilter);
  }, [overview?.transactions, txTypeFilter]);

  if (loading && !overview) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-32 rounded-2xl border border-[#E2E8F0] bg-white dark:border-[#273449] dark:bg-[#111827]" />
        <div className="h-64 rounded-2xl border border-[#E2E8F0] bg-white dark:border-[#273449] dark:bg-[#111827]" />
      </div>
    );
  }

  const wallet = overview?.wallet;
  const deposits = overview?.deposits ?? [];

  return (
    <div className="space-y-6">
      {/* Wallet Hero Card */}
      <div className="ssoma-dash-card flex flex-col justify-between gap-5 p-6 sm:flex-row sm:items-center">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              <Wallet className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                SSoma Wallet &middot; {wallet?.currency ?? 'USD'}
              </p>
              <p className="font-display text-2xl font-extrabold tabular-nums text-[#0F172A] dark:text-white sm:text-3xl">
                {formatUsd(wallet?.availableBalanceMinor ?? 0, wallet?.currency ?? 'USD')}
              </p>
            </div>
          </div>
          {wallet?.isFrozen && (
            <p className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <AlertCircle className="h-3.5 w-3.5" />
              Wallet frozen: {wallet.frozenReason || 'Contact support'}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadWallet()}
            className="ssoma-btn-outline !py-2.5 !text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <button
            type="button"
            disabled={Boolean(wallet?.isFrozen)}
            onClick={() => {
              resetTopUpFlow();
              setTopUpOpen((prev) => !prev);
            }}
            className="ssoma-btn-primary !py-2.5 !text-xs disabled:opacity-60"
          >
            <Plus className="h-4 w-4" />
            Top Up Wallet
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {noticeMsg && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            noticeMsg.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300'
              : noticeMsg.kind === 'info'
                ? 'border-[#4F46E5]/25 bg-[#EEF2FF] text-[#4338CA] dark:border-[#818CF8]/30 dark:bg-[#4F46E5]/15 dark:text-[#A5B4FC]'
                : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300'
          }`}
        >
          {noticeMsg.kind === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : noticeMsg.kind === 'info' ? (
            <Clock className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{noticeMsg.text}</span>
        </div>
      )}

      {/* 4 Key Wallet Metrics */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <PulseStatCard
          label="Available Balance"
          value={formatUsd(wallet?.availableBalanceMinor ?? 0, 'USD')}
          sublabel="Ready for instant checkout"
          accent="emerald"
          tinted
          icon={Wallet}
        />
        <PulseStatCard
          label="Pending Deposits"
          value={formatUsd(wallet?.pendingDepositsMinor ?? 0, 'USD')}
          sublabel={`${wallet?.pendingDepositsCount ?? 0} awaiting confirmation`}
          accent="amber"
          tinted={(wallet?.pendingDepositsCount ?? 0) > 0}
          icon={Clock}
        />
        <PulseStatCard
          label="Total Deposits"
          value={formatUsd(wallet?.totalDepositedMinor ?? 0, 'USD')}
          sublabel="Verified wallet credits"
          accent="sky"
          icon={ArrowDownLeft}
        />
        <PulseStatCard
          label="Total Spending"
          value={formatUsd(wallet?.totalSpentMinor ?? 0, 'USD')}
          sublabel={`${formatUsd(wallet?.totalRefundedMinor ?? 0, 'USD')} refunded`}
          accent="purple"
          icon={ArrowUpRight}
        />
      </div>

      {/* Top Up Drawer / Panel */}
      {topUpOpen && (
        <div className="ssoma-dash-card space-y-5 border-[#4F46E5]/30 p-5 dark:border-[#818CF8]/30 sm:p-6">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3.5 dark:border-[#273449]">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                Top Up SSoma Wallet (USD)
              </h2>
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                Funds credit automatically after verified gateway webhook or administrator approval.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setTopUpOpen(false);
                resetTopUpFlow();
              }}
              aria-label="Close top-up panel"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {!initiated ? (
            <div className="space-y-5">
              {/* Amount Picker */}
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200">
                  Deposit Amount (USD)
                </label>
                <div className="mt-2 flex flex-wrap gap-2">
                  {['10.00', '25.00', '50.00', '100.00'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAmountInput(preset)}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        amountInput === preset
                          ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA] dark:border-[#818CF8] dark:bg-[#4F46E5]/20 dark:text-[#A5B4FC]'
                          : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]'
                      }`}
                    >
                      ${preset}
                    </button>
                  ))}
                </div>
                <div className="relative mt-2.5 max-w-xs">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">
                    $
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder="25.00"
                    className="h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-7 pr-14 text-sm font-bold tabular-nums text-[#0F172A] focus:border-[#4F46E5] focus:bg-white focus:outline-none dark:border-[#273449] dark:bg-[#0B1120] dark:text-white"
                  />
                  <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400">
                    USD
                  </span>
                </div>
              </div>

              {/* Payment Method Selector */}
              <CheckoutPaymentSelector
                enabledMethods={enabledTopUpMethods as PaymentMethodId[]}
                sifaloChannels={sifaloChannels}
                sifaloConfigured={sifaloConfigured}
                binanceMode={binanceMode}
                usdtNetwork={usdtNetwork}
                selectedMethod={selectedMethod}
                selectedSifaloGateway={sifaloGateway}
                payerPhone={payerPhone}
                disabled={submitting}
                submitting={submitting}
                onSelectOption={(m, gw) => {
                  if (m === 'SIFALO_PAY' || m === 'EVC_PLUS' || m === 'BINANCE') {
                    setSelectedMethod(m);
                    if (gw) setSifaloGateway(gw);
                  }
                }}
                onPayerPhoneChange={setPayerPhone}
                onContinue={() => void handleInitiateTopUp()}
              />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#273449] dark:bg-[#0B1120]">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                    Deposit Reference ({getSelectedPaymentDisplayName(initiated.payment.method, sifaloGateway, sifaloChannels)})
                  </p>
                  <div className="mt-1 flex items-center gap-2">
                    <code className="font-mono text-sm font-bold text-[#4F46E5] dark:text-[#818CF8]">
                      {initiated.deposit.depositCode}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText('dep', initiated.deposit.depositCode)}
                      className="rounded border border-[#E2E8F0] px-2 py-0.5 text-[11px] text-slate-600 dark:border-[#273449] dark:text-slate-300"
                    >
                      {copiedKey === 'dep' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-base font-extrabold tabular-nums text-[#0F172A] dark:text-white">
                    {formatUsd(initiated.deposit.amount, 'USD')}
                  </p>
                  <span
                    className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(
                      paymentStatusBadge(initiated.payment.status).tone,
                    )}`}
                  >
                    {paymentStatusBadge(initiated.payment.status).label}
                  </span>
                </div>
              </div>

              {initiated.payment.method === 'SIFALO_PAY' && (
                <div className="space-y-3 rounded-xl border border-[#E2E8F0] p-4 text-xs dark:border-[#273449]">
                  <p className="font-semibold text-[#0F172A] dark:text-white">
                    {initiated.instructions.message ||
                      'Complete your Sifalo Pay transaction and verify status below.'}
                  </p>
                  {initiated.instructions.checkoutUrl && (
                    <a
                      href={initiated.instructions.checkoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ssoma-btn-primary inline-flex !py-2 !text-xs"
                    >
                      Open Sifalo Pay Checkout <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={verifying}
                      onClick={() => void handleVerifySifaloDeposit(initiated.deposit.depositCode)}
                      className="ssoma-btn-primary !py-2 !text-xs"
                    >
                      {verifying ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      )}
                      Verify Deposit Status
                    </button>
                    <button
                      type="button"
                      disabled={verifying}
                      onClick={() => void handleCancelTopUp(initiated.deposit.depositCode)}
                      className="ssoma-btn-outline !py-2 !text-xs"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Cancel Deposit
                    </button>
                  </div>
                </div>
              )}

              {(initiated.payment.method === 'EVC_PLUS' ||
                initiated.payment.method === 'BINANCE') && (
                <form
                  onSubmit={(e) => void handleSubmitTopUpClaim(e)}
                  className="space-y-4 rounded-xl border border-[#E2E8F0] p-4 text-xs dark:border-[#273449]"
                >
                  {initiated.instructions.ussdDial && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F1F5F9] px-3 py-2.5 dark:bg-[#0B1120]">
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">EVC USSD Dial</p>
                        <code className="text-sm font-bold text-[#0F172A] dark:text-white">
                          {initiated.instructions.ussdDial}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText('ussd', initiated.instructions.ussdDial!)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-800"
                      >
                        <Copy className="h-3 w-3" />
                        {copiedKey === 'ussd' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  )}

                  {initiated.instructions.recipientWallet && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F1F5F9] px-3 py-2.5 dark:bg-[#0B1120]">
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold text-slate-500">
                          {initiated.instructions.network || 'USDT'} Recipient Address
                        </p>
                        <code className="block truncate font-mono text-xs font-bold text-[#0F172A] dark:text-white">
                          {initiated.instructions.recipientWallet}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText('addr', initiated.instructions.recipientWallet!)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-800"
                      >
                        <Copy className="h-3 w-3" />
                        {copiedKey === 'addr' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  )}

                  {initiated.instructions.checkoutUrl && (
                    <a
                      href={initiated.instructions.checkoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ssoma-btn-primary inline-flex !py-2 !text-xs"
                    >
                      Open Binance Pay <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}

                  {initiated.payment.method === 'EVC_PLUS' ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block font-semibold text-[#0F172A] dark:text-slate-200">
                          Transaction Reference ID *
                        </label>
                        <input
                          type="text"
                          required
                          value={evcReference}
                          onChange={(e) => setEvcReference(e.target.value)}
                          placeholder="e.g. TXN-994821"
                          className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs dark:border-[#273449] dark:bg-[#0B1120] dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-semibold text-[#0F172A] dark:text-slate-200">
                          Sender Phone Number
                        </label>
                        <input
                          type="text"
                          value={payerPhone}
                          onChange={(e) => setPayerPhone(e.target.value)}
                          placeholder="061XXXXXXX"
                          className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs dark:border-[#273449] dark:bg-[#0B1120] dark:text-white"
                        />
                      </div>
                    </div>
                  ) : (
                    initiated.instructions.mode !== 'BINANCE_PAY' && (
                      <div>
                        <label className="mb-1 block font-semibold text-[#0F172A] dark:text-slate-200">
                          Blockchain Transaction Hash (TxID) *
                        </label>
                        <input
                          type="text"
                          required
                          value={txHash}
                          onChange={(e) => setTxHash(e.target.value)}
                          placeholder="Paste transaction hash..."
                          className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-xs dark:border-[#273449] dark:bg-[#0B1120] dark:text-white"
                        />
                      </div>
                    )
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-semibold text-[#0F172A] dark:text-slate-200">
                        Supporting Proof Note (Optional)
                      </label>
                      <input
                        type="text"
                        value={proofNote}
                        onChange={(e) => setProofNote(e.target.value)}
                        placeholder="SMS time or payer name..."
                        className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs dark:border-[#273449] dark:bg-[#0B1120] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold text-[#0F172A] dark:text-slate-200">
                        Receipt / Screenshot URL (Optional HTTPS)
                      </label>
                      <input
                        type="url"
                        value={proofUrl}
                        onChange={(e) => setProofUrl(e.target.value)}
                        placeholder="https://..."
                        className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs dark:border-[#273449] dark:bg-[#0B1120] dark:text-white"
                      />
                    </div>
                  </div>

                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    Manual deposits remain pending until verified by an authorized administrator.
                  </p>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="submit"
                      disabled={submitting}
                      className="ssoma-btn-primary !py-2 !text-xs"
                    >
                      {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Submit Deposit for Verification
                    </button>
                    <button
                      type="button"
                      disabled={verifying}
                      onClick={() => void handleCancelTopUp(initiated.deposit.depositCode)}
                      className="ssoma-btn-outline !py-2 !text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {/* Recent Deposits */}
      {deposits.length > 0 && (
        <div className="ssoma-dash-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5 dark:border-[#273449]">
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Wallet Deposits
            </h3>
            <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              {deposits.length} recent
            </span>
          </div>
          <div className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
            {deposits.slice(0, 8).map((d) => {
              const depRef = d.depositId || d.depositCode;
              const depStatus = d.paymentStatus || d.status;
              const depMethod = d.paymentProvider || d.method;
              const txRef =
                d.sifaloSid || d.providerSid || d.transactionReference || d.providerReference;
              const st = paymentStatusBadge(depStatus);
              return (
                <div
                  key={depRef}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <code className="font-mono font-bold text-[#4F46E5] dark:text-[#818CF8]">
                        {depRef}
                      </code>
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(st.tone)}`}
                      >
                        {st.label}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                      {paymentMethodLabel(depMethod, d.sifaloPaymentType || d.sifaloGateway)} &middot;{' '}
                      {formatDateTime(d.createdAt)}
                      {txRef && (
                        <>
                          {' '}
                          &middot; Ref:{' '}
                          <code className="font-mono text-[#0F172A] dark:text-slate-200">
                            {txRef}
                          </code>
                        </>
                      )}
                      {d.reviewNote || d.providerResponseMessage
                        ? ` · ${d.reviewNote || d.providerResponseMessage}`
                        : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold tabular-nums text-[#0F172A] dark:text-white">
                      +{formatUsd(d.amount, d.currency)}
                    </span>
                    {depMethod === 'SIFALO_PAY' &&
                      ['PENDING', 'PROCESSING', 'FAILED'].includes(depStatus) && (
                        <button
                          type="button"
                          disabled={verifying}
                          onClick={() => void handleVerifySifaloDeposit(depRef)}
                          className="rounded-lg border border-[#4F46E5]/30 bg-[#EEF2FF] px-2.5 py-1 text-[11px] font-semibold text-[#4338CA] disabled:opacity-50 dark:border-[#818CF8]/30 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]"
                        >
                          Verify
                        </button>
                      )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Immutable Wallet Transaction History */}
      <div className="ssoma-dash-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5 dark:border-[#273449]">
          <div>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Wallet Transaction History
            </h3>
            <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              Immutable ledger of deposits, purchases, refunds, and administrator adjustments.
            </p>
          </div>
          <select
            aria-label="Filter wallet transactions"
            value={txTypeFilter}
            onChange={(e) => setTxTypeFilter(e.target.value as WalletTransactionType | '')}
            className="h-8 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs font-medium text-[#0F172A] dark:border-[#273449] dark:bg-[#0B1120] dark:text-white"
          >
            <option value="">All transactions</option>
            <option value="DEPOSIT">Deposits</option>
            <option value="PURCHASE">Purchases</option>
            <option value="REFUND">Refunds</option>
            <option value="ADJUSTMENT_CREDIT">Admin Credits</option>
            <option value="ADJUSTMENT_DEBIT">Admin Debits</option>
          </select>
        </div>

        {filteredTransactions.length === 0 ? (
          <div className="p-6">
            <EmptyStateCard
              icon={Wallet}
              title="No wallet transactions yet"
              description="Top up your wallet to enable instant 1-click checkout on SSoma products."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                <tr>
                  <th className="px-5 py-3">Transaction</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Balance</th>
                  <th className="px-5 py-3 text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                {filteredTransactions.map((tx) => {
                  const badge = walletTxTypeBadge(tx.type);
                  const isCredit = tx.direction === 'CREDIT';
                  return (
                    <tr key={tx.transactionCode}>
                      <td className="px-5 py-3.5">
                        <code className="font-mono font-bold text-[#0F172A] dark:text-white">
                          {tx.transactionCode}
                        </code>
                        <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                          {tx.note || tx.reference || tx.orderCode || tx.depositCode || 'Ledger entry'}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(badge.tone)}`}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td
                        className={`px-4 py-3.5 font-bold tabular-nums ${
                          isCredit
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-[#0F172A] dark:text-slate-100'
                        }`}
                      >
                        {isCredit ? '+' : '-'}
                        {formatUsd(tx.amount, tx.currency)}
                      </td>
                      <td className="px-4 py-3.5 tabular-nums text-[#475569] dark:text-[#94A3B8]">
                        {formatUsd(tx.balanceAfter, tx.currency)}
                      </td>
                      <td className="px-5 py-3.5 text-right text-[#64748B] dark:text-[#94A3B8]">
                        {formatDateTime(tx.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
