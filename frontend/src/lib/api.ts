import { API_BASE_URL } from './env';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = 'API_ERROR') {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

export interface PublicBulkTier {
  minQuantity: number;
  discountPercent?: number | null;
  unitPrice: number;
}

export interface PublicProduct {
  id: string;
  name: string;
  slug: string;
  shortDescription: string;
  description: string;
  descriptionFormat?: 'HTML' | 'TEXT' | 'MARKDOWN';
  instructions?: string;
  benefits: string[];
  features: string[];
  image: string;
  imageUrl?: string;
  images?: string[];
  localImage?: string;
  imageSource?: 'SUPPLIER' | 'MANUAL' | 'NONE';
  categoryId?: string | null;
  categorySlug?: string | null;
  providerName?: string | null;
  providerKey?: string | null;
  price: number;
  currency: string;
  compareAtPrice?: number | null;
  stockCount?: number;
  stockStatus?: 'IN_STOCK' | 'LIMITED' | 'OUT_OF_STOCK';
  availability: 'IN_STOCK' | 'LIMITED' | 'OUT_OF_STOCK';
  isAvailable?: boolean;
  durationDays?: number | null;
  warrantyEnabled?: boolean;
  warrantyDays?: number | null;
  bulkDiscountEnabled?: boolean;
  bulkPricingTiers?: PublicBulkTier[];
  deliveryType: 'LINK' | 'COUPON' | 'READY_ACCOUNT';
  deliveryInstructions: string;
  minQuantity: number;
  maxQuantity: number;
  isFeatured: boolean;
  isPopular: boolean;
  updatedAt?: string;
}

export interface PublicCategory {
  id: string;
  name: string;
  slug: string;
  description: string;
  image?: string;
  icon: string;
  sortOrder?: number;
  productCount: number;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

export type PaymentMethodId = 'EVC_PLUS' | 'BINANCE' | 'SIFALO_PAY' | 'WALLET';
export type TopUpPaymentMethodId = 'EVC_PLUS' | 'BINANCE' | 'SIFALO_PAY';

export interface WalletSummary {
  id: string;
  userClerkId: string;
  currency: string;
  availableBalanceMinor: number;
  pendingBalanceMinor: number;
  pendingDepositsMinor: number;
  pendingDepositsCount: number;
  totalDepositedMinor: number;
  totalSpentMinor: number;
  totalRefundedMinor: number;
  isFrozen: boolean;
  frozenReason: string;
  lastActivityAt?: string | null;
}

export interface WalletDepositItem {
  _id: string;
  depositId?: string;
  depositCode: string;
  userId?: string;
  userClerkId: string;
  paymentCode?: string;
  paymentProvider?: TopUpPaymentMethodId;
  method: TopUpPaymentMethodId;
  sifaloGateway?: string | null;
  paymentStatus?: PaymentStatusType;
  status: PaymentStatusType;
  amount: number;
  currency: string;
  sifaloSid?: string | null;
  transactionReference?: string | null;
  providerReference?: string | null;
  providerSid?: string | null;
  sifaloPaymentType?: string | null;
  providerResponseCode?: string | null;
  providerResponseMessage?: string | null;
  customerClaim?: {
    reference?: string;
    payerPhone?: string;
    txHash?: string;
    network?: string;
    proofNote?: string;
    proofUrl?: string;
    submittedAt?: string;
  };
  reviewNote?: string | null;
  verificationSource?: string | null;
  verificationAttempts?: number;
  lastVerifiedAt?: string | null;
  lastHttpStatus?: number | null;
  lastWebhookAt?: string | null;
  lastWebhookEventKey?: string | null;
  diagnosticCategory?: string | null;
  confirmedAt?: string | null;
  creditedAt?: string | null;
  createdAt?: string;
}

export interface SifaloDiagnosticEventItem {
  at: string;
  source: 'GATEWAY_INIT' | 'GATEWAY_CHARGE' | 'VERIFY_API' | 'WEBHOOK' | 'TIMEOUT_RECOVERY';
  httpStatus?: number | null;
  durationMs?: number | null;
  providerCode?: string | null;
  providerStatus?: string | null;
  category?: string | null;
  sid?: string | null;
  orderId?: string | null;
  paymentType?: string | null;
  maskedAccount?: string | null;
  amount?: string | null;
  currency?: string | null;
  message?: string | null;
}

export interface AdminWalletDepositDiagnosticsResponse {
  deposit: {
    depositId: string;
    depositCode: string;
    paymentCode: string | null;
    userId: string;
    amount: number;
    amountUsd: string;
    currency: string;
    paymentProvider: TopUpPaymentMethodId;
    paymentStatus: PaymentStatusType;
    isChargeInFlight: boolean;
    sifaloGateway: string | null;
    sifaloPaymentType: string | null;
    sifaloSid: string | null;
    transactionReference: string | null;
    maskedPayerPhone: string | null;
    providerResponseCode: string | null;
    providerResponseMessage: string | null;
    reviewNote: string | null;
    verificationSource: string | null;
    verifiedBy: string | null;
    verificationAttempts: number;
    lastVerifiedAt: string | null;
    lastHttpStatus: number | null;
    lastWebhookAt: string | null;
    lastWebhookEventKey: string | null;
    confirmedAt: string | null;
    createdAt?: string;
    updatedAt?: string;
  };
  environment: {
    mode: 'live' | 'staging';
    gatewayUrl: string;
    verifyUrl: string;
    credentialsConfigured: boolean;
    webhookSecretConfigured: boolean;
    publicWebhookReachable: boolean;
  };
  classification: {
    category: string;
    title: string;
    summary: string;
    operatorGuidance: string;
    canRetryCharge: boolean;
    shouldVerifyFirst: boolean;
  };
  diagnosticEvents: SifaloDiagnosticEventItem[];
  webhookDeliveries: Array<{
    eventKey: string;
    eventType: string | null;
    referenceId: string | null;
    sid: string | null;
    providerCode: string | null;
    providerStatus: string | null;
    providerMessage: string | null;
    signatureVerified: boolean | null;
    receivedAt?: string;
  }>;
  auditTrail: Array<{
    action: string;
    actor: string;
    actorRole: string | null;
    entityType: string;
    entityId: string;
    meta: Record<string, unknown>;
    createdAt?: string;
  }>;
}

export type WalletTransactionType =
  | 'DEPOSIT'
  | 'PURCHASE'
  | 'REFUND'
  | 'ADJUSTMENT_CREDIT'
  | 'ADJUSTMENT_DEBIT';

export interface WalletTransactionItem {
  _id: string;
  transactionCode: string;
  userClerkId: string;
  type: WalletTransactionType;
  direction: 'CREDIT' | 'DEBIT';
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  currency: string;
  status: string;
  reference?: string | null;
  orderCode?: string | null;
  depositCode?: string | null;
  paymentCode?: string | null;
  actor: string;
  note?: string | null;
  createdAt?: string;
}

export interface CustomerWalletOverview {
  wallet: WalletSummary;
  deposits: WalletDepositItem[];
  transactions: WalletTransactionItem[];
}

export type PaymentStatusType =
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'REFUNDED'
  | 'REVIEW';

export interface SifaloChannelInfo {
  code: string;
  gateway: 'checkout' | 'waafi' | 'edahab' | 'pbwallet';
  name: string;
  description: string;
  requiresAccount: boolean;
  accountLabel?: string;
  accountPlaceholder?: string;
}

export interface PublicPlatformConfig {
  siteName: string;
  supportEmail: string;
  supportTelegram: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  walletEnabled?: boolean;
  enabledPaymentMethods: PaymentMethodId[];
  paymentModes: {
    evc: 'GATEWAY' | 'MANUAL_REVIEW';
    binance: 'BINANCE_PAY' | 'USDT_WALLET';
    usdtNetwork: 'TRC20' | 'BEP20' | 'ERC20';
    sifaloPay?: {
      configured: boolean;
      environment: 'live' | 'staging';
      channels: string[];
      channelCatalog?: SifaloChannelInfo[];
    };
  };
}

export interface CustomerPaymentItem {
  _id: string;
  paymentCode: string;
  purpose?: 'ORDER' | 'WALLET_TOPUP';
  orderCode: string;
  depositCode?: string | null;
  userClerkId: string;
  method: PaymentMethodId;
  binanceMode?: string | null;
  sifaloGateway?: string | null;
  sifaloPaymentType?: string | null;
  status: PaymentStatusType;
  amount: number;
  currency: string;
  reference?: string | null;
  providerSid?: string | null;
  providerCheckoutUrl?: string | null;
  providerResponseCode?: string | null;
  providerResponseMessage?: string | null;
  transactionId: string;
  ledgerTransactionId?: string | null;
  payerPhone?: string | null;
  network?: string | null;
  verifiedBy?: string | null;
  verificationSource?: string | null;
  verifiedAt?: string | null;
  paidAt?: string | null;
  cancelledAt?: string | null;
  paymentDate?: string | null;
  createdAt?: string | null;
  customer?: {
    clerkUserId: string;
    email: string | null;
    fullName: string | null;
    phone: string | null;
  };
}

export interface CustomerOrder {
  orderCode: string;
  productId: string;
  productSlug?: string | null;
  productName: string;
  productImage?: string | null;
  quantity: number;
  unitPrice: number;
  amount: number;
  currency: string;
  paymentMethod?: PaymentMethodId | null;
  paymentCode?: string | null;
  paymentStatus?: string | null;
  paymentVerified?: boolean;
  status: string;
  fulfillmentStatus?: string;
  fulfillmentMethod?: 'SUPPLIER_API' | 'MANUAL_INVENTORY' | 'ADMIN_MANUAL' | null;
  manualDeliveryMethod?: 'REDEEM_CODE' | 'ACTIVATION_LINK' | 'ACCOUNT_DETAILS' | 'CUSTOM_INSTRUCTIONS' | null;
  refundStatus?: 'NONE' | 'REFUND_PENDING' | 'REFUNDED';
  emailNotificationStatus?: string;
  deliveryType?: 'LINK' | 'COUPON' | 'READY_ACCOUNT' | null;
  hasDelivery: boolean;
  deliveredAt?: string | null;
  fulfilledAt?: string | null;
  customerStatusMessage?: string | null;
  failureReason?: string | null;
  history: Array<{ status: string; at?: string; note?: string | null }>;
  createdAt?: string;
  updatedAt?: string;
}

function createAbortError(message = 'Request cancelled'): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, 'AbortError');
  }
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export async function apiFetch<T>(
  path: string,
  options?: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    token?: string | null;
    cache?: RequestCache;
    nextRevalidate?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
  },
): Promise<T> {
  if (options?.signal?.aborted) {
    throw createAbortError();
  }

  const url = `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const controller = new AbortController();
  let didTimeout = false;
  const timeoutMs = options?.timeoutMs ?? 15000;
  const timeoutId =
    timeoutMs > 0 && Number.isFinite(timeoutMs)
      ? setTimeout(() => {
          didTimeout = true;
          controller.abort();
        }, timeoutMs)
      : undefined;

  const onParentAbort = () => {
    controller.abort();
  };
  if (options?.signal) {
    options.signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    const res = await fetch(url, {
      method: options?.method ?? 'GET',
      headers,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: options?.cache,
      signal: controller.signal,
      ...(options?.nextRevalidate !== undefined
        ? { next: { revalidate: options.nextRevalidate } }
        : {}),
    });

    const payload = (await res.json().catch((parseErr) => {
      if (controller.signal.aborted) {
        throw parseErr;
      }
      return null;
    })) as
      | { success: true; data: T }
      | { success: false; error?: { code?: string; message?: string } }
      | null;

    if (!res.ok || !payload || payload.success === false) {
      const code =
        payload && 'error' in payload && payload.error?.code ? payload.error.code : 'API_ERROR';
      const message =
        payload && 'error' in payload && payload.error?.message
          ? payload.error.message
          : `Request failed (${res.status})`;
      throw new ApiClientError(message, res.status, code);
    }

    return payload.data;
  } catch (err) {
    if (err instanceof ApiClientError) {
      throw err;
    }
    if (options?.signal?.aborted) {
      throw createAbortError();
    }
    if (didTimeout || (err instanceof Error && err.name === 'TimeoutError')) {
      throw new ApiClientError('Request timed out. Please try again.', 408, 'REQUEST_TIMEOUT');
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiClientError('Connection problem. Please try again.', 0, 'NETWORK_ERROR');
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
    if (options?.signal) {
      options.signal.removeEventListener('abort', onParentAbort);
    }
  }
}

/** Safe server-side helper that returns fallback data when backend isn't running during static build. */
export async function safeServerFetch<T>(
  path: string,
  fallback: T,
  nextRevalidate = 60,
): Promise<T> {
  try {
    return await apiFetch<T>(
      path,
      nextRevalidate === 0 ? { cache: 'no-store' } : { nextRevalidate },
    );
  } catch {
    return fallback;
  }
}
