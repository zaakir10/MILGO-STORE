'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  ActionModal,
  DashboardSkeleton,
  PageHeader,
} from '@/components/dashboard/DashboardPrimitives';
import { useSsomaAuth } from '@/components/providers/AuthProvider';
import {
  apiFetch,
  type CustomerOrder,
  type CustomerPaymentItem,
  type Paged,
} from '@/lib/api';
import {
  deliveryTypeLabel,
  formatDateTime,
  formatUsd,
  fulfillmentMethodLabel,
  fulfillmentStatusBadge,
  orderStatusBadge,
  paymentMethodLabel,
  paymentStatusBadge,
  toneClasses,
} from '@/lib/format';

interface MeMinimal {
  email?: string | null;
  fullName?: string | null;
  role: 'USER' | 'CUSTOMER' | 'ADMIN' | 'SUPER_ADMIN';
}

interface DeliveryResponse {
  orderCode: string;
  productName: string;
  deliveryType: 'LINK' | 'COUPON' | 'READY_ACCOUNT';
  deliveredAt?: string | null;
  delivery: unknown;
}

const SENSITIVE_KEY_PATTERN = /pass|secret|token|pin|cvv|code|key/i;

function safeExternalUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export default function CustomerOrderDetailPage() {
  const params = useParams();
  const orderCode = decodeURIComponent(String(params?.orderCode ?? ''));
  const { isLoaded, isSignedIn, getToken } = useSsomaAuth();

  const [, setMe] = useState<MeMinimal | null>(null);
  const [order, setOrder] = useState<CustomerOrder | null>(null);
  const [payment, setPayment] = useState<CustomerPaymentItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  // Encrypted Vault State
  const [deliveryData, setDeliveryData] = useState<DeliveryResponse | null>(null);
  const [decrypting, setDecrypting] = useState(false);
  const [unmasked, setUnmasked] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Payment Controls State
  const [refreshingLive, setRefreshingLive] = useState(false);
  const [verifyingSifalo, setVerifyingSifalo] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  // Optional Manual Proof Submission (when pending EVC/Binance)
  const [proofRef, setProofRef] = useState('');
  const [proofNote, setProofNote] = useState('');
  const [submittingProof, setSubmittingProof] = useState(false);

  const loadOrderBundle = useCallback(async () => {
    const token = await getToken();
    if (!token || !orderCode) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [meRes, orderRes, paymentsRes] = await Promise.all([
        apiFetch<MeMinimal>('/customer/me', { token, cache: 'no-store' }),
        apiFetch<CustomerOrder>(`/customer/orders/${encodeURIComponent(orderCode)}`, {
          token,
          cache: 'no-store',
        }),
        apiFetch<Paged<CustomerPaymentItem>>('/customer/payments?limit=50', {
          token,
          cache: 'no-store',
        }),
      ]);
      setMe(meRes);
      setOrder(orderRes);
      const matched =
        (paymentsRes.items ?? []).find((p) => p.orderCode === orderRes.orderCode) ?? null;
      setPayment(matched);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load this order.');
    } finally {
      setLoading(false);
    }
  }, [getToken, orderCode]);

  const refreshOrderSilent = useCallback(async () => {
    const token = await getToken();
    if (!token || !orderCode) return;
    setRefreshingLive(true);
    try {
      const [orderRes, paymentsRes] = await Promise.all([
        apiFetch<CustomerOrder>(`/customer/orders/${encodeURIComponent(orderCode)}`, {
          token,
          cache: 'no-store',
        }),
        apiFetch<Paged<CustomerPaymentItem>>('/customer/payments?limit=50', {
          token,
          cache: 'no-store',
        }),
      ]);
      setOrder(orderRes);
      const matched =
        (paymentsRes.items ?? []).find((p) => p.orderCode === orderRes.orderCode) ?? null;
      setPayment(matched);
    } catch {
      // Non-blocking poll error
    } finally {
      setRefreshingLive(false);
    }
  }, [getToken, orderCode]);

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      setLoading(false);
      return;
    }
    void loadOrderBundle();
  }, [isLoaded, isSignedIn, loadOrderBundle]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || !order) return;
    const isActive = ['PAYMENT_PENDING', 'PAYMENT_REVIEW', 'PAID', 'PROCESSING'].includes(
      order.status,
    );
    const onVisibleOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void refreshOrderSilent();
      }
    };
    window.addEventListener('focus', onVisibleOrFocus);
    document.addEventListener('visibilitychange', onVisibleOrFocus);
    let timer: ReturnType<typeof setInterval> | null = null;
    if (isActive) {
      timer = setInterval(() => {
        if (document.visibilityState === 'visible') {
          void refreshOrderSilent();
        }
      }, 4500);
    }
    return () => {
      window.removeEventListener('focus', onVisibleOrFocus);
      document.removeEventListener('visibilitychange', onVisibleOrFocus);
      if (timer) clearInterval(timer);
    };
  }, [isLoaded, isSignedIn, order, refreshOrderSilent]);

  // Auto-verify Sifalo return callback if redirected with ?sid= or ?verify=1
  useEffect(() => {
    if (!isLoaded || !isSignedIn || !order) return;
    try {
      const search = new URLSearchParams(window.location.search);
      const sid = search.get('sid');
      if (sid && ['PAYMENT_PENDING', 'PROCESSING'].includes(order.status)) {
        void (async () => {
          const token = await getToken();
          if (!token) return;
          setVerifyingSifalo(true);
          try {
            await apiFetch('/customer/payments/sifalo/verify', {
              method: 'POST',
              token,
              body: { orderCode: order.orderCode, sid },
            });
            await loadOrderBundle();
            setStatusNotice({
              tone: 'success',
              text: 'Payment status refreshed via Sifalo Pay verification.',
            });
          } catch (err) {
            setStatusNotice({
              tone: 'error',
              text:
                err instanceof Error ? err.message : 'Payment verification check failed.',
            });
          } finally {
            setVerifyingSifalo(false);
          }
        })();
      }
    } catch {
      // Ignore query parse failures
    }
  }, [isLoaded, isSignedIn, order, getToken, loadOrderBundle]);

  async function handleRevealDelivery() {
    const token = await getToken();
    if (!token || !order) return;
    setDecrypting(true);
    setStatusNotice(null);
    try {
      const res = await apiFetch<DeliveryResponse>(
        `/customer/orders/${encodeURIComponent(order.orderCode)}/delivery`,
        { token, cache: 'no-store' },
      );
      setDeliveryData(res);
    } catch (err) {
      setStatusNotice({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to decrypt your digital delivery yet.',
      });
    } finally {
      setDecrypting(false);
    }
  }

  async function handleVerifySifalo() {
    const token = await getToken();
    if (!token || !order) return;
    setVerifyingSifalo(true);
    setStatusNotice(null);
    try {
      await apiFetch('/customer/payments/sifalo/verify', {
        method: 'POST',
        token,
        body: {
          orderCode: order.orderCode,
          paymentCode: payment?.paymentCode,
          sid: payment?.providerSid || undefined,
        },
      });
      await loadOrderBundle();
      setStatusNotice({
        tone: 'success',
        text: 'Payment status verified directly with Sifalo Pay.',
      });
    } catch (err) {
      setStatusNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to verify payment status.',
      });
    } finally {
      setVerifyingSifalo(false);
    }
  }

  async function handleConfirmCancelPayment() {
    const token = await getToken();
    if (!token || !order) return;
    setCancelling(true);
    try {
      await apiFetch('/customer/payments/cancel', {
        method: 'POST',
        token,
        body: {
          orderCode: order.orderCode,
          sid: payment?.providerSid || undefined,
          reason: 'Customer cancelled pending checkout from dashboard',
        },
      });
      setCancelModalOpen(false);
      await loadOrderBundle();
      setStatusNotice({
        tone: 'success',
        text: 'Pending payment and order have been cancelled cleanly.',
      });
    } catch (err) {
      setStatusNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to cancel payment.',
      });
    } finally {
      setCancelling(false);
    }
  }

  async function handleSubmitManualProof(e: React.FormEvent) {
    e.preventDefault();
    const token = await getToken();
    if (!token || !order || !proofRef.trim()) return;
    setSubmittingProof(true);
    try {
      await apiFetch('/customer/payments/claim', {
        method: 'POST',
        token,
        body: {
          orderCode: order.orderCode,
          reference: proofRef.trim(),
          proofNote: proofNote.trim() || undefined,
        },
      });
      setProofRef('');
      setProofNote('');
      await loadOrderBundle();
      setStatusNotice({
        tone: 'success',
        text: 'Payment proof submitted for staff review.',
      });
    } catch (err) {
      setStatusNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to submit payment reference.',
      });
    } finally {
      setSubmittingProof(false);
    }
  }

  function handleCopy(text: string, label: string) {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(label);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  if (!isLoaded) {
    return (
      <div className="mx-auto w-full max-w-[1160px] px-4 py-6 sm:px-6 lg:py-8">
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
            Sign in to view order details
          </h1>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Sign in to inspect order{' '}
            <code className="font-mono font-semibold text-[#4F46E5] dark:text-[#818CF8]">
              {orderCode}
            </code>
            .
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Link
              href={`/sign-in?redirect_url=/dashboard/orders/${encodeURIComponent(orderCode)}`}
              className="ssoma-btn-primary !py-2.5 !text-xs"
            >
              Sign In
            </Link>
            <Link href="/dashboard" className="ssoma-btn-outline !py-2.5 !text-xs">
              My Orders
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const orderBadge = orderStatusBadge(order?.status);
  const payBadge = paymentStatusBadge(payment?.status);

  // Extract formatted fields cleanly from decrypted vault payload
  const renderVaultItems = (raw: unknown) => {
    const obj =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : null;
    const instructions =
      obj && typeof obj.instructions === 'string' ? obj.instructions : null;
    const payloadCore = obj && 'items' in obj ? obj.items : raw;

    const list: unknown[] = Array.isArray(payloadCore) ? payloadCore : [payloadCore];

    return (
      <div className="space-y-4">
        {instructions && (
          <div className="rounded-xl border border-[#4F46E5]/20 bg-[#EEF2FF]/70 p-3.5 text-xs text-[#312E81] dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/10 dark:text-[#C7D2FE]">
            <p className="font-bold">Redemption Instructions</p>
            <p className="mt-1 leading-relaxed">{instructions}</p>
          </div>
        )}

        {list.map((entry, idx) => {
          if (typeof entry === 'string') {
            const extUrl = safeExternalUrl(entry);
            return (
              <div
                key={idx}
                className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-[#0B1120] sm:flex-row sm:items-center"
              >
                <code className="break-all font-mono text-xs font-semibold text-[#0F172A] dark:text-slate-100">
                  {unmasked || entry.length <= 8
                    ? entry
                    : `${entry.slice(0, 4)}••••••••${entry.slice(-4)}`}
                </code>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(entry, `item-${idx}`)}
                    className="ssoma-btn-outline !py-1.5 !text-xs"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copiedKey === `item-${idx}` ? 'Copied!' : 'Copy'}
                  </button>
                  {extUrl && (
                    <a
                      href={extUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ssoma-btn-primary !py-1.5 !text-xs"
                    >
                      Open Link <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              </div>
            );
          }

          if (entry && typeof entry === 'object') {
            const entries = Object.entries(entry as Record<string, unknown>);
            return (
              <div
                key={idx}
                className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/60 dark:divide-[#273449] dark:border-[#273449] dark:bg-[#0B1120]"
              >
                {entries.map(([k, v]) => {
                  const strVal =
                    v === null || v === undefined ? '—' : typeof v === 'string' ? v : JSON.stringify(v);
                  const shouldMask = SENSITIVE_KEY_PATTERN.test(k) && !unmasked;
                  const extUrl = safeExternalUrl(strVal);
                  return (
                    <div
                      key={k}
                      className="flex flex-col justify-between gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center"
                    >
                      <span className="font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {k.replace(/_/g, ' ')}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="break-all rounded bg-white px-2 py-1 font-mono font-semibold text-[#0F172A] ring-1 ring-slate-200 dark:bg-[#111827] dark:text-slate-100 dark:ring-slate-700">
                          {shouldMask ? '••••••••••••' : strVal}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopy(strVal, `${idx}-${k}`)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          {copiedKey === `${idx}-${k}` ? 'Copied' : 'Copy'}
                        </button>
                        {extUrl && (
                          <a
                            href={extUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg bg-[#4F46E5] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#4338CA]"
                          >
                            Activate <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          }

          return null;
        })}
      </div>
    );
  };

  return (
    <div className="mx-auto w-full max-w-[1160px] px-3 py-5 sm:px-5 md:py-7 lg:px-8">
      {statusNotice && (
        <div
          role="status"
          className={`mb-5 flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            statusNotice.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
              : 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300'
          }`}
        >
          {statusNotice.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{statusNotice.text}</span>
        </div>
      )}

      {loading ? (
        <DashboardSkeleton />
      ) : errorMsg || !order ? (
        <div className="ssoma-dash-card p-8 text-center">
          <AlertCircle className="mx-auto h-8 w-8 text-red-500 dark:text-red-400" />
          <p className="mt-3 text-sm font-bold text-[#0F172A] dark:text-white">
            Order could not be loaded
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {errorMsg || 'Order not found.'}
          </p>
          <Link href="/dashboard?tab=orders" className="ssoma-btn-outline mt-5 !py-2 !text-xs">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Orders
          </Link>
        </div>
      ) : (
        <div className="space-y-6">
          <PageHeader
            breadcrumbs={[
              { label: 'Overview', href: '/dashboard' },
              { label: 'Orders', href: '/dashboard?tab=orders' },
              { label: order.orderCode },
            ]}
            title={order.productName}
            subtitle={`Order ${order.orderCode} • Placed ${formatDateTime(order.createdAt)}`}
            badge={{
              label: orderBadge.label,
              tone:
                orderBadge.tone === 'green'
                  ? 'green'
                  : orderBadge.tone === 'red'
                    ? 'red'
                    : orderBadge.tone === 'amber'
                      ? 'amber'
                      : 'purple',
            }}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={refreshingLive}
                  onClick={() => void refreshOrderSilent()}
                  className="ssoma-btn-outline !py-2 !text-xs"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshingLive ? 'animate-spin' : ''}`} />
                  Refresh Status
                </button>
                <Link href="/dashboard?tab=orders" className="ssoma-btn-outline !py-2 !text-xs">
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Orders
                </Link>
              </div>
            }
          />

          {/* Delivery Vault Card */}
          <div className="ssoma-dash-card p-6">
            <div className="flex flex-col justify-between gap-3 border-b border-[#E2E8F0] pb-4 dark:border-[#273449] sm:flex-row sm:items-center">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                  <KeyRound className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    Encrypted Digital Delivery Vault
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {deliveryTypeLabel(order.deliveryType).shortDesc}
                  </p>
                </div>
              </div>

              {deliveryData && (
                <button
                  type="button"
                  onClick={() => setUnmasked((v) => !v)}
                  className="ssoma-btn-outline !py-1.5 !text-xs"
                >
                  {unmasked ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5" /> Mask secrets
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" /> Reveal all
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="pt-5">
              {/* Separated Payment + Fulfillment + Refund Status Strip */}
              <div className="mb-4 grid grid-cols-1 gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs dark:border-[#273449] dark:bg-[#0B1120] sm:grid-cols-3">
                <div>
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                    Payment Status
                  </span>
                  <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-white">
                    {order.refundStatus === 'REFUNDED' || order.status === 'REFUNDED'
                      ? 'Refunded'
                      : order.paymentVerified || payment?.status === 'COMPLETED'
                        ? 'Paid & Verified'
                        : payBadge.label}
                  </p>
                </div>
                <div>
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                    Fulfillment Status
                  </span>
                  <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-white">
                    {fulfillmentStatusBadge(order.fulfillmentStatus).label}
                    {order.fulfillmentMethod
                      ? ` (${fulfillmentMethodLabel(order.fulfillmentMethod)})`
                      : ''}
                  </p>
                </div>
                <div>
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                    Completed / Refund Date
                  </span>
                  <p className="mt-0.5 font-medium text-slate-700 dark:text-slate-300">
                    {formatDateTime(order.fulfilledAt ?? order.deliveredAt ?? order.updatedAt)}
                  </p>
                </div>
              </div>

              {order.status === 'DELIVERED' || order.status === 'COMPLETED' || order.hasDelivery ? (
                deliveryData ? (
                  renderVaultItems(deliveryData.delivery)
                ) : (
                  <div className="flex flex-col items-start justify-between gap-4 rounded-xl border border-[#4F46E5]/20 bg-[#EEF2FF]/65 p-5 dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/10 sm:flex-row sm:items-center">
                    <div className="flex items-start gap-3">
                      <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" />
                      <div className="text-xs">
                        <p className="font-bold text-[#0F172A] dark:text-white">
                          Your delivery is sealed with AES-256-GCM encryption
                        </p>
                        <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                          Click below to decrypt and view your credentials/codes cleanly inside this verified session.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={decrypting}
                      onClick={() => void handleRevealDelivery()}
                      className="ssoma-btn-primary shrink-0 !py-2.5 !text-xs"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      {decrypting ? 'Decrypting Vault...' : 'Reveal Delivery Vault'}
                    </button>
                  </div>
                )
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 text-xs text-slate-600 dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-400">
                  {order.status === 'MANUAL_REVIEW' ||
                  order.status === 'MANUAL_FULFILLING' ||
                  order.fulfillmentStatus === 'MANUAL_REVIEW' ||
                  order.fulfillmentStatus === 'MANUAL_FULFILLING' ? (
                    <p className="font-semibold text-amber-700 dark:text-amber-300">
                      Your order is being processed manually. You will receive your product once
                      delivery is completed.
                    </p>
                  ) : order.status === 'PAID' ? (
                    <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                      Your payment is confirmed and your order is queued for digital fulfillment. No
                      additional payment is required.
                    </p>
                  ) : order.status === 'PROCESSING' ? (
                    <p className="font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                      Your payment is confirmed and we are currently preparing your digital delivery.
                      This page refreshes automatically.
                    </p>
                  ) : order.status === 'SUPPLIER_FAILED' || order.status === 'FAILED' ? (
                    <div className="space-y-3">
                      {order.paymentVerified || payment?.status === 'COMPLETED' ? (
                        <p className="font-semibold text-amber-700 dark:text-amber-300">
                          Your payment was received successfully, but automatic delivery could not be
                          completed. Our team is reviewing your order.
                        </p>
                      ) : (
                        <>
                          <p className="font-semibold text-red-700 dark:text-red-300">
                            The previous payment attempt did not succeed and no funds were
                            collected. You can safely retry payment using this existing order.
                          </p>
                          <Link
                            href={`/checkout?order=${encodeURIComponent(order.orderCode)}`}
                            className="ssoma-btn-primary inline-flex !py-2 !text-xs"
                          >
                            Retry Payment (No Duplicate Order)
                          </Link>
                        </>
                      )}
                    </div>
                  ) : order.status === 'REFUND_PENDING' ? (
                    <p className="font-semibold text-amber-700 dark:text-amber-300">
                      Your refund is currently being processed. You will receive an email confirmation
                      shortly.
                    </p>
                  ) : order.status === 'REFUNDED' ? (
                    <p className="font-semibold text-amber-700 dark:text-amber-300">
                      This order has been refunded to your SSOM Wallet.
                    </p>
                  ) : (
                    <p>
                      Digital delivery unlocks automatically once payment verification completes and
                      fulfillment settles.
                    </p>
                  )}
                  {order.customerStatusMessage &&
                    order.customerStatusMessage !== order.failureReason && (
                      <p className="mt-2 text-slate-600 dark:text-slate-300">
                        {order.customerStatusMessage}
                      </p>
                    )}
                </div>
              )}
            </div>
          </div>

          {/* Grid: Payment Details + Order Lifecycle */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Payment Transaction Card */}
            <div className="ssoma-dash-card p-6">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3.5 dark:border-[#273449]">
                <h2 className="flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                  <CreditCard className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                  Payment Verification &amp; Receipt
                </h2>
                {payment && (
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${toneClasses(payBadge.tone)}`}
                  >
                    {payBadge.label}
                  </span>
                )}
              </div>

              {payment ? (
                <div className="mt-4 space-y-3 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Transaction ID</span>
                    <code className="font-mono font-bold text-[#0F172A] dark:text-slate-100">
                      {payment.transactionId || payment.paymentCode}
                    </code>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Method</span>
                    <span className="font-semibold text-[#0F172A] dark:text-slate-100">
                      {paymentMethodLabel(
                        payment.method,
                        payment.sifaloGateway ?? payment.binanceMode,
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Amount</span>
                    <span className="font-bold text-[#0F172A] dark:text-white">
                      {formatUsd(payment.amount, payment.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Payment Date</span>
                    <span className="text-slate-700 dark:text-slate-300">
                      {formatDateTime(payment.paymentDate ?? payment.paidAt ?? payment.createdAt)}
                    </span>
                  </div>
                  {payment.providerSid && (
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Gateway SID</span>
                      <code className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {payment.providerSid}
                      </code>
                    </div>
                  )}

                  {/* Active / Retriable Pending or Failed Payment Controls */}
                  {['PENDING', 'PROCESSING', 'FAILED', 'EXPIRED', 'CANCELLED'].includes(
                    payment.status,
                  ) &&
                    !order.paymentVerified &&
                    !['CANCELLED', 'REFUNDED', 'DELIVERED'].includes(order.status) && (
                    <div className="flex flex-wrap gap-2 border-t border-[#E2E8F0] pt-4 dark:border-[#273449]">
                      {['FAILED', 'EXPIRED', 'CANCELLED'].includes(payment.status) && (
                        <Link
                          href={`/checkout?order=${encodeURIComponent(order.orderCode)}`}
                          className="ssoma-btn-primary !py-2 !text-xs"
                        >
                          Retry Payment
                        </Link>
                      )}
                      {payment.method === 'SIFALO_PAY' &&
                        ['PENDING', 'PROCESSING'].includes(payment.status) && (
                        <button
                          type="button"
                          disabled={verifyingSifalo}
                          onClick={() => void handleVerifySifalo()}
                          className="ssoma-btn-primary !py-2 !text-xs"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${verifyingSifalo ? 'animate-spin' : ''}`}
                          />
                          {verifyingSifalo ? 'Checking...' : 'Verify Sifalo Status'}
                        </button>
                      )}
                      {payment.providerCheckoutUrl &&
                        ['PENDING', 'PROCESSING'].includes(payment.status) && (
                        <a
                          href={payment.providerCheckoutUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ssoma-btn-outline !py-2 !text-xs"
                        >
                          Open Payment Window <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      {['PENDING', 'PROCESSING'].includes(payment.status) && (
                      <button
                        type="button"
                        onClick={() => setCancelModalOpen(true)}
                        className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300 dark:hover:bg-red-900/60"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Cancel Payment
                      </button>
                      )}
                    </div>
                  )}

                  {/* Manual Proof Form */}
                  {['PENDING', 'PROCESSING'].includes(payment.status) &&
                    (payment.method === 'EVC_PLUS' || payment.method === 'BINANCE') && (
                      <form
                        onSubmit={handleSubmitManualProof}
                        className="mt-4 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-[#0B1120]"
                      >
                        <p className="font-semibold text-[#0F172A] dark:text-slate-100">
                          Submit Payment Reference / TxHash
                        </p>
                        <input
                          required
                          value={proofRef}
                          onChange={(e) => setProofRef(e.target.value)}
                          placeholder="Transaction reference or TxID"
                          className="ssoma-input !py-2 !text-xs"
                        />
                        <input
                          value={proofNote}
                          onChange={(e) => setProofNote(e.target.value)}
                          placeholder="Optional note or sender phone"
                          className="ssoma-input !py-2 !text-xs"
                        />
                        <button
                          type="submit"
                          disabled={submittingProof}
                          className="ssoma-btn-primary !py-2 !text-xs"
                        >
                          {submittingProof ? 'Submitting...' : 'Submit Proof'}
                        </button>
                      </form>
                    )}
                </div>
              ) : (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  <p>No payment session initialized for this order yet.</p>
                  {order.status === 'PAYMENT_PENDING' && (
                    <Link
                      href={`/checkout?order=${encodeURIComponent(order.orderCode)}`}
                      className="ssoma-btn-primary mt-4 !py-2 !text-xs"
                    >
                      Complete Payment
                    </Link>
                  )}
                </div>
              )}
            </div>

            {/* Order Summary & Lifecycle Timeline */}
            <div className="ssoma-dash-card p-6">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3.5 dark:border-[#273449]">
                <h2 className="flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                  <Clock className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                  Order Summary &amp; Timeline
                </h2>
                <span className="text-xs font-bold text-[#0F172A] dark:text-white">
                  {formatUsd(order.amount, order.currency)}
                </span>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/70 p-3.5 text-xs dark:border-[#273449] dark:bg-[#0B1120] sm:grid-cols-4">
                <div>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">Order</span>
                  <p className="font-semibold text-[#0F172A] dark:text-slate-100">
                    {orderBadge.label}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">Payment</span>
                  <p className="font-semibold text-[#0F172A] dark:text-slate-100">
                    {order.paymentVerified
                      ? 'Confirmed'
                      : payment
                        ? payBadge.label
                        : 'Not initiated'}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">Quantity</span>
                  <p className="font-semibold text-[#0F172A] dark:text-slate-100">
                    {order.quantity} unit(s)
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                    Delivered At
                  </span>
                  <p className="font-semibold text-[#0F172A] dark:text-slate-100">
                    {order.deliveredAt ? formatDateTime(order.deliveredAt) : 'Pending'}
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                {(order.history ?? []).length === 0 ? (
                  <p className="text-xs text-slate-400 dark:text-slate-500">
                    No lifecycle events recorded yet.
                  </p>
                ) : (
                  order.history.map((h, idx) => (
                    <div key={idx} className="flex items-start gap-3 text-xs">
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#4F46E5] dark:bg-[#818CF8]" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[#0F172A] dark:text-slate-100">
                            {h.status}
                          </span>
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">
                            {formatDateTime(h.at)}
                          </span>
                        </div>
                        {h.note && (
                          <p className="mt-0.5 text-slate-500 dark:text-slate-400">{h.note}</p>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <ActionModal
        open={cancelModalOpen}
        title={`Cancel pending payment for ${order?.orderCode}?`}
        description="Cancelling stops any pending gateway charge and marks this order as cancelled."
        confirmLabel="Cancel Payment"
        tone="danger"
        busy={cancelling}
        onClose={() => !cancelling && setCancelModalOpen(false)}
        onConfirm={() => void handleConfirmCancelPayment()}
      />
    </div>
  );
}
