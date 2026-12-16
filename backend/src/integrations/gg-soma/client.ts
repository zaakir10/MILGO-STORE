import { env, readiness } from '../../config/env.js';
import { isDbConnected } from '../../config/db.js';
import { SupplierApiLog } from '../../models/supplierApiLog.js';
import { requestPath, type HttpResult } from '../http-client.js';
import { logger } from '../../utils/logger.js';
import { AppError } from '../../utils/errors.js';
import type { DeliveryType } from '../../utils/domain.js';

/**
 * Official GG Soma Partner API v1 Client (`https://ggsoma.store/api/partner/v1`).
 *
 * Security & Reliability Guarantees:
 * - API key comes exclusively from `env.GG_SOMA_API_KEY` — never persisted in DB or logged.
 * - Shared sliding-window rate limiting enforces <= 60 req/min (standard), 50 req/min (background detail sync),
 *   and 10 req/min (`POST /orders`).
 * - Idempotent order creation reuses the exact `externalOrderId` across transient retries.
 * - Extracts supplier `requestId` on error without logging sensitive delivery payloads.
 */

export interface GgSomaEmoji {
  normal?: string | null;
  customTelegramId?: string | null;
  display?: string | null;
}

export interface GgSomaProvider {
  id?: number | string;
  key?: string;
  ref?: string;
  slug?: string;
  name: string;
  description?: string;
  logo?: string;
  image?: string | null;
  imageUrl?: string | null;
  image_url?: string | null;
  thumbnail?: string | null;
  icon?: string | null;
  sortOrder?: number;
  emoji?: GgSomaEmoji | null;
  productCount?: number;
  [key: string]: unknown;
}

export interface GgSomaWarranty {
  enabled?: boolean;
  days?: number | null;
}

export interface GgSomaStock {
  inStock?: boolean;
  count?: number;
  maxQuantity?: number;
}

export interface GgSomaBulkTier {
  minQuantity?: number;
  minQty?: number;
  discountPercent?: number;
  discount?: number;
  unitPrice?: number | string;
  price?: number | string;
  [key: string]: unknown;
}

export interface GgSomaBulkDiscount {
  enabled?: boolean;
  stackingPolicy?: string;
  tiers?: GgSomaBulkTier[];
}

export interface GgSomaPricing {
  catalogPrice?: number | string;
  yourUnitPrice?: number | string;
  loyaltyApplied?: boolean;
  campaignApplied?: boolean;
}

export interface GgSomaFlags {
  sensitiveDelivery?: boolean;
  hasInstructions?: boolean;
  instantDelivery?: boolean;
}

export interface GgSomaProduct {
  id?: number | string;
  ref?: string;
  code?: string | null;
  productCode?: string | null;
  slug?: string;
  name: string;
  shortDescription?: string | null;
  description?: string | null;
  descriptionFormat?: 'HTML' | 'TEXT' | 'MARKDOWN' | string | null;
  instructions?: string | null;
  catalogPrice?: number | string;
  yourPrice?: number | string;
  price?: number | string;
  currency?: string;
  provider?: GgSomaProvider | string;
  providerSlug?: string;
  emoji?: GgSomaEmoji | null;
  deliveryType?: DeliveryType | string;
  sortOrder?: number;
  durationDays?: number | null;
  warranty?: GgSomaWarranty | null;
  stock?: GgSomaStock | null;
  bulkDiscount?: GgSomaBulkDiscount | null;
  pricing?: GgSomaPricing | null;
  flags?: GgSomaFlags | null;
  available?: boolean;
  inStock?: boolean;
  originalImage?: string | null;
  original_image?: string | null;
  highResImage?: string | null;
  fullImage?: string | null;
  photo?: string | null;
  mediaUrl?: string | null;
  image?: string | null;
  imageUrl?: string | null;
  image_url?: string | null;
  cover?: string | null;
  coverUrl?: string | null;
  banner?: string | null;
  bannerUrl?: string | null;
  thumbnail?: string | null;
  thumbnailUrl?: string | null;
  thumbnail_url?: string | null;
  icon?: string | null;
  logo?: string | null;
  images?: unknown;
  minQuantity?: number;
  maxQuantity?: number;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface GgSomaOrder {
  orderCode: string;
  externalOrderId?: string;
  status?: string;
  deliveryType?: DeliveryType | string;
  delivery?: unknown;
  amount?: number;
  currency?: string;
  createdAt?: string;
  [key: string]: unknown;
}

export interface GgSomaBalance {
  balance: number;
  currency: string;
  rawBalanceMinor?: number;
  [key: string]: unknown;
}

export interface GgSomaUsage {
  requestsToday?: number;
  ordersToday?: number;
  rateLimits?: Record<string, unknown>;
  [key: string]: unknown;
}

export function parsePositiveIntegerSupplierId(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export interface GgSomaCreateOrderInput {
  productId: number | string;
  quantity?: number;
  externalOrderId: string;
}

export class GgSomaClient {
  private customFetch?: typeof fetch;
  private apiKeyOverride?: string;
  private baseUrlOverride?: string;
  private runtimeApiKey?: string;
  private runtimeBaseUrl?: string;
  private runtimeSupplierId = '';
  private runtimeSupplierCode = 'GG_SOMA';
  private runtimeSupplierName = 'GG Soma Partner API';

  constructor(opts?: { fetch?: typeof fetch; apiKey?: string; baseUrl?: string }) {
    this.customFetch = opts?.fetch;
    this.apiKeyOverride = opts?.apiKey;
    this.baseUrlOverride = opts?.baseUrl;
  }

  get baseUrl(): string {
    return this.baseUrlOverride ?? this.runtimeBaseUrl ?? env.GG_SOMA_BASE_URL;
  }

  private get apiKey(): string {
    return this.apiKeyOverride ?? this.runtimeApiKey ?? env.GG_SOMA_API_KEY;
  }

  get configured(): boolean {
    if (this.apiKeyOverride) return this.apiKeyOverride.length > 0;
    if (this.runtimeApiKey) return this.runtimeApiKey.length > 0;
    return readiness.ggSoma();
  }

  /** Updates active credentials/endpoint decrypted from the Supplier registry at runtime. */
  setRuntimeConfig(opts: {
    apiKey?: string | null;
    baseUrl?: string | null;
    supplierId?: string;
    supplierCode?: string;
    supplierName?: string;
  }): void {
    this.runtimeApiKey = opts.apiKey?.trim() ? opts.apiKey.trim() : undefined;
    this.runtimeBaseUrl = opts.baseUrl?.trim() ? opts.baseUrl.trim() : undefined;
    if (opts.supplierId !== undefined) this.runtimeSupplierId = opts.supplierId;
    if (opts.supplierCode !== undefined) this.runtimeSupplierCode = opts.supplierCode;
    if (opts.supplierName !== undefined) this.runtimeSupplierName = opts.supplierName;
  }

  /** Safe redacted status metadata for Admin UI — never returns any key bytes. */
  getConnectionInfo() {
    return {
      configured: this.configured,
      baseUrl: this.baseUrl,
      authMode: this.runtimeApiKey
        ? 'Bearer Token (Encrypted Supplier Credentials)'
        : 'Bearer Token (backend env GG_SOMA_API_KEY)',
      standardRateLimitPerMin: 60,
      orderRateLimitPerMin: 10,
    };
  }

  private async logApiCall(entry: {
    method: string;
    endpoint: string;
    action: string;
    statusCode: number;
    success: boolean;
    durationMs: number;
    requestId?: string;
    errorMessage?: string;
  }): Promise<void> {
    if (!isDbConnected()) return;
    try {
      await SupplierApiLog.create({
        supplierId: this.runtimeSupplierId,
        supplierCode: this.runtimeSupplierCode,
        supplierName: this.runtimeSupplierName,
        method: entry.method,
        endpoint: entry.endpoint,
        action: entry.action,
        statusCode: entry.statusCode,
        success: entry.success,
        durationMs: Math.max(0, Math.round(entry.durationMs)),
        requestId: entry.requestId ?? '',
        errorMessage: entry.errorMessage ?? '',
      });
    } catch {
      // Never allow telemetry logging failure to disrupt supplier operations
    }
  }

  /** Test hook for deterministic supplier API mocking in automated tests. */
  setFetchOverride(fn: typeof fetch | undefined): void {
    if (env.NODE_ENV !== 'test') {
      throw new Error('setFetchOverride is only allowed in NODE_ENV=test');
    }
    this.customFetch = fn;
  }

  setApiKeyForTest(key: string | undefined): void {
    if (env.NODE_ENV !== 'test') {
      throw new Error('setApiKeyForTest is only allowed in NODE_ENV=test');
    }
    this.apiKeyOverride = key;
  }

  private async call<T>(
    path: string,
    method: 'GET' | 'POST',
    body?: unknown,
    bucket: 'standard' | 'detail' | 'order' = 'standard',
  ): Promise<HttpResult<T>> {
    if (!this.configured) {
      throw AppError.serviceUnavailable(
        'GG Soma Partner API is not configured (missing GG_SOMA_API_KEY).',
        'SUPPLIER_UNCONFIGURED',
      );
    }

    const requestsPerMinute = bucket === 'order' ? 10 : bucket === 'detail' ? 50 : 60;
    const rateLimitKey =
      bucket === 'order'
        ? 'ggsoma:order'
        : bucket === 'detail'
          ? 'ggsoma:detail'
          : 'ggsoma:standard';

    const startedMs = Date.now();
    try {
      const res = await requestPath<T>({
        baseUrl: this.baseUrl,
        authHeader: `Bearer ${this.apiKey}`,
        path,
        method,
        body,
        rateLimitKey,
        requestsPerMinute,
        fetch: this.customFetch,
      });
      const b = res.body as { requestId?: string; request_id?: string; message?: string; error?: string | { message?: string } } | undefined;
      const reqId =
        (typeof b === 'object' && b ? b.requestId ?? b.request_id : undefined) ??
        res.headers.get('x-request-id') ??
        '';
      const errMsg = !res.ok
        ? (typeof b === 'object' && b
            ? typeof b.message === 'string'
              ? b.message
              : typeof b.error === 'string'
                ? b.error
                : typeof b.error === 'object' && b.error?.message
                  ? b.error.message
                  : `HTTP ${res.status}`
            : `HTTP ${res.status}`)
        : '';
      await this.logApiCall({
        method,
        endpoint: path,
        action: bucket === 'order' ? 'create_order' : path.split('?')[0] || 'request',
        statusCode: res.status,
        success: res.ok,
        durationMs: Date.now() - startedMs,
        requestId: reqId,
        errorMessage: errMsg,
      });
      return res;
    } catch (err) {
      await this.logApiCall({
        method,
        endpoint: path,
        action: bucket === 'order' ? 'create_order' : path.split('?')[0] || 'request',
        statusCode: 0,
        success: false,
        durationMs: Date.now() - startedMs,
        errorMessage: err instanceof Error ? err.message : 'Network error',
      });
      logger.warn(
        {
          supplier: 'GG_SOMA',
          path,
          method,
          errorMessage: err instanceof Error ? err.message : String(err),
        },
        'GG Soma network request failed',
      );
      throw AppError.serviceUnavailable(
        'Unable to reach GG Soma Partner API after retries',
        'SUPPLIER_UNREACHABLE',
      );
    }
  }

  private unwrap<T>(res: HttpResult<T>, action: string): T {
    if (!res.ok) {
      const b = res.body as
        | {
            requestId?: string;
            request_id?: string;
            message?: string;
            error?: string | { message?: string; code?: string };
          }
        | string
        | undefined;

      const requestId =
        (typeof b === 'object' && b ? b.requestId ?? b.request_id : undefined) ??
        res.headers.get('x-request-id') ??
        undefined;

      let errMsg = 'Supplier API returned an error';
      if (typeof b === 'object' && b) {
        if (typeof b.message === 'string') errMsg = b.message;
        else if (typeof b.error === 'string') errMsg = b.error;
        else if (typeof b.error === 'object' && b.error?.message) errMsg = b.error.message;
      }

      logger.error(
        { supplier: 'GG_SOMA', action, status: res.status, requestId },
        'GG Soma Partner API error response',
      );

      throw AppError.serviceUnavailable(
        `GG Soma ${action} failed: ${errMsg}${requestId ? ` [requestId: ${requestId}]` : ''}`,
        'SUPPLIER_ERROR',
        { status: res.status, requestId, action },
      );
    }

    // Unwrap `{ data: ... }` envelopes if returned by Partner API
    const bodyObj = res.body as unknown;
    if (
      typeof bodyObj === 'object' &&
      bodyObj !== null &&
      'data' in bodyObj &&
      !('orderCode' in bodyObj) &&
      !('balance' in bodyObj)
    ) {
      return (bodyObj as { data: T }).data;
    }
    return res.body;
  }

  async health(): Promise<Record<string, unknown>> {
    const r = await this.call<Record<string, unknown>>('/health', 'GET');
    return this.unwrap(r, 'health');
  }

  async getBalance(): Promise<GgSomaBalance> {
    const r = await this.call<GgSomaBalance>('/balance', 'GET');
    const raw = this.unwrap(r, 'balance');
    return {
      ...raw,
      balance: Number(raw.balance ?? 0),
      currency: String(raw.currency ?? 'USD'),
    };
  }

  async listProviders(): Promise<GgSomaProvider[]> {
    const r = await this.call<
      { providers?: GgSomaProvider[]; items?: GgSomaProvider[] } | GgSomaProvider[]
    >('/catalog/providers', 'GET');
    const b = this.unwrap(r, 'listProviders');
    if (Array.isArray(b)) return b;
    return b.providers ?? b.items ?? [];
  }

  async listProducts(params?: {
    provider?: string;
    page?: number;
    limit?: number;
  }): Promise<GgSomaProduct[]> {
    const qs = new URLSearchParams();
    if (params?.provider) qs.set('provider', params.provider);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const path = qs.size ? `/catalog/products?${qs.toString()}` : '/catalog/products';
    const r = await this.call<
      { products?: GgSomaProduct[]; items?: GgSomaProduct[] } | GgSomaProduct[]
    >(path, 'GET');
    const b = this.unwrap(r, 'listProducts');
    if (Array.isArray(b)) return b;
    return b.products ?? b.items ?? [];
  }

  async getProduct(ref: string, bucket: 'standard' | 'detail' = 'standard'): Promise<GgSomaProduct> {
    const r = await this.call<{ product?: GgSomaProduct } | GgSomaProduct>(
      `/catalog/products/${encodeURIComponent(ref)}`,
      'GET',
      undefined,
      bucket,
    );
    const b = this.unwrap(r, 'getProduct');
    if (typeof b === 'object' && b !== null && 'product' in b && b.product) {
      return b.product as GgSomaProduct;
    }
    return b as GgSomaProduct;
  }

  async createOrder(input: GgSomaCreateOrderInput): Promise<GgSomaOrder> {
    const externalOrderId =
      typeof input.externalOrderId === 'string' ? input.externalOrderId.trim() : '';
    if (!externalOrderId) {
      throw AppError.badRequest('externalOrderId is required for supplier order idempotency');
    }

    const parsedProductId = parsePositiveIntegerSupplierId(input.productId);
    if (parsedProductId === null) {
      throw AppError.badRequest(
        'Invalid GG Soma supplier productId: must be a positive integer.',
        'INVALID_SUPPLIER_PRODUCT_ID',
      );
    }

    const quantity = input.quantity ?? 1;
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw AppError.badRequest(
        'Invalid GG Soma order quantity: must be a positive integer.',
        'INVALID_SUPPLIER_ORDER_QUANTITY',
      );
    }

    const payload = {
      productId: parsedProductId,
      quantity,
      externalOrderId,
    };

    logger.info(
      {
        supplier: 'GG_SOMA',
        endpoint: '/orders',
        payload,
      },
      'Submitting GG Soma partner order',
    );

    const r = await this.call<{ order?: GgSomaOrder } | GgSomaOrder>(
      '/orders',
      'POST',
      payload,
      'order',
    );
    const b = this.unwrap(r, 'createOrder');
    if (typeof b === 'object' && b !== null && 'order' in b && b.order) {
      return b.order as GgSomaOrder;
    }
    return b as GgSomaOrder;
  }

  async listOrders(params?: { page?: number; limit?: number }): Promise<GgSomaOrder[]> {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const path = qs.size ? `/orders?${qs.toString()}` : '/orders';
    const r = await this.call<{ orders?: GgSomaOrder[]; items?: GgSomaOrder[] } | GgSomaOrder[]>(
      path,
      'GET',
    );
    const b = this.unwrap(r, 'listOrders');
    if (Array.isArray(b)) return b;
    return b.orders ?? b.items ?? [];
  }

  async getOrder(orderCode: string): Promise<GgSomaOrder> {
    const r = await this.call<{ order?: GgSomaOrder } | GgSomaOrder>(
      `/orders/${encodeURIComponent(orderCode)}`,
      'GET',
    );
    const b = this.unwrap(r, 'getOrder');
    if (typeof b === 'object' && b !== null && 'order' in b && b.order) {
      return b.order as GgSomaOrder;
    }
    return b as GgSomaOrder;
  }

  async getUsage(): Promise<GgSomaUsage> {
    const r = await this.call<GgSomaUsage>('/usage', 'GET');
    return this.unwrap(r, 'usage');
  }

  /**
   * Fetches an authenticated image URL belonging to the supplier origin strictly server-side
   * so partner credentials never leak to frontend clients.
   */
  async fetchProtectedMedia(url: string): Promise<Buffer | null> {
    if (!this.configured) return null;
    try {
      const targetUrl = new URL(url);
      const baseOrigin = new URL(this.baseUrl).origin;
      if (targetUrl.origin !== baseOrigin) return null;
      const fetcher = this.customFetch ?? fetch;
      const res = await fetcher(targetUrl.toString(), {
        headers: { Authorization: `Bearer ${this.apiKey}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return null;
      return Buffer.from(await res.arrayBuffer());
    } catch {
      return null;
    }
  }
}

export const ggSoma = new GgSomaClient();
