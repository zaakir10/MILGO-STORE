'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useSsomaAuth } from '@/components/providers/AuthProvider';
import { AuthSetupGate } from '@/components/providers/AuthSetupGate';
import { apiFetch, ApiClientError, type CustomerPaymentItem } from '@/lib/api';
import {
  formatDateTime,
  formatUsd,
  paymentMethodLabel,
  paymentStatusBadge,
  toneClasses,
} from '@/lib/format';

interface VerifySifaloResponse {
  payment: CustomerPaymentItem;
  status: string;
  orderStatus: string;
  autoVerified: boolean;
  providerCode?: string;
  providerMessage?: string;
}

function SifaloReturnInner() {
  const searchParams = useSearchParams();
  const { isConfigured, isLoaded, isSignedIn, getToken } = useSsomaAuth();

  const sid = searchParams.get('sid') || '';
  const depositIdParam = searchParams.get('depositId') || '';
  const paymentCode = searchParams.get('order_id') || searchParams.get('paymentCode') || '';
  const orderCode = searchParams.get('orderCode') || '';
  const depositRefFromUrl =
    depositIdParam ||
    (orderCode.startsWith('DEP-')
      ? orderCode
      : paymentCode.startsWith('DEP-')
        ? paymentCode
        : '');
  const isDepositReturn = Boolean(depositRefFromUrl);
  const cancelledFlag =
    searchParams.get('cancelled') === '1' || searchParams.get('cancelled') === 'true';

  const [result, setResult] = useState<VerifySifaloResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollCountRef = useRef(0);

  const runVerify = useCallback(
    async (explicitCancel = false) => {
      const token = await getToken();
      if (!token) {
        setError('Please sign in to verify your payment status.');
        setLoading(false);
        return;
      }

      if (!orderCode && !paymentCode && !depositIdParam) {
        setError('Missing order or deposit reference in return URL.');
        setLoading(false);
        return;
      }

      setError(null);
      try {
        if (explicitCancel && cancelledFlag && (isDepositReturn || orderCode)) {
          if (isDepositReturn) {
            const cancelRes = await apiFetch<{
              deposit: {
                depositId?: string;
                depositCode: string;
                paymentCode?: string;
                amount: number;
                currency: string;
              };
              status: string;
              alreadyCredited: boolean;
            }>('/customer/wallet/topup/cancel', {
              method: 'POST',
              token,
              body: {
                depositCode: depositRefFromUrl,
                ...(sid ? { sid } : {}),
                reason: 'Customer cancelled wallet top-up on return from checkout',
              },
            });
            const resolvedDepCode =
              cancelRes.deposit.depositId || cancelRes.deposit.depositCode || depositRefFromUrl;
            setResult({
              payment: {
                _id: resolvedDepCode,
                paymentCode: cancelRes.deposit.paymentCode || paymentCode || resolvedDepCode,
                transactionId:
                  sid || cancelRes.deposit.paymentCode || paymentCode || resolvedDepCode,
                purpose: 'WALLET_TOPUP',
                orderCode: resolvedDepCode,
                depositCode: resolvedDepCode,
                userClerkId: '',
                method: 'SIFALO_PAY',
                status: cancelRes.status as VerifySifaloResponse['payment']['status'],
                amount: cancelRes.deposit.amount,
                currency: cancelRes.deposit.currency || 'USD',
                providerSid: sid || undefined,
              },
              status: cancelRes.status,
              orderStatus: cancelRes.alreadyCredited ? 'COMPLETED' : 'CANCELLED',
              autoVerified: cancelRes.alreadyCredited,
              providerMessage: cancelRes.alreadyCredited
                ? 'Wallet top-up was already confirmed by Sifalo Pay.'
                : 'Wallet top-up was cancelled.',
            });
            return;
          }

          const cancelRes = await apiFetch<{
            payment: CustomerPaymentItem;
            status: string;
            alreadyPaid: boolean;
          }>('/customer/payments/cancel', {
            method: 'POST',
            token,
            body: {
              orderCode,
              ...(sid ? { sid } : {}),
              reason: 'Customer cancelled on return from checkout',
            },
          });
          setResult({
            payment: cancelRes.payment,
            status: cancelRes.status,
            orderStatus: cancelRes.alreadyPaid ? 'PAID' : 'CANCELLED',
            autoVerified: cancelRes.alreadyPaid,
            providerMessage: cancelRes.alreadyPaid
              ? 'Payment was already confirmed by Sifalo Pay.'
              : 'Payment was cancelled.',
          });
          return;
        }

        if (isDepositReturn) {
          const verifiedDeposit = await apiFetch<VerifySifaloResponse>(
            '/customer/wallet/topup/sifalo/verify',
            {
              method: 'POST',
              token,
              body: {
                depositId: depositRefFromUrl,
                depositCode: depositRefFromUrl,
                ...(paymentCode && paymentCode !== depositRefFromUrl ? { paymentCode } : {}),
                ...(sid ? { sid } : {}),
              },
            },
          );
          setResult(verifiedDeposit);
          return;
        }

        const verified = await apiFetch<VerifySifaloResponse>('/customer/payments/sifalo/verify', {
          method: 'POST',
          token,
          body: {
            orderCode: orderCode || paymentCode,
            ...(paymentCode ? { paymentCode } : {}),
            ...(sid ? { sid } : {}),
          },
        });
        setResult(verified);
      } catch (err) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to verify payment status with SSoma server.',
        );
      } finally {
        setLoading(false);
        setRetrying(false);
      }
    },
    [
      getToken,
      orderCode,
      paymentCode,
      depositIdParam,
      depositRefFromUrl,
      isDepositReturn,
      sid,
      cancelledFlag,
    ],
  );

  useEffect(() => {
    if (!isConfigured || !isLoaded) return;
    if (!isSignedIn) {
      setLoading(false);
      return;
    }
    void runVerify(cancelledFlag);
  }, [isConfigured, isLoaded, isSignedIn, runVerify, cancelledFlag]);

  // Bounded polling when payment is still PROCESSING (code 603)
  useEffect(() => {
    if (!result || (result.status !== 'PROCESSING' && result.status !== 'PENDING')) return;
    if (pollCountRef.current >= 12) return;

    const timer = setTimeout(() => {
      pollCountRef.current += 1;
      void runVerify(false);
    }, 4000);
    return () => clearTimeout(timer);
  }, [result, runVerify]);

  async function handleCancel() {
    if (!result?.payment.orderCode) return;
    setRetrying(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) return;
      const isWalletCancel =
        result.payment.purpose === 'WALLET_TOPUP' || result.payment.orderCode.startsWith('DEP-');
      if (isWalletCancel) {
        const cancelRes = await apiFetch<{
          deposit: { depositCode: string; paymentCode: string; amount: number; currency: string };
          status: string;
          alreadyCredited: boolean;
        }>('/customer/wallet/topup/cancel', {
          method: 'POST',
          token,
          body: {
            depositCode: result.payment.depositCode || result.payment.orderCode,
            ...(sid || result.payment.providerSid
              ? { sid: sid || result.payment.providerSid || undefined }
              : {}),
          },
        });
        setResult({
          payment: {
            ...result.payment,
            status: cancelRes.status as CustomerPaymentItem['status'],
          },
          status: cancelRes.status,
          orderStatus: cancelRes.alreadyCredited ? 'COMPLETED' : 'CANCELLED',
          autoVerified: cancelRes.alreadyCredited,
        });
        return;
      }

      const cancelRes = await apiFetch<{
        payment: CustomerPaymentItem;
        status: string;
        alreadyPaid: boolean;
      }>('/customer/payments/cancel', {
        method: 'POST',
        token,
        body: {
          orderCode: result.payment.orderCode,
          ...(sid || result.payment.providerSid
            ? { sid: sid || result.payment.providerSid || undefined }
            : {}),
        },
      });
      setResult({
        payment: cancelRes.payment,
        status: cancelRes.status,
        orderStatus: cancelRes.alreadyPaid ? 'PAID' : 'CANCELLED',
        autoVerified: cancelRes.alreadyPaid,
      });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to cancel payment.');
    } finally {
      setRetrying(false);
    }
  }

  if (!isConfigured) {
    return <AuthSetupGate title="Sifalo Pay Verification — Clerk Configuration Required" />;
  }

  if (!isLoaded || loading) {
    return (
      <div className="ssoma-container max-w-xl py-20">
        <div className="ssoma-card p-8 text-center">
          <Loader2 className="mx-auto h-9 w-9 animate-spin text-[#4F46E5] dark:text-[#818CF8]" />
          <h1 className="mt-4 font-display text-xl font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
            Verifying Sifalo Pay Transaction...
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            SSoma is performing server-to-server verification directly with Sifalo Pay before
            unlocking fulfillment.
          </p>
        </div>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="ssoma-container max-w-lg py-20 text-center">
        <div className="ssoma-card p-8">
          <ShieldCheck className="mx-auto h-9 w-9 text-[#4F46E5] dark:text-[#818CF8]" />
          <h1 className="mt-4 font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Sign In to Confirm Payment
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Please sign in with the SSoma account that placed this order to complete server-side
            verification and view your digital delivery.
          </p>
          <Link
            href={`/sign-in?redirect_url=${encodeURIComponent(
              `/checkout/sifalo-return?${searchParams.toString()}`,
            )}`}
            className="ssoma-btn-primary mt-6"
          >
            Sign In
          </Link>
        </div>
      </div>
    );
  }

  const pay = result?.payment;
  const st = paymentStatusBadge(result?.status);
  const resolvedOrderCode = pay?.orderCode || orderCode;
  const isWalletTopUp =
    pay?.purpose === 'WALLET_TOPUP' || resolvedOrderCode.startsWith('DEP-');

  return (
    <div className="ssoma-container max-w-xl py-14 sm:py-20">
      <div className="ssoma-card p-6 sm:p-8">
        <div className="text-center">
          {result?.status === 'COMPLETED' ? (
            <CheckCircle2 className="mx-auto h-12 w-12 text-[#16A34A]" />
          ) : result?.status === 'FAILED' || result?.status === 'CANCELLED' ? (
            <XCircle className="mx-auto h-12 w-12 text-[#DC2626]" />
          ) : result?.status === 'EXPIRED' ? (
            <AlertTriangle className="mx-auto h-12 w-12 text-[#D97706]" />
          ) : (
            <Clock className="mx-auto h-12 w-12 text-[#4F46E5] dark:text-[#818CF8]" />
          )}

          <div className="mt-4 inline-flex items-center">
            <span
              className={`rounded-md border px-2.5 py-0.5 text-xs font-bold ${toneClasses(st.tone)}`}
            >
              {st.label}
            </span>
          </div>

          <h1 className="mt-3 font-display text-2xl font-extrabold text-[#0F172A] dark:text-white">
            {result?.status === 'COMPLETED'
              ? isWalletTopUp
                ? 'Wallet Top-Up Verified & Credited'
                : 'Payment Verified & Confirmed'
              : result?.status === 'PROCESSING'
                ? 'Waiting for Payment Confirmation'
                : result?.status === 'FAILED'
                  ? 'Payment Was Not Completed'
                  : result?.status === 'CANCELLED'
                    ? 'Payment Cancelled'
                    : result?.status === 'EXPIRED'
                      ? 'Payment Session Expired'
                      : 'Verification Pending'}
          </h1>

          {result?.providerMessage && (
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {result.providerMessage}
            </p>
          )}
        </div>

        {pay && (
          <div className="mt-6 space-y-2.5 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] p-4 text-xs dark:border-[#273449] dark:bg-[#0B1120]">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">
                {isWalletTopUp ? 'Deposit Reference' : 'Order Reference'}
              </span>
              <code className="font-bold text-[#0F172A] dark:text-slate-100">{pay.orderCode}</code>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#475569] dark:text-[#94A3B8]">Transaction ID</span>
              <code className="font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                {pay.providerSid || pay.paymentCode}
              </code>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Method</span>
              <span className="font-semibold text-[#0F172A] dark:text-slate-100">
                {paymentMethodLabel(pay.method, pay.sifaloPaymentType || pay.sifaloGateway)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Amount</span>
              <span className="font-bold tabular-nums text-[#0F172A] dark:text-white">
                {formatUsd(pay.amount, pay.currency)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Date</span>
              <span className="text-slate-700 dark:text-slate-300">
                {formatDateTime(pay.paidAt || pay.verifiedAt || pay.createdAt)}
              </span>
            </div>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
            {error}
          </div>
        )}

        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
          {(result?.status === 'PENDING' || result?.status === 'PROCESSING' || error) && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => {
                setRetrying(true);
                void runVerify(false);
              }}
              className="ssoma-btn-primary"
            >
              <RefreshCw className={`h-4 w-4 ${retrying ? 'animate-spin' : ''}`} />
              {retrying ? 'Checking Sifalo Pay...' : 'Verify Status Now'}
            </button>
          )}

          {resolvedOrderCode && (
            <Link
              href={
                isWalletTopUp
                  ? '/dashboard/wallet'
                  : `/dashboard/orders/${encodeURIComponent(resolvedOrderCode)}`
              }
              className={
                result?.status === 'COMPLETED' ? 'ssoma-btn-primary' : 'ssoma-btn-outline'
              }
            >
              {isWalletTopUp
                ? 'Open My Wallet'
                : result?.status === 'COMPLETED'
                  ? 'Open Digital Delivery Vault'
                  : 'View Order Status'}
              <ArrowRight className="h-4 w-4" />
            </Link>
          )}

          {(result?.status === 'PENDING' || result?.status === 'PROCESSING') && pay?.orderCode && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void handleCancel()}
              className="ssoma-btn-outline text-red-600 hover:border-red-300 dark:text-red-400 dark:hover:border-red-700"
            >
              Cancel Payment
            </button>
          )}

          {(result?.status === 'FAILED' ||
            result?.status === 'CANCELLED' ||
            result?.status === 'EXPIRED') && (
            <Link href="/products" className="ssoma-btn-primary">
              Browse Products
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

export default function SifaloReturnPage() {
  return (
    <Suspense
      fallback={
        <div className="ssoma-container max-w-xl py-20">
          <div className="ssoma-card animate-pulse p-8 text-center">
            <div className="mx-auto h-10 w-10 rounded-full bg-slate-200 dark:bg-slate-800" />
            <div className="mx-auto mt-4 h-6 w-48 rounded bg-slate-200 dark:bg-slate-800" />
          </div>
        </div>
      }
    >
      <SifaloReturnInner />
    </Suspense>
  );
}
