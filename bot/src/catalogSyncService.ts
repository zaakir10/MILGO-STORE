import type { SsomaBackendClient } from './apiClient.js';

export interface SyncedBulkTier {
  minQuantity: number;
  discountPercent?: number | null;
  unitPrice: number;
}

export interface SyncedProduct {
  id: string;
  name: string;
  slug: string;
  shortDescription: string;
  description: string;
  descriptionFormat?: 'HTML' | 'TEXT' | 'MARKDOWN';
  instructions?: string;
  benefits: string[];
  features: string[];
  image?: string;
  imageUrl?: string;
  images?: string[];
  localImage?: string;
  categorySlug?: string | null;
  providerName?: string | null;
  providerKey?: string | null;
  price: number;
  currency: string;
  compareAtPrice?: number | null;
  stockCount?: number;
  availability: 'IN_STOCK' | 'LIMITED' | 'OUT_OF_STOCK';
  durationDays?: number | null;
  warrantyEnabled?: boolean;
  warrantyDays?: number | null;
  bulkDiscountEnabled?: boolean;
  bulkPricingTiers?: SyncedBulkTier[];
  deliveryType: 'LINK' | 'COUPON' | 'READY_ACCOUNT';
  deliveryInstructions: string;
  minQuantity: number;
  maxQuantity: number;
  isFeatured?: boolean;
  isPopular?: boolean;
  updatedAt?: string;
}

export interface SyncedProviderSummary {
  name: string;
  key: string;
  productCount: number;
  inStockCount: number;
}

export interface SyncedCategory {
  id?: string;
  name: string;
  slug: string;
  description: string;
  icon?: string;
  productCount: number;
}

export interface SyncedSupportInfo {
  supportEmail: string;
  supportTelegram: string;
  enabledPaymentMethods: string[];
}

export interface CatalogSnapshot {
  version: string;
  syncedAt: string;
  products: SyncedProduct[];
  categories: SyncedCategory[];
  providers?: SyncedProviderSummary[];
  support: SyncedSupportInfo;
  stale?: boolean;
}

interface BotSnapshotApiResponse {
  unchanged: boolean;
  version: string;
  syncedAt: string;
  products: SyncedProduct[];
  categories: SyncedCategory[];
  providers?: SyncedProviderSummary[];
  support: SyncedSupportInfo;
}

interface PagedCatalogResponse {
  items: SyncedProduct[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

/**
 * Synchronizes published storefront products directly from the SSoma backend API.
 * Uses version fingerprinting (`knownVersion`) so unchanged catalogs return minimal
 * responses while any Admin create, edit, publish, unpublish, or delete takes effect immediately.
 */
export class CatalogSyncService {
  private readonly api: SsomaBackendClient;
  private cached: CatalogSnapshot | null = null;
  private inflight: Promise<CatalogSnapshot> | null = null;

  constructor(api: SsomaBackendClient) {
    this.api = api;
  }

  async getSnapshot(forceRefresh = false): Promise<CatalogSnapshot> {
    if (this.inflight) {
      return this.inflight;
    }

    const syncTask = this.performSync(forceRefresh).finally(() => {
      this.inflight = null;
    });
    this.inflight = syncTask;
    return syncTask;
  }

  invalidateLocalCache(): void {
    this.cached = null;
  }

  private async performSync(forceRefresh: boolean): Promise<CatalogSnapshot> {
    const knownVersion = !forceRefresh && this.cached ? this.cached.version : '';

    try {
      const qs = knownVersion ? `?knownVersion=${encodeURIComponent(knownVersion)}` : '';
      const res = await this.api.request<BotSnapshotApiResponse>({
        method: 'GET',
        path: `/api/v1/bot/catalog/products${qs}`,
      });

      if (res.unchanged && this.cached) {
        this.cached = {
          ...this.cached,
          syncedAt: res.syncedAt || new Date().toISOString(),
          stale: false,
        };
        return this.cached;
      }

      const next: CatalogSnapshot = {
        version: res.version,
        syncedAt: res.syncedAt || new Date().toISOString(),
        products: res.products ?? [],
        categories: res.categories ?? [],
        providers: res.providers ?? [],
        support: res.support ?? {
          supportEmail: 'support@ssoma.store',
          supportTelegram: '@SSomaSupport',
          enabledPaymentMethods: ['EVC_PLUS', 'BINANCE'],
        },
        stale: false,
      };
      this.cached = next;
      return next;
    } catch (err) {
      // Fallback cleanly to public catalog API if running against legacy/mock endpoints
      if (
        err &&
        typeof err === 'object' &&
        'status' in err &&
        (err as { status?: number }).status === 404
      ) {
        return this.fallbackPublicSync();
      }

      // If backend temporarily hiccups after initial sync, degrade gracefully with stale cache notice
      if (this.cached) {
        return { ...this.cached, stale: true };
      }
      throw err;
    }
  }

  private async fallbackPublicSync(): Promise<CatalogSnapshot> {
    const [paged, categories] = await Promise.all([
      this.api.request<PagedCatalogResponse>({
        method: 'GET',
        path: '/api/v1/catalog/products?limit=100',
      }),
      this.api
        .request<SyncedCategory[]>({
          method: 'GET',
          path: '/api/v1/catalog/categories',
        })
        .catch(() => [] as SyncedCategory[]),
    ]);

    const snapshot: CatalogSnapshot = {
      version: `fallback:${paged.items.length}:${Date.now()}`,
      syncedAt: new Date().toISOString(),
      products: paged.items ?? [],
      categories: categories ?? [],
      support: {
        supportEmail: 'support@ssoma.store',
        supportTelegram: '@SSomaSupport',
        enabledPaymentMethods: ['EVC_PLUS', 'BINANCE'],
      },
      stale: false,
    };
    this.cached = snapshot;
    return snapshot;
  }
}
