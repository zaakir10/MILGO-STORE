'use client';

import React, { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useSsomaAuth } from '@/components/providers/AuthProvider';
import { AuthSetupGate } from '@/components/providers/AuthSetupGate';
import { useCart } from '@/components/providers/CartProvider';
import {
  apiFetch,
  ApiClientError,
  type CustomerOrder,
  type CustomerWalletOverview,
  type PaymentMethodId,
  type PublicPlatformConfig,
  type PublicProduct,
  type SifaloChannelInfo,
  type WalletSummary,
} from '@/lib/api';
import {
  deliveryTypeLabel,
  formatUsd,
  paymentStatusBadge,
  toneClasses,
} from '@/lib/format';
import {
  CheckoutPaymentSelector,
  getSelectedPaymentDisplayName,
  resolveSifaloChannelsFromConfig,
  type SifaloGatewayId,
} from '@/components/checkout/CheckoutPaymentSelector';

interface InitiatedPaymentResponse {
  payment: {
    paymentCode: string;
    orderCode: string;
    method: PaymentMethodId;
    binanceMode?: 'BINANCE_PAY' | 'USDT_WALLET';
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
    prepayId?: string;
    gateway?: string;
    sid?: string;
    code?: string;
    network?: 'TRC20' | 'BEP20' | 'ERC20';
    token?: string;
    tokenContract?: string;
    recipientWallet?: string;
    walletConfigured?: boolean;
    automatedVerificationEnabled?: boolean;
    amountUsd?: string;
    amountUsdt?: string;
    paymentReference?: string;
    message?: string;
    steps?: string[];
  };
}

function CheckoutSkeleton() {
  return (
    <div className="ssoma-container max-w-5xl py-12 animate-pulse">
      <div className="h-4 w-32 rounded bg-slate-200 dark:bg-slate-800" />
      <div className="mt-4 h-8 w-56 rounded-xl bg-slate-200 dark:bg-slate-800" />
      <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="h-96 rounded-2xl border border-[#E2E8F0] bg-white dark:border-[#273449] dark:bg-[#111827] lg:col-span-7" />
        <div className="h-72 rounded-2xl border border-[#E2E8F0] bg-white dark:border-[#273449] dark:bg-[#111827] lg:col-span-5" />
      </div>
    </div>
  );
}

function CheckoutInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isConfigured, isLoaded, isSignedIn, getToken } = useSsomaAuth();
  const { items: cartItems, removeItem } = useCart();

  const productParam = searchParams.get('product') || '';
  const orderParam = searchParams.get('order') || '';
  const initialQty = Math.max(1, Number(searchParams.get('qty') || '1') || 1);

  const [product, setProduct] = useState<PublicProduct | null>(null);
  const [quantity, setQuantity] = useState<number>(initialQty);
  const [enabledMethods, setEnabledMethods] = useState<PaymentMethodId[]>([
    'SIFALO_PAY',
    'EVC_PLUS',
    'BINANCE',
  ]);
  const [sifaloChannels, setSifaloChannels] = useState<SifaloChannelInfo[]>(() =>
    resolveSifaloChannelsFromConfig({ channels: ['WAAFI', 'EDAHAB', 'PBWALLET', 'CARD'] }),
  );
  const [binanceMode, setBinanceMode] = useState<'BINANCE_PAY' | 'USDT_WALLET'>('USDT_WALLET');
  const [usdtNetwork, setUsdtNetwork] = useState<'TRC20' | 'BEP20' | 'ERC20'>('TRC20');
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethodId>('SIFALO_PAY');
  const [sifaloGateway, setSifaloGateway] = useState<SifaloGatewayId>('waafi');
  const [sifaloConfigured, setSifaloConfigured] = useState<boolean>(true);

  const [loadingProduct, setLoadingProduct] = useState<boolean>(true);
  const [order, setOrder] = useState<CustomerOrder | null>(null);
  const [initiated, setInitiated] = useState<InitiatedPaymentResponse | null>(null);

  const [payerPhone, setPayerPhone] = useState('');
  const [evcReference, setEvcReference] = useState('');
  const [txHash, setTxHash] = useState('');
  const [proofNote, setProofNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [verifyingSifalo, setVerifyingSifalo] = useState(false);
  const [sifaloPollTick, setSifaloPollTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [walletEnabled, setWalletEnabled] = useState<boolean>(true);
  const [walletSummary, setWalletSummary] = useState<WalletSummary | null>(null);
  const [loadingWallet, setLoadingWallet] = useState<boolean>(false);
  const walletAttemptKeyRef = useRef<string | null>(null);

  useEffect(() => {
    walletAttemptKeyRef.current = null;
  }, [productParam, quantity]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) {
      setWalletSummary(null);
      return;
    }
    let active = true;
    async function loadWallet() {
      setLoadingWallet(true);
      try {
        const token = await getToken();
        if (!token || !active) return;
        const overview = await apiFetch<CustomerWalletOverview>('/customer/wallet', { token });
        if (active) setWalletSummary(overview.wallet);
      } catch {
        // Non-blocking fallback
      } finally {
        if (active) setLoadingWallet(false);
      }
    }
    void loadWallet();
    return () => {
      active = false;
    };
  }, [isLoaded, isSignedIn, getToken]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoadingProduct(true);
      try {
        const cfg = await apiFetch<PublicPlatformConfig>('/config');
        if (active && cfg.enabledPaymentMethods?.length > 0) {
          setEnabledMethods(cfg.enabledPaymentMethods);
          const sifaloReady = cfg.paymentModes?.sifaloPay?.configured !== false;
          const resolvedChannels = resolveSifaloChannelsFromConfig(cfg.paymentModes?.sifaloPay);
          if (typeof cfg.walletEnabled === 'boolean') setWalletEnabled(cfg.walletEnabled);
          setSifaloConfigured(sifaloReady);
          setSifaloChannels(resolvedChannels);
          if (cfg.paymentModes?.binance) setBinanceMode(cfg.paymentModes.binance);
          if (cfg.paymentModes?.usdtNetwork) setUsdtNetwork(cfg.paymentModes.usdtNetwork);

          if (
            cfg.enabledPaymentMethods.includes('SIFALO_PAY') &&
            sifaloReady &&
            resolvedChannels.length > 0
          ) {
            setSelectedMethod('SIFALO_PAY');
            setSifaloGateway(resolvedChannels[0]!.gateway);
          } else {
            setSelectedMethod(cfg.enabledPaymentMethods[0]!);
          }
        }

        if (orderParam) {
          if (!isLoaded) return;
          if (isSignedIn) {
            const token = await getToken();
            if (token) {
              const existingOrder = await apiFetch<CustomerOrder>(
                `/customer/orders/${encodeURIComponent(orderParam)}`,
                { token, cache: 'no-store' },
              );
              if (!active) return;

              if (
                existingOrder.paymentVerified ||
                ['PAID', 'PROCESSING', 'DELIVERED', 'REFUNDED'].includes(existingOrder.status)
              ) {
                router.replace(
                  `/dashboard/orders/${encodeURIComponent(existingOrder.orderCode)}`,
                );
                return;
              }

              setOrder(existingOrder);
              setQuantity(existingOrder.quantity || 1);
              if (
                existingOrder.paymentMethod &&
                existingOrder.paymentMethod !== 'WALLET'
              ) {
                setSelectedMethod(existingOrder.paymentMethod);
              }

              const prodRef = existingOrder.productSlug || existingOrder.productId;
              const prod = await apiFetch<PublicProduct>(
                `/catalog/products/${encodeURIComponent(prodRef)}`,
              ).catch(() => null);
              if (active) {
                if (prod) {
                  setProduct(prod);
                } else {
                  setProduct({
                    id: existingOrder.productId,
                    slug: existingOrder.productSlug || existingOrder.productId,
                    name: existingOrder.productName,
                    shortDescription: '',
                    description: '',
                    benefits: [],
                    features: [],
                    image: existingOrder.productImage || '',
                    price: existingOrder.unitPrice,
                    currency: existingOrder.currency,
                    availability: 'IN_STOCK',
                    deliveryType: existingOrder.deliveryType ?? 'COUPON',
                    deliveryInstructions: '',
                    isFeatured: false,
                    isPopular: false,
                    minQuantity: existingOrder.quantity,
                    maxQuantity: existingOrder.quantity,
                  });
                }
              }
            }
          }
        } else if (productParam) {
          const prod = await apiFetch<PublicProduct>(
            `/catalog/products/${encodeURIComponent(productParam)}`,
          );
          if (active) {
            setProduct(prod);
            const boundedQty = Math.min(
              prod.maxQuantity || 5,
              Math.max(prod.minQuantity || 1, initialQty),
            );
            setQuantity(boundedQty);
          }
        }
      } catch (err) {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Unable to load checkout details.');
        }
      } finally {
        if (active) setLoadingProduct(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [productParam, orderParam, initialQty, isLoaded, isSignedIn, getToken, router]);

  function copyValue(label: string, val: string) {
    void navigator.clipboard?.writeText(val);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 1800);
  }

  function handleSelectPaymentOption(method: PaymentMethodId, gateway?: SifaloGatewayId) {
    setError(null);
    setSelectedMethod(method);
    if (method === 'SIFALO_PAY' && gateway) {
      setSifaloGateway(gateway);
    }
  }

  async function handleCreateAndInitiatePayment() {
    if (!product || submitting) return;

    if (selectedMethod === 'SIFALO_PAY') {
      const ch = sifaloChannels.find((c) => c.gateway === sifaloGateway);
      if (ch?.requiresAccount && !payerPhone.trim()) {
        setError(`Please enter your ${ch.accountLabel || `${ch.name} number`} to continue.`);
        return;
      }
    }

    setError(null);
    setSubmitting(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Please sign in to place an order.');

      if (selectedMethod === 'WALLET') {
        if (!walletAttemptKeyRef.current) {
          walletAttemptKeyRef.current = `wal_chk_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        }
        const walletOrder = await apiFetch<CustomerOrder>('/customer/orders', {
          method: 'POST',
          token,
          body: {
            productIdOrSlug: product.slug,
            quantity,
            paymentMethod: 'WALLET',
            idempotencyKey: walletAttemptKeyRef.current,
          },
        });
        setOrder(walletOrder);
        removeItem(product.id);
        router.push(`/dashboard/orders/${encodeURIComponent(walletOrder.orderCode)}`);
        return;
      }

      let currentOrder = order;
      if (!currentOrder) {
        currentOrder = await apiFetch<CustomerOrder>('/customer/orders', {
          method: 'POST',
          token,
          body: {
            productIdOrSlug: product.slug,
            quantity,
            paymentMethod: selectedMethod,
          },
        });
        setOrder(currentOrder);
        removeItem(product.id);
      }

      const initPayload = {
        orderCode: currentOrder.orderCode,
        method: selectedMethod,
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

      let initRes: InitiatedPaymentResponse;
      try {
        initRes = await apiFetch<InitiatedPaymentResponse>('/customer/payments/initiate', {
          method: 'POST',
          token,
          timeoutMs: 25_000,
          body: initPayload,
        });
      } catch (initErr) {
        if (
          initErr instanceof ApiClientError &&
          (initErr.code === 'REQUEST_TIMEOUT' || initErr.code === 'NETWORK_ERROR')
        ) {
          // Safe idempotent check: recover existing payment session before surfacing error
          initRes = await apiFetch<InitiatedPaymentResponse>('/customer/payments/initiate', {
            method: 'POST',
            token,
            timeoutMs: 25_000,
            body: initPayload,
          });
        } else {
          throw initErr;
        }
      }

      setSifaloPollTick(0);
      setInitiated(initRes);

      if (initRes.payment.status === 'COMPLETED') {
        router.push(`/dashboard/orders/${encodeURIComponent(currentOrder.orderCode)}`);
      }
    } catch (err) {
      if (selectedMethod === 'WALLET') {
        try {
          const freshToken = await getToken();
          if (freshToken) {
            const refreshed = await apiFetch<CustomerWalletOverview>('/customer/wallet', {
              token: freshToken,
            });
            setWalletSummary(refreshed.wallet);
          }
        } catch {
          // ignore refresh failure
        }
      }
      setError(err instanceof Error ? err.message : 'Failed to initiate order checkout.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifySifaloNow(opts?: { silent?: boolean }) {
    if (!order || !initiated || verifyingSifalo) return;
    setVerifyingSifalo(true);
    if (!opts?.silent) setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Authentication session expired. Please sign in again.');

      const res = await apiFetch<{
        payment: InitiatedPaymentResponse['payment'];
        status: string;
        providerMessage?: string;
      }>('/customer/payments/sifalo/verify', {
        method: 'POST',
        token,
        timeoutMs: 25_000,
        body: {
          orderCode: order.orderCode,
          paymentCode: initiated.payment.paymentCode,
          ...(initiated.payment.providerSid ? { sid: initiated.payment.providerSid } : {}),
        },
      });

      setInitiated((prev) =>
        prev
          ? {
              ...prev,
              payment: res.payment,
              instructions: {
                ...prev.instructions,
                message: res.providerMessage ?? prev.instructions.message,
                mode:
                  res.status === 'FAILED'
                    ? 'SIFALO_FAILED'
                    : res.status === 'COMPLETED'
                      ? 'GATEWAY_COMPLETED'
                      : prev.instructions.mode,
              },
            }
          : prev,
      );

      if (res.status === 'COMPLETED') {
        router.push(`/dashboard/orders/${encodeURIComponent(order.orderCode)}`);
      }
    } catch (err) {
      if (!opts?.silent) {
        setError(
          err instanceof ApiClientError ? err.message : 'Unable to verify Sifalo Pay transaction.',
        );
      }
    } finally {
      setVerifyingSifalo(false);
    }
  }

  async function handleCancelSifaloPayment() {
    if (!order || !initiated || verifyingSifalo) return;
    setVerifyingSifalo(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) return;
      const res = await apiFetch<{
        payment: InitiatedPaymentResponse['payment'];
        status: string;
        alreadyPaid: boolean;
      }>('/customer/payments/cancel', {
        method: 'POST',
        token,
        body: {
          orderCode: order.orderCode,
          ...(initiated.payment.providerSid ? { sid: initiated.payment.providerSid } : {}),
          reason: 'Cancelled by customer at checkout',
        },
      });

      setInitiated((prev) => (prev ? { ...prev, payment: res.payment } : prev));
      if (res.alreadyPaid) {
        router.push(`/dashboard/orders/${encodeURIComponent(order.orderCode)}`);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to cancel payment.');
    } finally {
      setVerifyingSifalo(false);
    }
  }

  // Automatic bounded polling while direct Sifalo e-wallet payment is PROCESSING (up to ~3 minutes)
  useEffect(() => {
    if (
      !initiated ||
      selectedMethod !== 'SIFALO_PAY' ||
      initiated.payment.status !== 'PROCESSING' ||
      !order ||
      sifaloPollTick >= 40
    ) {
      return;
    }

    const timer = setTimeout(() => {
      setSifaloPollTick((prev) => prev + 1);
      void handleVerifySifaloNow({ silent: true });
    }, 4500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initiated?.payment.status, selectedMethod, order?.orderCode, sifaloPollTick]);

  async function handleSubmitVerification(e: React.FormEvent) {
    e.preventDefault();
    if (!order || !initiated || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Authentication session expired. Please sign in again.');

      await apiFetch('/customer/payments/claim', {
        method: 'POST',
        token,
        body: {
          orderCode: order.orderCode,
          ...(selectedMethod === 'EVC_PLUS'
            ? {
                reference: evcReference.trim(),
                payerPhone: payerPhone.trim() || undefined,
              }
            : {
                txHash: txHash.trim() || undefined,
                network: initiated.instructions.network,
              }),
          ...(proofNote.trim() ? { proofNote: proofNote.trim() } : {}),
        },
      });

      router.push(`/dashboard/orders/${encodeURIComponent(order.orderCode)}`);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Payment verification failed. Double-check your reference or hash.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (!isConfigured) {
    return <AuthSetupGate title="Checkout — Clerk Authentication Required" />;
  }

  if (!isLoaded || loadingProduct) {
    return <CheckoutSkeleton />;
  }

  if (!isSignedIn) {
    return (
      <div className="ssoma-container max-w-lg py-20 text-center">
        <div className="ssoma-card p-8">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
            <Lock className="h-6 w-6" />
          </span>
          <h1 className="mt-4 font-display text-xl font-bold text-[#0F172A] dark:text-slate-100">
            Sign In to Complete Purchase
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            An authenticated SSoma account ensures your encrypted digital delivery is linked
            exclusively to your profile.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Link
              href={`/sign-in?redirect_url=${encodeURIComponent(
                productParam
                  ? `/checkout?product=${productParam}&qty=${initialQty}`
                  : '/checkout',
              )}`}
              className="ssoma-btn-primary"
            >
              Sign In
            </Link>
            <Link href="/sign-up" className="ssoma-btn-outline">
              Create Account
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="ssoma-container max-w-2xl py-16">
        <div className="ssoma-card p-8">
          {cartItems.length > 0 ? (
            <div>
              <h1 className="font-display text-xl font-extrabold text-[#0F172A] dark:text-slate-100">
                Select a Cart Item to Checkout
              </h1>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Each digital item receives its own unique verified settlement order code and encrypted
                delivery vault.
              </p>
              <div className="mt-6 space-y-3">
                {cartItems.map((ci) => (
                  <div
                    key={ci.productId}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/70 p-4 dark:border-[#273449] dark:bg-[#0B1120] sm:flex-row sm:items-center"
                  >
                    <div>
                      <p className="text-sm font-bold text-[#0F172A] dark:text-slate-100">
                        {ci.name}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                        Qty {ci.quantity} &middot; {formatUsd(ci.price * ci.quantity, ci.currency)}
                      </p>
                    </div>
                    <Link
                      href={`/checkout?product=${encodeURIComponent(ci.slug)}&qty=${encodeURIComponent(String(ci.quantity))}`}
                      className="ssoma-btn-primary !py-2 !text-xs"
                    >
                      Checkout This Item
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="text-center">
              <h1 className="font-display text-lg font-bold text-[#0F172A] dark:text-slate-100">
                No Product Selected
              </h1>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                Select a digital product from the SSoma catalog to start checkout.
              </p>
              <Link href="/" className="ssoma-btn-primary mt-6">
                Browse Store
              </Link>
            </div>
          )}
        </div>
      </div>
    );
  }

  const activeBulkTier =
    product.bulkDiscountEnabled && product.bulkPricingTiers && product.bulkPricingTiers.length > 0
      ? [...product.bulkPricingTiers]
          .filter((t) => quantity >= t.minQuantity)
          .sort((a, b) => b.minQuantity - a.minQuantity)[0]
      : undefined;
  const effectiveUnitMinor = activeBulkTier ? activeBulkTier.unitPrice : product.price;
  const totalMinor = order ? order.amount : effectiveUnitMinor * quantity;
  const deliveryMeta = deliveryTypeLabel(product.deliveryType);
  const currentStep = initiated ? 3 : 2;

  return (
    <div className="ssoma-container max-w-5xl py-10 sm:py-14">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/products/${product.slug}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#475569] transition-colors hover:text-[#4F46E5] dark:text-[#94A3B8] dark:hover:text-[#818CF8]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Product
        </Link>

        {/* Visual Stepper */}
        <ol
          aria-label="Checkout progress"
          className="flex items-center gap-2 text-xs font-semibold"
        >
          {[
            { num: 1, label: 'Product' },
            { num: 2, label: 'Payment Method' },
            { num: 3, label: 'Complete & Verify' },
          ].map((st, i) => {
            const done = currentStep > st.num;
            const active = currentStep === st.num;
            return (
              <React.Fragment key={st.num}>
                {i > 0 && <span className="h-px w-4 bg-[#E2E8F0] dark:bg-[#273449]" />}
                <li
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ${
                    active
                      ? 'bg-[#4F46E5] text-white'
                      : done
                        ? 'bg-emerald-50 text-[#16A34A] dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-[#F1F5F9] text-[#475569] dark:bg-[#1E293B] dark:text-[#94A3B8]'
                  }`}
                >
                  <span className="text-[11px]">{st.num}.</span>
                  <span className="hidden sm:inline">{st.label}</span>
                </li>
              </React.Fragment>
            );
          })}
        </ol>
      </div>

      <h1 className="mt-5 font-display text-2xl font-extrabold text-[#0F172A] dark:text-white sm:text-3xl">
        Secure Checkout
      </h1>
      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
        Orders unlock encrypted digital fulfillment immediately upon server-side settlement verification.
      </p>

      <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Payment Method & Active Payment Settlement */}
        <div className="space-y-6 lg:col-span-7">
          {/* Method Picker */}
          <div className="ssoma-card p-6">
            {order && !initiated && (
              <div
                role="status"
                className="mb-4 rounded-xl border border-[#4F46E5]/25 bg-[#EEF2FF]/70 p-3.5 text-xs text-[#312E81] dark:border-[#818CF8]/30 dark:bg-[#4F46E5]/15 dark:text-[#C7D2FE]"
              >
                <p className="font-bold">
                  Completing Payment for Existing Order {order.orderCode}
                </p>
                <p className="mt-0.5 leading-relaxed">
                  {order.status === 'FAILED'
                    ? 'Your previous payment attempt was not collected. Choose a payment method below to complete this order safely without creating a duplicate order.'
                    : 'Choose or switch your payment method below to complete this existing order.'}
                </p>
              </div>
            )}
            <h2 className="mb-4 text-xs font-bold uppercase tracking-wider text-[#4F46E5] dark:text-[#818CF8]">
              {initiated
                ? `Selected Payment Method · ${getSelectedPaymentDisplayName(
                    selectedMethod,
                    sifaloGateway,
                    sifaloChannels,
                  )}`
                : 'Step 2 · Choose Payment Method'}
            </h2>

            <CheckoutPaymentSelector
              enabledMethods={enabledMethods}
              sifaloChannels={sifaloChannels}
              sifaloConfigured={sifaloConfigured}
              binanceMode={binanceMode}
              usdtNetwork={usdtNetwork}
              selectedMethod={selectedMethod}
              selectedSifaloGateway={sifaloGateway}
              payerPhone={payerPhone}
              disabled={Boolean(initiated)}
              submitting={submitting}
              onSelectOption={handleSelectPaymentOption}
              onPayerPhoneChange={setPayerPhone}
              onContinue={() => void handleCreateAndInitiatePayment()}
              walletOption={
                walletEnabled && isSignedIn && !order
                  ? {
                      availableBalanceMinor: walletSummary?.availableBalanceMinor ?? 0,
                      totalAmountMinor: totalMinor,
                      isFrozen: walletSummary?.isFrozen ?? false,
                      loading: loadingWallet && !walletSummary,
                      topUpHref: '/dashboard/wallet?topup=1',
                    }
                  : undefined
              }
            />
          </div>

          {/* Step 3A: Sifalo Pay Settlement */}
          {initiated && order && selectedMethod === 'SIFALO_PAY' && (
            <div className="ssoma-card space-y-5 p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-4 dark:border-[#273449]">
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#4F46E5] dark:text-[#818CF8]">
                    Step 3 &middot; Complete{' '}
                    {getSelectedPaymentDisplayName(selectedMethod, sifaloGateway, sifaloChannels)}{' '}
                    Payment
                  </h2>
                  <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
                    Order{' '}
                    <code className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      {order.orderCode}
                    </code>{' '}
                    &middot; Ref{' '}
                    <code className="font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                      {initiated.payment.paymentCode}
                    </code>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${toneClasses(
                      paymentStatusBadge(initiated.payment.status).tone,
                    )}`}
                  >
                    {paymentStatusBadge(initiated.payment.status).label}
                  </span>
                  <span className="text-base font-extrabold tabular-nums text-[#0F172A] dark:text-white">
                    {formatUsd(initiated.payment.amount, initiated.payment.currency)}
                  </span>
                </div>
              </div>

              {initiated.payment.status === 'FAILED' ||
              initiated.payment.status === 'CANCELLED' ? (
                <div className="space-y-4 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                  <div className="flex items-start gap-2.5">
                    <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
                    <div>
                      <p className="font-bold text-red-900 dark:text-red-200">
                        {initiated.payment.status === 'CANCELLED'
                          ? 'Payment Cancelled'
                          : 'Payment Declined / Failed'}
                      </p>
                      <p className="mt-1 leading-relaxed">
                        {initiated.instructions.message ||
                          'The payment request was not approved. You can review your order or place a new checkout session.'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setInitiated(null);
                        setError(null);
                      }}
                      className="ssoma-btn-primary !py-2 !text-xs"
                    >
                      Try Another Payment Method
                    </button>
                    <Link
                      href={`/dashboard/orders/${encodeURIComponent(order.orderCode)}`}
                      className="ssoma-btn-outline !py-2 !text-xs"
                    >
                      View Order Status
                    </Link>
                    <Link href="/products" className="ssoma-btn-outline !py-2 !text-xs">
                      Return to Store
                    </Link>
                  </div>
                </div>
              ) : initiated.instructions.mode === 'SIFALO_HOSTED_CHECKOUT' &&
                initiated.instructions.checkoutUrl ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-[#4F46E5]/20 bg-[#EEF2FF] p-4 dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/15">
                    <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Official Sifalo Pay Encrypted Checkout Ready
                    </p>
                    <p className="mt-1 text-xs text-[#475569] dark:text-[#94A3B8]">
                      Complete your payment via Visa, Mastercard, Waafi (EVC Plus / ZAAD / SAHAL),
                      eDahab, or Premier Wallet on Sifalo Pay&apos;s secure page.
                    </p>
                    <a
                      href={initiated.instructions.checkoutUrl}
                      className="ssoma-btn-primary mt-4 w-full"
                    >
                      Proceed to Sifalo Pay Checkout
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>

                  {initiated.instructions.steps && (
                    <ol className="space-y-1.5 text-xs text-[#475569] dark:text-[#94A3B8]">
                      {initiated.instructions.steps.map((s, idx) => (
                        <li key={s}>
                          <span className="font-bold text-[#4F46E5] dark:text-[#818CF8]">
                            {idx + 1}.
                          </span>{' '}
                          {s}
                        </li>
                      ))}
                    </ol>
                  )}

                  <div className="flex flex-wrap gap-3 pt-1">
                    <button
                      type="button"
                      disabled={verifyingSifalo}
                      onClick={() => void handleVerifySifaloNow()}
                      className="ssoma-btn-primary flex-1 !py-2.5"
                    >
                      <RefreshCw className={`h-4 w-4 ${verifyingSifalo ? 'animate-spin' : ''}`} />
                      {verifyingSifalo ? 'Checking Sifalo Pay...' : 'I Already Paid — Verify Now'}
                    </button>
                    <button
                      type="button"
                      disabled={verifyingSifalo}
                      onClick={() => void handleCancelSifaloPayment()}
                      className="ssoma-btn-outline !py-2.5 !text-xs text-red-600 hover:border-red-300 dark:text-red-400 dark:hover:border-red-700"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-xl border border-[#4F46E5]/20 bg-[#EEF2FF] p-4 dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/15">
                    <div className="flex items-start gap-2.5">
                      <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-[#4F46E5] dark:text-[#818CF8]" />
                      <div className="text-xs">
                        <p className="font-bold text-[#0F172A] dark:text-slate-100">
                          Processing Mobile Wallet Payment ({initiated.instructions.gateway?.toUpperCase()})
                        </p>
                        <p className="mt-1 text-slate-600 dark:text-slate-300">
                          {initiated.instructions.message ||
                            'Check your phone and enter your wallet PIN to authorize the payment. SSoma checks verification automatically.'}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      disabled={verifyingSifalo}
                      onClick={() => void handleVerifySifaloNow()}
                      className="ssoma-btn-primary flex-1 !py-2.5"
                    >
                      <RefreshCw className={`h-4 w-4 ${verifyingSifalo ? 'animate-spin' : ''}`} />
                      {verifyingSifalo ? 'Verifying...' : 'Verify Payment Status'}
                    </button>
                    <button
                      type="button"
                      disabled={verifyingSifalo}
                      onClick={() => void handleCancelSifaloPayment()}
                      className="ssoma-btn-outline !py-2.5 !text-xs text-red-600 hover:border-red-300 dark:text-red-400 dark:hover:border-red-700"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Step 3B: EVC Plus / Binance Verification */}
          {initiated && order && selectedMethod !== 'SIFALO_PAY' && (
            <form onSubmit={handleSubmitVerification} className="ssoma-card space-y-5 p-6">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-4 dark:border-[#273449]">
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#4F46E5] dark:text-[#818CF8]">
                    Step 3 &middot; Complete{' '}
                    {getSelectedPaymentDisplayName(selectedMethod, sifaloGateway, sifaloChannels)}{' '}
                    Settlement
                  </h2>
                  <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
                    Order{' '}
                    <code className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      {order.orderCode}
                    </code>{' '}
                    &middot; Ref{' '}
                    <code className="font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                      {initiated.payment.paymentCode}
                    </code>
                  </p>
                </div>
                <span className="text-base font-extrabold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatUsd(initiated.payment.amount, initiated.payment.currency)}
                </span>
              </div>

              {selectedMethod === 'EVC_PLUS' && initiated.instructions.ussdDial && (
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] p-4 dark:border-[#273449] dark:bg-[#0B1120]">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                    Dial USSD From Your EVC Plus Line
                  </p>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <code className="text-base font-bold text-[#4F46E5] dark:text-[#818CF8]">
                      {initiated.instructions.ussdDial}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyValue('ussd', initiated.instructions.ussdDial!)}
                      className="ssoma-btn-outline !px-2.5 !py-1 !text-xs"
                    >
                      {copiedField === 'ussd' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      Copy
                    </button>
                  </div>
                </div>
              )}

              {selectedMethod === 'BINANCE' &&
                initiated.instructions.mode === 'BINANCE_PAY' &&
                initiated.instructions.checkoutUrl && (
                  <div className="rounded-xl border border-[#4F46E5]/20 bg-[#EEF2FF] p-4 dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/15">
                    <p className="text-xs font-semibold text-[#0F172A] dark:text-slate-100">
                      Official Binance Pay Merchant Checkout
                    </p>
                    <a
                      href={initiated.instructions.checkoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ssoma-btn-primary mt-3 w-full"
                    >
                      Open Binance Pay Checkout
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>
                )}

              {selectedMethod === 'BINANCE' && initiated.instructions.mode === 'USDT_WALLET' && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-[#0B1120]">
                  <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span>
                      Send strictly <strong>USDT</strong> on the{' '}
                      <strong>{initiated.instructions.network}</strong> network. Sending other tokens
                      or wrong networks causes irreversible loss.
                    </span>
                  </div>

                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Network &amp; Official Contract
                    </p>
                    <p className="mt-0.5 text-xs font-medium text-[#0F172A] dark:text-slate-100">
                      {initiated.instructions.network} &middot;{' '}
                      <code className="text-slate-600 dark:text-slate-400">
                        {initiated.instructions.tokenContract}
                      </code>
                    </p>
                  </div>

                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      SSoma Treasury Recipient Wallet
                    </p>
                    <div className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 dark:border-[#273449] dark:bg-[#111827]">
                      <code className="break-all text-xs font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                        {initiated.instructions.recipientWallet}
                      </code>
                      {initiated.instructions.recipientWallet && (
                        <button
                          type="button"
                          onClick={() =>
                            copyValue('wallet', initiated.instructions.recipientWallet!)
                          }
                          className="ssoma-btn-outline shrink-0 !px-2 !py-1 !text-xs"
                        >
                          {copiedField === 'wallet' ? 'Copied' : 'Copy'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {initiated.instructions.steps && initiated.instructions.steps.length > 0 && (
                <ol className="space-y-1.5 text-xs text-[#475569] dark:text-[#94A3B8]">
                  {initiated.instructions.steps.map((s, idx) => (
                    <li key={s}>
                      <span className="font-bold text-[#4F46E5] dark:text-[#818CF8]">
                        {idx + 1}.
                      </span>{' '}
                      {s}
                    </li>
                  ))}
                </ol>
              )}

              {selectedMethod === 'EVC_PLUS' ? (
                <div className="space-y-4 pt-2">
                  <div>
                    <label htmlFor="evcPhone" className="ssoma-label">
                      Sender EVC Plus Phone Number
                    </label>
                    <input
                      id="evcPhone"
                      type="tel"
                      required
                      value={payerPhone}
                      onChange={(e) => setPayerPhone(e.target.value)}
                      placeholder="0615XXXXXX"
                      className="ssoma-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="evcRef" className="ssoma-label">
                      Official EVC Transaction Reference / SMS ID
                    </label>
                    <input
                      id="evcRef"
                      type="text"
                      required
                      value={evcReference}
                      onChange={(e) => setEvcReference(e.target.value)}
                      placeholder="Enter transaction reference from EVC confirmation SMS"
                      className="ssoma-input"
                    />
                  </div>
                </div>
              ) : initiated.instructions.mode === 'USDT_WALLET' ? (
                <div className="pt-2">
                  <label htmlFor="txHashInput" className="ssoma-label">
                    Confirmed {initiated.instructions.network} Blockchain Transaction Hash (TxID)
                  </label>
                  <input
                    id="txHashInput"
                    type="text"
                    required
                    value={txHash}
                    onChange={(e) => setTxHash(e.target.value)}
                    placeholder={
                      initiated.instructions.network === 'TRC20'
                        ? '64-character hexadecimal Tron TxID'
                        : '0x... 66-character EVM transaction hash'
                    }
                    className="ssoma-input font-mono text-xs"
                  />
                </div>
              ) : null}

              <div>
                <label htmlFor="proofNote" className="ssoma-label">
                  Optional Note for Operations Team
                </label>
                <input
                  id="proofNote"
                  type="text"
                  value={proofNote}
                  onChange={(e) => setProofNote(e.target.value)}
                  placeholder="Optional reference note (screenshots are not accepted)"
                  className="ssoma-input"
                />
              </div>

              <button type="submit" disabled={submitting} className="ssoma-btn-primary w-full !py-3">
                {submitting ? 'Verifying Settlement...' : 'Submit for Server Verification'}
              </button>
            </form>
          )}

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
              {error}
            </div>
          )}
        </div>

        {/* Right: Sticky Order Summary */}
        <div className="lg:col-span-5">
          <div className="ssoma-card p-6 lg:sticky lg:top-24">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Order Summary
            </h2>

            <div className="mt-4 border-b border-[#E2E8F0] pb-4 dark:border-[#273449]">
              <p className="text-base font-bold text-[#0F172A] dark:text-slate-100">
                {product.name}
              </p>
              <p className="mt-1 text-xs text-[#475569] dark:text-[#94A3B8]">
                Delivery Format:{' '}
                <span className="font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                  {deliveryMeta.label}
                </span>
              </p>
            </div>

            {!initiated && (product.maxQuantity || 1) > 1 && (
              <div className="mt-4">
                <label htmlFor="checkoutQty" className="ssoma-label">
                  Quantity
                </label>
                <select
                  id="checkoutQty"
                  value={quantity}
                  onChange={(e) => setQuantity(Number(e.target.value))}
                  className="ssoma-input"
                >
                  {Array.from(
                    {
                      length: Math.max(
                        1,
                        (product.maxQuantity || 5) - (product.minQuantity || 1) + 1,
                      ),
                    },
                    (_, i) => (product.minQuantity || 1) + i,
                  ).map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? 'Unit' : 'Units'}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="mt-4 space-y-2.5 text-sm">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Unit Price</span>
                <span className="tabular-nums">
                  {formatUsd(product.price, product.currency)}
                </span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Quantity</span>
                <span className="tabular-nums">&times; {order ? order.quantity : quantity}</span>
              </div>
              <div className="flex justify-between border-t border-[#E2E8F0] pt-3 text-base font-bold text-[#0F172A] dark:border-[#273449] dark:text-[#F8FAFC]">
                <span>Total Due</span>
                <span className="tabular-nums text-[#4F46E5] dark:text-[#818CF8]">
                  {formatUsd(totalMinor, product.currency)}
                </span>
              </div>
            </div>

            <div className="mt-6 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] p-3.5 text-xs text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
              <div className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" />
                <p>
                  Customer-submitted references never mark an order paid without verified provider
                  or administrator confirmation.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={<CheckoutSkeleton />}>
      <CheckoutInner />
    </Suspense>
  );
}
