import { createHash } from 'node:crypto';
import { env } from '../config/env.js';
import {
  ggSoma,
  parsePositiveIntegerSupplierId,
  type GgSomaBalance,
  type GgSomaProduct,
  type GgSomaProvider,
  type GgSomaUsage,
} from '../integrations/gg-soma/client.js';
import {
  Category,
  Product,
  Supplier,
  SupplierSyncLog,
  getSettings,
  resolveEffectiveProductImage,
  type BulkPricingTier,
  type DescriptionFormat,
  type ProductDoc,
  type SupplierDoc,
  type SupplierSyncLogDoc,
} from '../models/index.js';
import {
  DELIVERY_TYPES,
  pageParams,
  type DeliveryType,
  type ProductAvailability,
} from '../utils/domain.js';
import { AppError } from '../utils/errors.js';
import {
  deriveShortDescriptionFromHtmlOrText,
  extractHighlightsFromHtml,
  sanitizeProductHtml,
} from '../utils/html.js';
import { logger } from '../utils/logger.js';
import { toMinor } from '../utils/money.js';
import { decryptSensitivePayload, randomId } from '../utils/security.js';
import { recordAudit } from './auditService.js';
import { invalidatePublicCatalogCache } from './catalogService.js';
import {
  announceNewProductToChannel,
  announceStockChangeToChannel,
  publishAvailableProductsCatalog,
} from './telegramEcosystemService.js';
import {
  batchResolveGgSomaEmojiImages,
  extractEmojiIdsFromSupplierProduct,
  extractExplicitProviderImage,
  extractExplicitSupplierImages,
} from './supplierMediaService.js';
import { findCachedSupplierAssetUrl, saveSupplierAssetImage } from './uploadService.js';

/**
 * GG Soma Partner API Domain & Synchronization Service.
 *
 * Implements:
 *  - 60–120s TTL live catalog & detail caching
 *  - Accurate mapping of real Partner API v1 fields (`yourPrice`, `catalogPrice`,
 *    `provider` object, `stock`, `durationDays`, `warranty`, `bulkDiscount`,
 *    `descriptionFormat`, `description`, `instructions`, and genuine image fields if present)
 *  - Full + incremental synchronization into SSoma's central Product/Category DB
 *  - Strict preservation of manually edited descriptions, images, instructions, and selling prices
 *  - Automatic scheduled synchronization & initial empty-catalog bootstrap
 *  - Persistent `SupplierSyncLog` history and live sync status tracking
 */

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const catalogCache = new Map<string, CacheEntry<unknown>>();
let syncInFlight: Promise<unknown> | null = null;
let detailEnrichmentActive = false;
let schedulerInterval: NodeJS.Timeout | null = null;
let startupTimeout: NodeJS.Timeout | null = null;

function cacheTtlMs(): number {
  return env.GG_SOMA_CATALOG_CACHE_TTL_SECONDS * 1000;
}

function readCache<T>(key: string): T | null {
  const entry = catalogCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    catalogCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function writeCache<T>(key: string, value: T): void {
  catalogCache.set(key, {
    value,
    expiresAt: Date.now() + cacheTtlMs(),
  });
}

export function clearSupplierCatalogCache(): void {
  catalogCache.clear();
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/**
 * Normalizes a supplier numeric amount (e.g. `"1.75"` USD major units) to integer minor cents (`175`).
 */
export function normalizeSupplierAmountToMinor(rawPrice: number | string | undefined | null): number {
  if (rawPrice === undefined || rawPrice === null || rawPrice === '') return 0;
  return toMinor(String(rawPrice), 2);
}

function normalizeDeliveryType(raw?: string | null): DeliveryType {
  const upper = (raw ?? '').toUpperCase().trim();
  if ((DELIVERY_TYPES as string[]).includes(upper)) {
    return upper as DeliveryType;
  }
  if (upper.includes('ACCOUNT') || upper.includes('CREDENTIAL')) return 'READY_ACCOUNT';
  if (upper.includes('COUPON') || upper.includes('CODE') || upper.includes('VOUCHER')) return 'COUPON';
  return 'LINK';
}

function normalizeDescriptionFormat(raw?: string | null): DescriptionFormat {
  const upper = (raw ?? '').toUpperCase().trim();
  if (upper === 'HTML') return 'HTML';
  if (upper === 'MARKDOWN') return 'MARKDOWN';
  return 'TEXT';
}

export function extractSupplierUnitPriceMinor(sp: GgSomaProduct): number {
  const raw =
    sp.yourPrice ??
    sp.pricing?.yourUnitPrice ??
    sp.price ??
    sp.catalogPrice ??
    sp.pricing?.catalogPrice;
  return normalizeSupplierAmountToMinor(raw);
}

export function extractSupplierCatalogPriceMinor(sp: GgSomaProduct): number {
  const raw = sp.catalogPrice ?? sp.pricing?.catalogPrice ?? sp.yourPrice ?? sp.price;
  return normalizeSupplierAmountToMinor(raw);
}

export function extractSupplierProviderInfo(sp: GgSomaProduct): {
  providerName: string;
  providerKey: string;
  providerId: string;
} {
  if (sp.provider && typeof sp.provider === 'object') {
    const prov = sp.provider;
    const providerName = String(prov.name ?? prov.key ?? 'Digital Service').trim() || 'Digital Service';
    const providerKey = slugify(String(prov.key ?? prov.slug ?? prov.ref ?? providerName));
    const providerId = prov.id !== undefined && prov.id !== null ? String(prov.id) : '';
    return { providerName, providerKey, providerId };
  }
  if (typeof sp.provider === 'string' && sp.provider.trim()) {
    const providerName = sp.provider.trim();
    const providerKey = slugify(sp.providerSlug || providerName);
    return { providerName, providerKey, providerId: '' };
  }
  return { providerName: 'Digital Service', providerKey: 'digital-service', providerId: '' };
}

export function extractSupplierStockInfo(sp: GgSomaProduct): {
  inStock: boolean;
  count: number;
  minQuantity: number;
  maxQuantity: number;
  availability: ProductAvailability;
} {
  const minQuantity = Math.max(1, Number(sp.minQuantity ?? 1) || 1);

  if (sp.stock && typeof sp.stock === 'object') {
    const count =
      typeof sp.stock.count === 'number' && Number.isFinite(sp.stock.count)
        ? Math.max(0, Math.floor(sp.stock.count))
        : sp.stock.inStock
          ? 1
          : 0;
    const inStock = Boolean(sp.stock.inStock) && count > 0;
    const rawMax =
      typeof sp.stock.maxQuantity === 'number' && sp.stock.maxQuantity > 0
        ? Math.floor(sp.stock.maxQuantity)
        : 5;
    const maxQuantity = inStock ? Math.max(minQuantity, Math.min(50, rawMax)) : Math.max(1, sp.maxQuantity ?? 5);
    const availability: ProductAvailability = !inStock
      ? 'OUT_OF_STOCK'
      : count <= 5
        ? 'LIMITED'
        : 'IN_STOCK';
    return { inStock, count, minQuantity, maxQuantity, availability };
  }

  const inStock = sp.available !== false && sp.inStock !== false;
  const count = inStock ? 100 : 0;
  const maxQuantity = Math.max(minQuantity, Number(sp.maxQuantity ?? 5) || 5);
  return {
    inStock,
    count,
    minQuantity,
    maxQuantity,
    availability: inStock ? 'IN_STOCK' : 'OUT_OF_STOCK',
  };
}

/**
 * Inspects actual API image fields (`image`, `imageUrl`, `image_url`, `thumbnail`, `images[]`,
 * and `provider.*`) and resolves relative paths cleanly without fabricating fake URLs.
 */
export function extractSupplierImageUrl(sp: GgSomaProduct): string {
  return extractExplicitSupplierImages(sp, ggSoma.baseUrl).primaryUrl;
}

export function extractSupplierImages(sp: GgSomaProduct): string[] {
  return extractExplicitSupplierImages(sp, ggSoma.baseUrl).images;
}

async function resolveProtectedSupplierUrls(urls: string[]): Promise<string[]> {
  if (urls.length === 0) return [];
  let baseOrigin = 'https://ggsoma.store';
  try {
    baseOrigin = new URL(ggSoma.baseUrl).origin;
  } catch {
    // Keep default origin
  }

  const out: string[] = [];
  for (const url of urls) {
    const needsAuth =
      url.startsWith(ggSoma.baseUrl) ||
      (url.startsWith(baseOrigin) && url.includes('/api/partner/'));

    if (!needsAuth) {
      out.push(url);
      continue;
    }

    const stem = `ggsoma-url-${createHash('sha256').update(url).digest('hex').slice(0, 16)}`;
    const cached = findCachedSupplierAssetUrl(stem);
    if (cached) {
      out.push(cached);
      continue;
    }

    if (env.NODE_ENV === 'test') {
      continue;
    }

    const buf = await ggSoma.fetchProtectedMedia(url);
    if (buf) {
      const saved = saveSupplierAssetImage(stem, buf);
      if (saved) out.push(saved.urlPath);
    }
  }
  return out;
}

async function resolveProductMediaBundle(
  sp: GgSomaProduct,
  emojiMap: Map<string, string>,
): Promise<{
  primaryUrl: string;
  images: string[];
  preferredEmojiId: string;
  isFullResExplicit: boolean;
}> {
  const explicit = extractExplicitSupplierImages(sp, ggSoma.baseUrl);
  const resolvedExplicit = await resolveProtectedSupplierUrls(explicit.images);
  const emojiIds = extractEmojiIdsFromSupplierProduct(sp);
  const emojiUrl =
    (emojiIds.productEmojiId ? emojiMap.get(emojiIds.productEmojiId) : undefined) ||
    (emojiIds.providerEmojiId ? emojiMap.get(emojiIds.providerEmojiId) : undefined) ||
    '';

  if (resolvedExplicit.length > 0) {
    return {
      primaryUrl: resolvedExplicit[0]!,
      images: resolvedExplicit,
      preferredEmojiId: emojiIds.preferredEmojiId,
      isFullResExplicit: explicit.hasFullResImage,
    };
  }

  if (emojiUrl) {
    return {
      primaryUrl: emojiUrl,
      images: [emojiUrl],
      preferredEmojiId: emojiIds.preferredEmojiId,
      isFullResExplicit: false,
    };
  }

  return {
    primaryUrl: '',
    images: [],
    preferredEmojiId: emojiIds.preferredEmojiId,
    isFullResExplicit: false,
  };
}

function shouldReplaceSupplierImageUrl(
  existingUrl: string,
  incomingUrl: string,
  incomingIsFullRes: boolean,
): boolean {
  if (!incomingUrl) return false;
  if (!existingUrl) return true;
  const existingIsEmojiFallback = existingUrl.includes('/ggsoma-emoji-');
  const incomingIsEmojiFallback = incomingUrl.includes('/ggsoma-emoji-');

  // Never downgrade an explicit full-resolution image to an emoji or low-res thumbnail
  if (!existingIsEmojiFallback && incomingIsEmojiFallback) {
    return false;
  }
  if (!existingIsEmojiFallback && !incomingIsFullRes && !incomingIsEmojiFallback) {
    // Allow explicit full-res updates, guard against thumbnail downgrading explicit full-res
    const lowerIn = incomingUrl.toLowerCase();
    const lowerEx = existingUrl.toLowerCase();
    if (lowerIn.includes('thumb') && !lowerEx.includes('thumb')) {
      return false;
    }
  }
  return true;
}

function extractBulkTiers(
  sp: GgSomaProduct,
  markupFactor: number,
  unitSupplierCostMinor: number,
  unitSellingPriceMinor: number,
): { enabled: boolean; tiers: BulkPricingTier[] } {
  const bulk = sp.bulkDiscount;
  if (!bulk?.enabled || !Array.isArray(bulk.tiers) || bulk.tiers.length === 0) {
    return { enabled: false, tiers: [] };
  }

  const tiers: BulkPricingTier[] = [];
  for (const t of bulk.tiers) {
    const minQuantity = Math.floor(Number(t.minQuantity ?? t.minQty ?? 0));
    if (!Number.isFinite(minQuantity) || minQuantity < 2) continue;

    const rawTierCost = t.unitPrice ?? t.price;
    const rawPct = Number(t.discountPercent ?? t.discount ?? 0);
    const pct = Number.isFinite(rawPct) && rawPct > 0 && rawPct < 100 ? rawPct : undefined;

    let supplierUnitPrice =
      rawTierCost !== undefined && rawTierCost !== null
        ? normalizeSupplierAmountToMinor(rawTierCost)
        : pct !== undefined
          ? Math.round(unitSupplierCostMinor * (1 - pct / 100))
          : unitSupplierCostMinor;

    if (supplierUnitPrice < 0) supplierUnitPrice = 0;

    let unitPrice: number;
    if (pct !== undefined && unitSellingPriceMinor > 0) {
      unitPrice = Math.max(1, Math.round(unitSellingPriceMinor * (1 - pct / 100)));
    } else if (supplierUnitPrice > 0) {
      unitPrice = Math.max(1, Math.ceil((supplierUnitPrice * markupFactor) / 5) * 5);
    } else {
      unitPrice = Math.max(1, unitSellingPriceMinor);
    }

    const derivedPct =
      pct ??
      (unitSellingPriceMinor > 0 && unitPrice < unitSellingPriceMinor
        ? Math.round(((unitSellingPriceMinor - unitPrice) / unitSellingPriceMinor) * 100)
        : 0);

    tiers.push({
      minQuantity,
      discountPercent: derivedPct,
      unitPrice,
      supplierUnitPrice,
    });
  }

  tiers.sort((a, b) => a.minQuantity - b.minQuantity);
  return { enabled: tiers.length > 0, tiers };
}

function computeSuggestedSellingPriceMinor(costMinor: number, markupFactor: number): number {
  if (costMinor <= 0) return 500;
  return Math.max(costMinor, Math.ceil((costMinor * markupFactor) / 5) * 5);
}

function sanitizeSupplierDescription(
  rawDesc: string | null | undefined,
  format: DescriptionFormat,
): string {
  if (!rawDesc || typeof rawDesc !== 'string') return '';
  if (format === 'HTML') {
    return sanitizeProductHtml(rawDesc);
  }
  return rawDesc.trim();
}

export async function ensureGgSomaSupplierRecord(): Promise<SupplierDoc> {
  const doc = await Supplier.findOneAndUpdate(
    { code: 'GG_SOMA' },
    {
      $set: {
        baseUrl: env.GG_SOMA_BASE_URL,
        type: 'API',
        adapterKey: 'GG_SOMA',
      },
      $setOnInsert: {
        name: 'GG Soma Partner API',
        code: 'GG_SOMA',
        isEnabled: true,
        status: ggSoma.configured ? 'ACTIVE' : 'UNCONFIGURED',
        cachedBalance: 0,
        cachedCurrency: 'USD',
        lastHealthStatus: ggSoma.configured ? 'UNKNOWN' : 'UNCONFIGURED',
      },
    },
    { upsert: true, returnDocument: 'after' },
  );
  if (!doc) throw new Error('Failed to initialize GG_SOMA supplier document');
  if (!doc.name) {
    doc.name = 'GG Soma Partner API';
    await doc.save();
  }
  let decryptedKey: string | undefined;
  if (doc.encryptedCredentials) {
    try {
      const creds = decryptSensitivePayload<{ apiKey?: string }>(doc.encryptedCredentials);
      if (creds?.apiKey?.trim()) decryptedKey = creds.apiKey.trim();
    } catch {
      // Ignore decryption mismatch; fallback to env key
    }
  }
  ggSoma.setRuntimeConfig({
    apiKey: decryptedKey ?? null,
    baseUrl: doc.baseUrl || env.GG_SOMA_BASE_URL,
    supplierId: String(doc._id),
    supplierCode: doc.code,
    supplierName: doc.name,
  });
  return doc;
}

export async function getSupplierStatusOverview() {
  const supplierDoc = await ensureGgSomaSupplierRecord();
  const settings = await getSettings();
  const [recentSyncLogs, runningSync, supplierCounts] = await Promise.all([
    SupplierSyncLog.find({ supplierCode: 'GG_SOMA' }).sort({ startedAt: -1 }).limit(10).lean(),
    SupplierSyncLog.findOne({ supplierCode: 'GG_SOMA', status: 'RUNNING' })
      .sort({ startedAt: -1 })
      .lean(),
    Promise.all([
      Product.countDocuments({ source: 'SUPPLIER' }),
      Product.countDocuments({ source: 'SUPPLIER', supplierActive: { $ne: false } }),
      Product.countDocuments({ source: 'SUPPLIER', isPublished: true }),
      Product.countDocuments({ source: 'SUPPLIER', image: { $ne: '' } }),
    ]),
  ]);

  const syncSettings = {
    autoSyncEnabled: settings.ggSomaAutoSyncEnabled ?? true,
    syncIntervalMinutes: settings.ggSomaSyncIntervalMinutes ?? 15,
    publishNewProducts: settings.ggSomaPublishNewProducts ?? false,
    fetchDetailsOnSync: settings.ggSomaFetchDetailsOnSync ?? true,
    defaultMarkupPercent: settings.defaultMarkupPercent ?? 20,
    connectionInfo: ggSoma.getConnectionInfo(),
  };

  const catalogStats = {
    totalImported: supplierCounts[0],
    activeInSupplier: supplierCounts[1],
    publishedCount: supplierCounts[2],
    withImageCount: supplierCounts[3],
  };

  if (!ggSoma.configured) {
    supplierDoc.lastHealthStatus = 'UNCONFIGURED';
    supplierDoc.lastHealthAt = new Date();
    await supplierDoc.save();
    return {
      configured: false,
      supplier: supplierDoc,
      health: { status: 'unconfigured', message: 'Set GG_SOMA_API_KEY in backend .env' },
      balance: null,
      usage: null,
      syncSettings,
      catalogStats,
      runningSync,
      recentSyncLogs,
    };
  }

  let health: Record<string, unknown> | null = null;
  let balance: { amountMinor: number; currency: string; raw: GgSomaBalance } | null = null;
  let usage: GgSomaUsage | null = null;

  try {
    health = await ggSoma.health();
    supplierDoc.lastHealthStatus = 'HEALTHY';
  } catch (err) {
    supplierDoc.lastHealthStatus = 'DEGRADED';
    health = {
      status: 'degraded',
      error: err instanceof Error ? err.message : 'Health probe failed',
    };
  }
  supplierDoc.lastHealthAt = new Date();

  try {
    const bal = await ggSoma.getBalance();
    const amountMinor = normalizeSupplierAmountToMinor(bal.balance);
    supplierDoc.cachedBalance = amountMinor;
    supplierDoc.cachedCurrency = bal.currency || 'USD';
    supplierDoc.cachedBalanceAt = new Date();
    balance = { amountMinor, currency: supplierDoc.cachedCurrency, raw: bal };
  } catch {
    // Keep cachedBalance if live balance endpoint errors transiently
  }

  try {
    usage = await ggSoma.getUsage();
  } catch {
    usage = null;
  }

  await supplierDoc.save();
  return {
    configured: true,
    supplier: supplierDoc,
    health,
    balance,
    usage,
    syncSettings,
    catalogStats,
    runningSync,
    recentSyncLogs,
  };
}

/**
 * Checks live supplier wallet balance (in USD minor units).
 */
export async function checkLiveSupplierBalanceMinor(): Promise<{
  balanceMinor: number;
  currency: string;
}> {
  const bal = await ggSoma.getBalance();
  const balanceMinor = normalizeSupplierAmountToMinor(bal.balance);
  await Supplier.findOneAndUpdate(
    { code: 'GG_SOMA' },
    {
      $set: {
        cachedBalance: balanceMinor,
        cachedCurrency: bal.currency || 'USD',
        cachedBalanceAt: new Date(),
      },
    },
    { upsert: true },
  );
  return { balanceMinor, currency: bal.currency || 'USD' };
}

export async function getCachedSupplierProviders(forceRefresh = false): Promise<GgSomaProvider[]> {
  const cacheKey = 'providers';
  if (!forceRefresh) {
    const cached = readCache<GgSomaProvider[]>(cacheKey);
    if (cached) return cached;
  }
  const providers = await ggSoma.listProviders();
  writeCache(cacheKey, providers);
  return providers;
}

export async function getCachedSupplierProducts(
  provider?: string,
  forceRefresh = false,
): Promise<GgSomaProduct[]> {
  const cacheKey = `products:${provider ?? 'all'}`;
  if (!forceRefresh) {
    const cached = readCache<GgSomaProduct[]>(cacheKey);
    if (cached) return cached;
  }
  const products = await ggSoma.listProducts(provider ? { provider } : undefined);
  writeCache(cacheKey, products);
  return products;
}

export async function getCachedSupplierProductDetail(
  ref: string,
  forceRefresh = false,
): Promise<GgSomaProduct> {
  const cacheKey = `product:${ref}`;
  if (!forceRefresh) {
    const cached = readCache<GgSomaProduct>(cacheKey);
    if (cached) return cached;
  }
  const product = await ggSoma.getProduct(ref);
  writeCache(cacheKey, product);
  return product;
}

export async function listSupplierSyncLogs(page = 1, limit = 20) {
  const { page: p, limit: l, skip } = pageParams(page, limit, 50);
  const filter = { supplierCode: 'GG_SOMA' };
  const [items, total] = await Promise.all([
    SupplierSyncLog.find(filter).sort({ startedAt: -1 }).skip(skip).limit(l),
    SupplierSyncLog.countDocuments(filter),
  ]);
  return { items, total, page: p, limit: l, hasMore: skip + items.length < total };
}

export async function updateSupplierSyncSettingsByAdmin(
  actorClerkId: string,
  updates: Partial<{
    ggSomaAutoSyncEnabled: boolean;
    ggSomaSyncIntervalMinutes: number;
    ggSomaPublishNewProducts: boolean;
    ggSomaFetchDetailsOnSync: boolean;
    defaultMarkupPercent: number;
  }>,
) {
  const settings = await getSettings();
  if (updates.ggSomaAutoSyncEnabled !== undefined) {
    settings.ggSomaAutoSyncEnabled = updates.ggSomaAutoSyncEnabled;
  }
  if (updates.ggSomaSyncIntervalMinutes !== undefined) {
    settings.ggSomaSyncIntervalMinutes = updates.ggSomaSyncIntervalMinutes;
  }
  if (updates.ggSomaPublishNewProducts !== undefined) {
    settings.ggSomaPublishNewProducts = updates.ggSomaPublishNewProducts;
  }
  if (updates.ggSomaFetchDetailsOnSync !== undefined) {
    settings.ggSomaFetchDetailsOnSync = updates.ggSomaFetchDetailsOnSync;
  }
  if (updates.defaultMarkupPercent !== undefined) {
    settings.defaultMarkupPercent = updates.defaultMarkupPercent;
  }
  await settings.save();

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    action: 'supplier.settings_update',
    entityType: 'Settings',
    entityId: '_ssoma',
    meta: updates as Record<string, unknown>,
  });

  return settings;
}

async function applyDetailPayloadToProductDoc(
  doc: ProductDoc,
  detail: GgSomaProduct,
  markupFactor: number,
  syncTime: Date,
): Promise<boolean> {
  const overrides = doc.manualOverrides ?? {
    name: false,
    description: false,
    shortDescription: false,
    instructions: false,
    image: false,
    price: false,
  };

  let modified = false;

  const fmt = normalizeDescriptionFormat(detail.descriptionFormat);
  const rawDesc = typeof detail.description === 'string' ? detail.description : '';
  const sanitizedDesc = sanitizeSupplierDescription(rawDesc, fmt);

  if (!overrides.description && sanitizedDesc && doc.description !== sanitizedDesc) {
    doc.description = sanitizedDesc;
    doc.descriptionFormat = fmt;
    modified = true;
  }

  if (!overrides.shortDescription && (sanitizedDesc || detail.shortDescription)) {
    const derivedShort = detail.shortDescription?.trim()
      ? detail.shortDescription.trim()
      : deriveShortDescriptionFromHtmlOrText(sanitizedDesc, doc.name);
    if (derivedShort && doc.shortDescription !== derivedShort) {
      doc.shortDescription = derivedShort;
      modified = true;
    }
  }

  // Extract highlights automatically if benefits are still empty/default
  if ((!doc.benefits || doc.benefits.length === 0) && sanitizedDesc) {
    const extracted = extractHighlightsFromHtml(sanitizedDesc);
    if (extracted.length > 0) {
      doc.benefits = extracted;
      modified = true;
    }
  }

  const rawInstructions =
    typeof detail.instructions === 'string' ? detail.instructions.trim() : '';
  if (!overrides.instructions && rawInstructions && doc.instructions !== rawInstructions) {
    doc.instructions = rawInstructions;
    if (!doc.deliveryInstructions) {
      doc.deliveryInstructions = rawInstructions;
    }
    modified = true;
  }

  const emojiIds = extractEmojiIdsFromSupplierProduct(detail);
  const explicit = extractExplicitSupplierImages(detail, ggSoma.baseUrl);
  let detailImages = await resolveProtectedSupplierUrls(explicit.images);
  let detailImageUrl = detailImages[0] ?? '';

  if (!detailImageUrl && emojiIds.preferredEmojiId) {
    const refStr = String(detail.id ?? doc.externalProductId ?? detail.slug ?? '').trim();
    const emojiRequests = [
      ...(emojiIds.productEmojiId
        ? [{ externalProductId: refStr, emojiId: emojiIds.productEmojiId }]
        : []),
      ...(emojiIds.providerEmojiId
        ? [{ externalProductId: refStr, emojiId: emojiIds.providerEmojiId }]
        : []),
    ];
    const resolvedMap = await batchResolveGgSomaEmojiImages(emojiRequests, {
      baseUrl: ggSoma.baseUrl,
    });
    const fallbackEmojiUrl =
      resolvedMap.get(emojiIds.productEmojiId) ||
      resolvedMap.get(emojiIds.providerEmojiId) ||
      '';
    if (fallbackEmojiUrl) {
      detailImageUrl = fallbackEmojiUrl;
      detailImages = [fallbackEmojiUrl];
    }
  }

  if (emojiIds.preferredEmojiId && doc.externalEmojiId !== emojiIds.preferredEmojiId) {
    doc.externalEmojiId = emojiIds.preferredEmojiId;
    modified = true;
  }

  if (!overrides.image && !doc.localImage && detailImageUrl) {
    if (shouldReplaceSupplierImageUrl(doc.imageUrl ?? '', detailImageUrl, explicit.hasFullResImage)) {
      const prevGallery = JSON.stringify(doc.images ?? []);
      const nextGallery = JSON.stringify(detailImages);
      if (doc.imageUrl !== detailImageUrl || !doc.image || prevGallery !== nextGallery) {
        doc.imageUrl = detailImageUrl;
        doc.images = detailImages;
        doc.imageSource = 'SUPPLIER';
        doc.image = resolveEffectiveProductImage(doc);
        modified = true;
      }
    }
  }

  // Re-sync stock, prices, bulk tiers if detail payload contains fresher values
  const unitCost = extractSupplierUnitPriceMinor(detail);
  if (unitCost > 0 && doc.supplierCost !== unitCost) {
    doc.supplierCost = unitCost;
    doc.supplierPrice = unitCost;
    modified = true;
  }

  if (detail.bulkDiscount !== undefined) {
    const bulk = extractBulkTiers(
      detail,
      markupFactor,
      unitCost > 0 ? unitCost : doc.supplierCost,
      doc.price,
    );
    if (JSON.stringify(bulk.tiers) !== JSON.stringify(doc.bulkPricingTiers ?? [])) {
      doc.bulkDiscountEnabled = bulk.enabled;
      doc.bulkPricingTiers = bulk.tiers as typeof doc.bulkPricingTiers;
      modified = true;
    }
  }

  const parsedDetailId = parsePositiveIntegerSupplierId(detail.id);
  if (parsedDetailId !== null) {
    const detailIdStr = String(parsedDetailId);
    if (detailIdStr !== String(doc._id) && doc.externalProductId !== detailIdStr) {
      doc.externalProductId = detailIdStr;
      modified = true;
    }
    const prevRef = (doc.supplierRef ?? {}) as {
      provider?: string;
      providerId?: string;
      providerKey?: string;
      productId?: string;
      productSlug?: string;
      productCode?: string;
    };
    if (prevRef.productId !== detailIdStr) {
      doc.supplierRef = {
        ...prevRef,
        productId: detailIdStr,
      };
      modified = true;
    }
  }

  if (detail.updatedAt) {
    const parsed = new Date(detail.updatedAt);
    if (!Number.isNaN(parsed.getTime())) {
      doc.externalUpdatedAt = parsed;
    }
  }

  doc.lastSyncedAt = syncTime;
  await doc.save();
  return modified;
}

async function runDetailEnrichment(params: {
  syncLog: SupplierSyncLogDoc;
  targets: Array<{ productMongoId: string; lookupRef: string }>;
  markupFactor: number;
  actor: string;
}) {
  if (detailEnrichmentActive) return;
  detailEnrichmentActive = true;
  const startedMs = params.syncLog.startedAt?.getTime() ?? Date.now();
  let detailsFetched = 0;
  let errorCount = params.syncLog.errorCount ?? 0;

  try {
    for (const target of params.targets) {
      try {
        const detail = await ggSoma.getProduct(target.lookupRef, 'detail');
        const doc = await Product.findById(target.productMongoId);
        if (doc) {
          await applyDetailPayloadToProductDoc(doc, detail, params.markupFactor, new Date());
        }
        detailsFetched++;
      } catch (err) {
        errorCount++;
        logger.warn(
          {
            syncId: params.syncLog.syncId,
            ref: target.lookupRef,
            err: err instanceof Error ? err.message : String(err),
          },
          'GG Soma detail fetch skipped for product',
        );
      }

      if (detailsFetched % 10 === 0 || detailsFetched + errorCount >= params.targets.length) {
        await SupplierSyncLog.updateOne(
          { syncId: params.syncLog.syncId },
          {
            $set: {
              detailsFetched,
              errorCount,
            },
          },
        ).catch(() => undefined);
      }
    }

    const completedAt = new Date();
    const finalStatus = errorCount > 0 ? 'PARTIAL' : 'COMPLETED';
    await SupplierSyncLog.updateOne(
      { syncId: params.syncLog.syncId },
      {
        $set: {
          status: finalStatus,
          completedAt,
          durationMs: completedAt.getTime() - startedMs,
          detailsFetched,
          errorCount,
        },
      },
    );
    await Supplier.findOneAndUpdate(
      { code: 'GG_SOMA' },
      {
        $set: {
          lastSyncAt: completedAt,
          lastSuccessfulSyncAt: completedAt,
          lastSyncStatus: finalStatus,
        },
      },
    );
    invalidatePublicCatalogCache();
    logger.info(
      { syncId: params.syncLog.syncId, detailsFetched, errorCount, actor: params.actor },
      'GG Soma product detail enrichment finished',
    );
  } finally {
    detailEnrichmentActive = false;
  }
}

/**
 * Synchronizes GG Soma Partner catalog into SSoma's central MongoDB database.
 * - Imports/updates providers into Categories.
 * - Creates newly discovered products with configured markup & fetched full details.
 * - Updates internal `supplierPrice`/`supplierCost`, `stockCount`, `availability`, `durationDays`,
 *   `warranty`, `bulkPricingTiers`, and `lastSyncedAt`.
 * - Detects inactive/removed supplier products (`supplierActive: false`, `OUT_OF_STOCK`).
 * - STRICTLY preserves manually edited `description`, `shortDescription`, `instructions`,
 *   `image`/`localImage`, and selling `price` (`manualOverrides`).
 */
export async function syncSupplierCatalogToDb(params: {
  actorClerkId?: string;
  trigger?: 'INITIAL' | 'MANUAL' | 'SCHEDULED';
  overwritePrices?: boolean;
  publishNewProducts?: boolean;
  fetchDetails?: boolean;
  waitForDetails?: boolean;
  stockOnly?: boolean;
}) {
  const supplierRecord = await ensureGgSomaSupplierRecord();
  const supplierMongoId = String(supplierRecord._id);

  if (supplierRecord.isEnabled === false) {
    throw AppError.unprocessable(
      'GG Soma supplier is currently disabled in Supplier Management.',
      'SUPPLIER_DISABLED',
    );
  }
  if (!ggSoma.configured) {
    throw AppError.serviceUnavailable(
      'GG Soma Partner API key is missing in backend/.env or Supplier credentials.',
      'SUPPLIER_UNCONFIGURED',
    );
  }

  if (syncInFlight) {
    throw AppError.conflict('A GG Soma catalog synchronization is already in progress', 'SYNC_IN_PROGRESS');
  }

  const runSync = async () => {
    const syncStarted = new Date();
    const trigger = params.trigger ?? 'MANUAL';
    const actor = params.actorClerkId
      ? params.actorClerkId.startsWith('system:')
        ? params.actorClerkId
        : `admin:${params.actorClerkId}`
      : 'system:scheduler';

    const syncLog = await SupplierSyncLog.create({
      syncId: `SYNC-${Date.now().toString(36).toUpperCase()}-${randomId(4)}`,
      supplierCode: 'GG_SOMA',
      trigger,
      status: 'RUNNING',
      triggeredBy: actor,
      startedAt: syncStarted,
    });

    await ensureGgSomaSupplierRecord();
    await Supplier.findOneAndUpdate(
      { code: 'GG_SOMA' },
      { $set: { lastSyncStatus: 'RUNNING', lastSyncError: '' } },
    );

    const sampleChanges: Array<{ slug: string; name: string; action: string; detail: string }> = [];
    const pushSample = (slug: string, name: string, action: string, detail: string) => {
      if (sampleChanges.length < 30) {
        sampleChanges.push({ slug, name, action, detail });
      }
    };

    try {
      clearSupplierCatalogCache();
      const settings = await getSettings();
      const markupFactor = 1 + (settings.defaultMarkupPercent ?? 20) / 100;
      const shouldPublishNew =
        params.publishNewProducts ?? settings.ggSomaPublishNewProducts ?? false;
      const shouldFetchDetails = params.stockOnly
        ? false
        : (params.fetchDetails ?? settings.ggSomaFetchDetailsOnSync ?? true);

      const [providers, supplierProducts] = await Promise.all([
        params.stockOnly ? Promise.resolve([] as GgSomaProvider[]) : getCachedSupplierProviders(true),
        getCachedSupplierProducts(undefined, true),
      ]);

      let emojiMediaMap = new Map<string, string>();
      if (!params.stockOnly && (supplierProducts.length > 0 || providers.length > 0)) {
        const emojiRequests: Array<{ externalProductId: string; emojiId: string }> = [];
        for (const prov of providers) {
          const eid = typeof prov.emoji?.customTelegramId === 'string' ? prov.emoji.customTelegramId.trim() : '';
          if (eid) {
            emojiRequests.push({ externalProductId: String(prov.id ?? prov.key ?? ''), emojiId: eid });
          }
        }
        for (const sp of supplierProducts) {
          const extId = String(sp.id ?? sp.ref ?? sp.slug ?? '').trim();
          const ids = extractEmojiIdsFromSupplierProduct(sp);
          if (ids.productEmojiId) {
            emojiRequests.push({ externalProductId: extId, emojiId: ids.productEmojiId });
          }
          if (ids.providerEmojiId) {
            emojiRequests.push({ externalProductId: extId, emojiId: ids.providerEmojiId });
          }
        }
        emojiMediaMap = await batchResolveGgSomaEmojiImages(emojiRequests, {
          baseUrl: ggSoma.baseUrl,
        });
      }

      // Safe Sync Guard #1: Never mark existing catalog out-of-stock on anomalous empty API payload
      const activeBeforeCount = await Product.countDocuments({
        source: 'SUPPLIER',
        supplierActive: { $ne: false },
      });
      if (supplierProducts.length === 0 && activeBeforeCount > 0) {
        const guardedAt = new Date();
        const guardMsg =
          'Safe Sync Guard triggered: Supplier returned 0 products while active items exist. Preserved current stock and visibility.';
        syncLog.status = 'PARTIAL';
        syncLog.completedAt = guardedAt;
        syncLog.durationMs = guardedAt.getTime() - syncStarted.getTime();
        syncLog.errorCount = 1;
        syncLog.errorMessage = guardMsg;
        syncLog.sampleChanges = [
          { slug: '*', name: 'Safe Sync Guard', action: 'SAFE_SYNC_ABORT', detail: guardMsg },
        ] as typeof syncLog.sampleChanges;
        await syncLog.save();

        await Supplier.findOneAndUpdate(
          { code: 'GG_SOMA' },
          { $set: { lastSyncAt: guardedAt, lastSyncStatus: 'PARTIAL', lastSyncError: guardMsg } },
        );

        return {
          syncId: syncLog.syncId,
          status: 'PARTIAL',
          safeGuardTriggered: true,
          providersFound: providers.length,
          productsFetched: 0,
          categoriesCreated: 0,
          categoriesUpdated: 0,
          productsCreated: 0,
          productsUpdated: 0,
          productsDeactivated: 0,
          productsReactivated: 0,
          detailsTotal: 0,
          detailsFetched: 0,
          backgroundDetailsRunning: false,
        };
      }

      let categoriesCreated = 0;
      let categoriesUpdated = 0;
      for (const prov of providers) {
        if (!prov.name) continue;
        const rawKey = String(prov.key ?? prov.slug ?? prov.ref ?? prov.name);
        const catSlug = slugify(rawKey);
        if (!catSlug) continue;
        const extProviderId = prov.id !== undefined && prov.id !== null ? String(prov.id) : '';
        const explicitProvImg = extractExplicitProviderImage(prov, ggSoma.baseUrl);
        const provEmojiId =
          typeof prov.emoji?.customTelegramId === 'string' ? prov.emoji.customTelegramId.trim() : '';
        const provImage = explicitProvImg || (provEmojiId ? emojiMediaMap.get(provEmojiId) || '' : '');

        const existingCat = await Category.findOne({
          $or: [{ slug: catSlug }, ...(rawKey ? [{ externalKey: rawKey }] : [])],
        });
        if (!existingCat) {
          await Category.create({
            name: prov.name.trim(),
            slug: catSlug,
            description: prov.description || `Digital products & subscriptions from ${prov.name.trim()}`,
            image: provImage,
            sortOrder: typeof prov.sortOrder === 'number' ? prov.sortOrder : 0,
            isPublished: true,
            externalKey: rawKey,
            externalProviderId: extProviderId,
            isProviderCategory: true,
          });
          categoriesCreated++;
        } else {
          let dirty = false;
          if (!existingCat.externalKey && rawKey) {
            existingCat.externalKey = rawKey;
            dirty = true;
          }
          if (!existingCat.externalProviderId && extProviderId) {
            existingCat.externalProviderId = extProviderId;
            dirty = true;
          }
          if (provImage && !existingCat.image) {
            existingCat.image = provImage;
            dirty = true;
          }
          if (dirty) {
            await existingCat.save();
            categoriesUpdated++;
          }
        }
      }

      let created = 0;
      let updated = 0;
      let reactivated = 0;
      let deactivated = 0;
      let errorCount = 0;

      const seenProductObjectIds = new Set<string>();
      const detailTargets: Array<{ productMongoId: string; lookupRef: string }> = [];
      const newlyCreatedIds: string[] = [];
      const restockedIds: string[] = [];
      const soldOutIds: string[] = [];

      for (const sp of supplierProducts) {
        const parsedExtId = parsePositiveIntegerSupplierId(sp.id);
        const extId = parsedExtId !== null ? String(parsedExtId) : '';
        const refId = extId || String(sp.ref ?? sp.slug ?? sp.code ?? sp.productCode ?? '').trim();
        if (!refId || !sp.name) continue;

        try {
          const unitCostMinor = extractSupplierUnitPriceMinor(sp);
          const catalogCostMinor = extractSupplierCatalogPriceMinor(sp);
          const suggestedPriceMinor = computeSuggestedSellingPriceMinor(unitCostMinor, markupFactor);
          const stockInfo = extractSupplierStockInfo(sp);
          const deliveryType = normalizeDeliveryType(sp.deliveryType);
          const { providerName, providerKey, providerId } = extractSupplierProviderInfo(sp);
          const catSlug = providerKey || 'digital-subscriptions';
          const rawProductCode = String(sp.productCode ?? sp.code ?? '').trim();
          const mediaBundle = await resolveProductMediaBundle(sp, emojiMediaMap);
          const rawApiImage = mediaBundle.primaryUrl;
          const warrantyEnabled = Boolean(sp.warranty?.enabled);
          const warrantyDays =
            typeof sp.warranty?.days === 'number' ? sp.warranty.days : null;
          const durationDays =
            typeof sp.durationDays === 'number' ? sp.durationDays : null;

          // Ensure provider has a Category record even if not in /catalog/providers
          if (catSlug && providerName) {
            const catExists = await Category.exists({ slug: catSlug });
            if (!catExists) {
              await Category.create({
                name: providerName,
                slug: catSlug,
                description: `Digital products & subscriptions from ${providerName}`,
                isPublished: true,
                externalKey: providerKey,
                externalProviderId: providerId,
                isProviderCategory: true,
              }).catch(() => undefined);
            }
          }

          const orClauses: Record<string, unknown>[] = [
            { externalProductId: refId },
            { 'supplierRef.productId': refId },
          ];
          if (sp.slug) {
            orClauses.push({ externalProductSlug: String(sp.slug).toLowerCase().trim() });
            orClauses.push({ 'supplierRef.productSlug': sp.slug });
          }
          if (rawProductCode) {
            orClauses.push({ externalProductCode: rawProductCode });
            orClauses.push({ 'supplierRef.productCode': rawProductCode });
          }

          const existing = await Product.findOne({
            source: 'SUPPLIER',
            $or: orClauses,
          });

          const nextAvailable = stockInfo.inStock && stockInfo.count > 0;
          const nextStockStatus: ProductAvailability = nextAvailable
            ? stockInfo.availability
            : 'OUT_OF_STOCK';

          if (existing) {
            seenProductObjectIds.add(String(existing._id));
            const overrides = {
              name: Boolean(existing.manualOverrides?.name),
              description: Boolean(existing.manualOverrides?.description),
              shortDescription: Boolean(existing.manualOverrides?.shortDescription),
              instructions: Boolean(existing.manualOverrides?.instructions),
              image: Boolean(existing.manualOverrides?.image),
              price: Boolean(existing.manualOverrides?.price),
              category: Boolean(existing.manualOverrides?.category),
            };

            const wasInactive = existing.supplierActive === false;
            const wasUnavailable =
              existing.isAvailable === false || existing.availability === 'OUT_OF_STOCK';
            const prevCost = existing.supplierCost ?? 0;
            const prevAvail = existing.availability;
            const prevImage = existing.image ?? '';

            if (!overrides.name && sp.name.trim()) {
              existing.name = sp.name.trim();
            }

            existing.supplierId = supplierMongoId;
            if (extId && extId !== String(existing._id)) {
              existing.externalProductId = extId;
            }
            existing.externalProductSlug = sp.slug
              ? String(sp.slug).toLowerCase().trim()
              : existing.externalProductSlug || '';
            existing.externalProductCode = rawProductCode;
            existing.productCode = rawProductCode;
            existing.supplierPrice = unitCostMinor;
            existing.supplierCost = unitCostMinor;
            existing.supplierCatalogPrice = catalogCostMinor;
            existing.stockCount = stockInfo.count;
            existing.isAvailable = nextAvailable;
            existing.stockStatus = nextStockStatus;
            existing.availability = nextStockStatus;
            existing.minQuantity = stockInfo.minQuantity;
            existing.maxQuantity = stockInfo.maxQuantity;
            existing.durationDays = durationDays;
            existing.warrantyEnabled = warrantyEnabled;
            existing.warrantyDays = warrantyDays;
            existing.deliveryType = deliveryType;
            existing.providerName = providerName;
            existing.providerKey = providerKey;
            existing.providerId = providerId;
            if (!overrides.category && (!existing.categorySlug || existing.categorySlug === 'object-object')) {
              existing.categorySlug = catSlug;
            }
            existing.supplierActive = true;
            existing.lastSyncedAt = syncStarted;
            const prevSupplierRef = (existing.supplierRef ?? {}) as {
              provider?: string;
              providerId?: string;
              providerKey?: string;
              productId?: string;
              productSlug?: string;
              productCode?: string;
            };
            const existingValidExtId = parsePositiveIntegerSupplierId(existing.externalProductId);
            const prevValidRefId = parsePositiveIntegerSupplierId(prevSupplierRef.productId);
            const preservedProductId =
              extId ||
              (prevValidRefId !== null ? String(prevValidRefId) : '') ||
              (existingValidExtId !== null ? String(existingValidExtId) : '');
            existing.supplierRef = {
              provider: providerName,
              providerId: providerId || prevSupplierRef.providerId || undefined,
              providerKey: providerKey || prevSupplierRef.providerKey || undefined,
              productId: preservedProductId || undefined,
              productSlug: sp.slug ? String(sp.slug) : prevSupplierRef.productSlug || undefined,
              productCode: rawProductCode || prevSupplierRef.productCode || undefined,
            };

            // Strictly preserve manually edited selling prices!
            if (params.overwritePrices && !overrides.price && suggestedPriceMinor > 0) {
              existing.price = suggestedPriceMinor;
            }

            // Strictly preserve manually edited or locally uploaded images,
            // and never downgrade an explicit full-resolution image to a low-res thumbnail/emoji!
            if (mediaBundle.preferredEmojiId) {
              existing.externalEmojiId = mediaBundle.preferredEmojiId;
            }
            if (
              !overrides.image &&
              !existing.localImage &&
              rawApiImage &&
              shouldReplaceSupplierImageUrl(
                existing.imageUrl ?? '',
                rawApiImage,
                mediaBundle.isFullResExplicit,
              )
            ) {
              const prevGallery = JSON.stringify(existing.images ?? []);
              const nextGallery = JSON.stringify(mediaBundle.images);
              if (
                existing.imageUrl !== rawApiImage ||
                !existing.image ||
                prevGallery !== nextGallery
              ) {
                existing.imageUrl = rawApiImage;
                existing.images = mediaBundle.images;
                existing.imageSource = 'SUPPLIER';
                existing.image = resolveEffectiveProductImage(existing);
              }
            }

            const bulk = extractBulkTiers(sp, markupFactor, unitCostMinor, existing.price);
            existing.bulkDiscountEnabled = bulk.enabled;
            existing.bulkPricingTiers = bulk.tiers as typeof existing.bulkPricingTiers;

            // If inline detail fields happen to exist on list/mock response, apply respecting overrides
            if (!params.stockOnly && (sp.description || sp.instructions)) {
              await applyDetailPayloadToProductDoc(existing, sp, markupFactor, syncStarted);
            } else {
              await existing.save();
            }

            if ((wasInactive || wasUnavailable) && nextAvailable) {
              reactivated++;
              restockedIds.push(String(existing._id));
              pushSample(
                existing.slug,
                existing.name,
                'REACTIVATED',
                `Stock returned (${stockInfo.count}); automatically restored on Website & Telegram`,
              );
            } else if (!wasUnavailable && !nextAvailable) {
              deactivated++;
              soldOutIds.push(String(existing._id));
              pushSample(
                existing.slug,
                existing.name,
                'HIDDEN_OUT_OF_STOCK',
                'Stock reached 0 / inStock=false; hidden from Website & Telegram (record preserved)',
              );
            } else if (prevCost !== unitCostMinor || prevAvail !== nextStockStatus || prevImage !== (existing.image ?? '')) {
              pushSample(
                existing.slug,
                existing.name,
                'UPDATED',
                `Cost ${prevCost}→${unitCostMinor}, Stock ${stockInfo.count} (${nextStockStatus})${prevImage !== (existing.image ?? '') ? ' · Image updated' : ''}`,
              );
            }

            const needsDetail = !params.stockOnly && (shouldFetchDetails || !existing.description?.trim());
            if (needsDetail && !(sp.description && existing.description)) {
              detailTargets.push({ productMongoId: String(existing._id), lookupRef: refId });
            }
            updated++;
          } else {
            const baseSlug = slugify(sp.slug || sp.name) || `product-${slugify(refId)}`;
            const slugCollision = await Product.findOne({ slug: baseSlug });
            const finalSlug = slugCollision ? `${baseSlug}-${slugify(refId)}` : baseSlug;

            const fmt = normalizeDescriptionFormat(sp.descriptionFormat);
            const sanitizedInlineDesc = sanitizeSupplierDescription(sp.description, fmt);
            const shortDesc = sp.shortDescription?.trim()
              ? sp.shortDescription.trim()
              : deriveShortDescriptionFromHtmlOrText(sanitizedInlineDesc, sp.name);
            const inlineInstructions = typeof sp.instructions === 'string' ? sp.instructions.trim() : '';
            const bulk = extractBulkTiers(sp, markupFactor, unitCostMinor, suggestedPriceMinor);

            const benefits =
              extractHighlightsFromHtml(sanitizedInlineDesc).length > 0
                ? extractHighlightsFromHtml(sanitizedInlineDesc)
                : [
                    'Verified digital fulfillment upon payment confirmation',
                    'Accessible directly in your SSoma Dashboard and linked Telegram chat',
                    'Dedicated SSoma support coverage',
                  ];

            const createdDoc = await Product.create({
              name: sp.name.trim(),
              slug: finalSlug,
              shortDescription: shortDesc,
              description:
                sanitizedInlineDesc ||
                `Purchase ${sp.name.trim()} securely through SSoma with verified digital delivery.`,
              descriptionFormat: fmt,
              instructions: inlineInstructions,
              deliveryInstructions: inlineInstructions,
              benefits,
              image: rawApiImage,
              imageUrl: rawApiImage,
              images: mediaBundle.images,
              imageSource: rawApiImage ? 'SUPPLIER' : 'NONE',
              externalEmojiId: mediaBundle.preferredEmojiId,
              localImage: '',
              categorySlug: catSlug,
              providerName,
              providerKey,
              providerId,
              price: suggestedPriceMinor,
              currency: sp.currency || 'USD',
              stockCount: stockInfo.count,
              isAvailable: nextAvailable,
              stockStatus: nextStockStatus,
              availability: nextStockStatus,
              durationDays,
              warrantyEnabled,
              warrantyDays,
              bulkDiscountEnabled: bulk.enabled,
              bulkPricingTiers: bulk.tiers,
              deliveryType,
              minQuantity: stockInfo.minQuantity,
              maxQuantity: stockInfo.maxQuantity,
              source: 'SUPPLIER',
              supplierId: supplierMongoId,
              externalProductId: extId,
              externalProductSlug: sp.slug ? String(sp.slug).toLowerCase().trim() : '',
              externalProductCode: rawProductCode,
              productCode: rawProductCode,
              supplierPrice: unitCostMinor,
              supplierCost: unitCostMinor,
              supplierCatalogPrice: catalogCostMinor,
              supplierActive: true,
              lastSyncedAt: syncStarted,
              supplierRef: {
                provider: providerName,
                providerId: providerId || undefined,
                providerKey: providerKey || undefined,
                productId: extId || undefined,
                productSlug: sp.slug ? String(sp.slug) : undefined,
                productCode: rawProductCode || undefined,
              },
              isActive: shouldPublishNew,
              isPublished: shouldPublishNew,
              websiteVisible: true,
              visibleOnWebsite: true,
              telegramVisible: true,
              visibleOnTelegram: true,
            });

            seenProductObjectIds.add(String(createdDoc._id));
            created++;
            if (createdDoc.isPublished && createdDoc.isAvailable) {
              newlyCreatedIds.push(String(createdDoc._id));
            }
            pushSample(
              createdDoc.slug,
              createdDoc.name,
              'CREATED',
              `New supplier product imported (stock ${stockInfo.count})`,
            );

            if (shouldFetchDetails && !sp.description) {
              detailTargets.push({ productMongoId: String(createdDoc._id), lookupRef: refId });
            }
          }
        } catch (err) {
          errorCount++;
          logger.warn(
            { refId, err: err instanceof Error ? err.message : String(err) },
            'Error importing GG Soma product',
          );
          pushSample(
            String(sp.slug || refId),
            sp.name || refId,
            'ERROR',
            err instanceof Error ? err.message : 'Sync failed',
          );
        }
      }

      // Detect supplier products removed or deactivated upstream cleanly with Safe Sync Guard #2
      const activeImportedDocs = await Product.find({
        source: 'SUPPLIER',
        supplierActive: { $ne: false },
      }).select('_id slug name');

      const missingDocs = activeImportedDocs.filter(
        (candidate) => !seenProductObjectIds.has(String(candidate._id)),
      );
      const massDropGuarded =
        activeImportedDocs.length >= 10 && missingDocs.length / activeImportedDocs.length > 0.5;

      if (massDropGuarded) {
        const guardNote = `Safe Sync Guard: Supplier response omitted ${missingDocs.length}/${activeImportedDocs.length} active products (>50%). Preserved existing availability to protect against partial API outages.`;
        logger.warn({ missingCount: missingDocs.length, activeCount: activeImportedDocs.length }, guardNote);
        pushSample('*', 'Safe Sync Guard', 'SAFE_SYNC_GUARD', guardNote);
      } else {
        for (const candidate of missingDocs) {
          await Product.updateOne(
            { _id: candidate._id },
            {
              $set: {
                supplierActive: false,
                isAvailable: false,
                stockStatus: 'OUT_OF_STOCK',
                availability: 'OUT_OF_STOCK',
                stockCount: 0,
                lastSyncedAt: syncStarted,
              },
            },
          );
          deactivated++;
          soldOutIds.push(String(candidate._id));
          pushSample(
            candidate.slug,
            candidate.name,
            'DEACTIVATED',
            'No longer returned by supplier catalog; hidden as OUT_OF_STOCK (record preserved)',
          );
        }
      }

      const inlineDetailsMode =
        params.waitForDetails === true ||
        env.NODE_ENV === 'test' ||
        detailTargets.length <= 15;

      syncLog.providersFound = providers.length;
      syncLog.productsFetched = supplierProducts.length;
      syncLog.detailsTotal = detailTargets.length;
      syncLog.createdCount = created;
      syncLog.updatedCount = updated;
      syncLog.deactivatedCount = deactivated;
      syncLog.reactivatedCount = reactivated;
      syncLog.errorCount = errorCount;
      syncLog.sampleChanges = sampleChanges as typeof syncLog.sampleChanges;
      await syncLog.save();

      invalidatePublicCatalogCache();

      const dispatchPostSyncChannelUpdates = async () => {
        const hasCatalogChanges =
          newlyCreatedIds.length > 0 || restockedIds.length > 0 || soldOutIds.length > 0;
        if (!hasCatalogChanges || massDropGuarded) {
          return;
        }
        try {
          const paceMs = env.NODE_ENV === 'test' ? 0 : 250;
          const sleepPace = () =>
            paceMs > 0 ? new Promise((resolve) => setTimeout(resolve, paceMs)) : Promise.resolve();

          for (const prodId of newlyCreatedIds.slice(0, 25)) {
            await announceNewProductToChannel(prodId).catch((err) => {
              logger.warn({ prodId, err }, 'Post-sync new product channel announcement failed');
            });
            await sleepPace();
          }

          for (const prodId of restockedIds.slice(0, 25)) {
            await announceStockChangeToChannel(prodId, 'RESTOCK').catch((err) => {
              logger.warn({ prodId, err }, 'Post-sync restock channel announcement failed');
            });
            await sleepPace();
          }

          for (const prodId of soldOutIds.slice(0, 25)) {
            await announceStockChangeToChannel(prodId, 'SOLD_OUT').catch((err) => {
              logger.warn({ prodId, err }, 'Post-sync sold-out channel announcement failed');
            });
            await sleepPace();
          }

          await publishAvailableProductsCatalog({
            actorClerkId: actor || 'system:gg_soma_sync',
            actorRole: 'SYSTEM',
            trigger: 'POST_SYNC',
            waitForCompletion: env.NODE_ENV === 'test' || params.waitForDetails === true,
          }).catch((err) => {
            logger.warn({ err }, 'Post-sync Available Products catalog publish skipped/failed');
          });
        } catch (err) {
          logger.warn({ err, syncId: syncLog.syncId }, 'Post-sync Telegram channel hooks failed');
        }
      };

      if (inlineDetailsMode && detailTargets.length > 0) {
        await runDetailEnrichment({
          syncLog,
          targets: detailTargets,
          markupFactor,
          actor,
        });
        if (env.NODE_ENV === 'test' || params.waitForDetails === true) {
          await dispatchPostSyncChannelUpdates();
        } else {
          void dispatchPostSyncChannelUpdates();
        }
      } else if (detailTargets.length > 0) {
        void runDetailEnrichment({
          syncLog,
          targets: detailTargets,
          markupFactor,
          actor,
        })
          .then(() => dispatchPostSyncChannelUpdates())
          .catch((err) => {
            logger.error({ err, syncId: syncLog.syncId }, 'Background detail enrichment error');
          });
      } else {
        const completedAt = new Date();
        const finalStatus = errorCount > 0 ? 'PARTIAL' : 'COMPLETED';
        syncLog.status = finalStatus;
        syncLog.completedAt = completedAt;
        syncLog.durationMs = completedAt.getTime() - syncStarted.getTime();
        await syncLog.save();

        await Supplier.findOneAndUpdate(
          { code: 'GG_SOMA' },
          {
            $set: {
              lastSyncAt: completedAt,
              lastSuccessfulSyncAt: completedAt,
              lastSyncStatus: finalStatus,
              lastSyncStats: {
                providersFound: providers.length,
                productsFetched: supplierProducts.length,
                created,
                updated,
                deactivated,
                reactivated,
                errorCount,
              },
            },
          },
          { upsert: true },
        );

        if (env.NODE_ENV === 'test' || params.waitForDetails === true) {
          await dispatchPostSyncChannelUpdates();
        } else {
          void dispatchPostSyncChannelUpdates();
        }
      }

      const refreshedLog = await SupplierSyncLog.findOne({ syncId: syncLog.syncId });
      await recordAudit({
        actor,
        action: 'supplier.catalog_sync',
        entityType: 'Supplier',
        entityId: 'GG_SOMA',
        meta: {
          syncId: syncLog.syncId,
          trigger,
          providersFound: providers.length,
          productsFound: supplierProducts.length,
          categoriesCreated,
          categoriesUpdated,
          productsCreated: created,
          productsUpdated: updated,
          productsDeactivated: deactivated,
          productsReactivated: reactivated,
          detailsQueued: detailTargets.length,
          detailsCompleted: refreshedLog?.detailsFetched ?? 0,
        },
      });

      return {
        syncId: syncLog.syncId,
        status: refreshedLog?.status ?? syncLog.status,
        trigger,
        providersFound: providers.length,
        productsFound: supplierProducts.length,
        categoriesCreated,
        categoriesUpdated,
        productsCreated: created,
        productsUpdated: updated,
        productsDeactivated: deactivated,
        productsReactivated: reactivated,
        detailsTotal: detailTargets.length,
        detailsFetched: refreshedLog?.detailsFetched ?? 0,
        backgroundDetailsRunning: !inlineDetailsMode && detailTargets.length > 0,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'GG Soma synchronization failed';
      const failedAt = new Date();
      syncLog.status = 'FAILED';
      syncLog.completedAt = failedAt;
      syncLog.durationMs = failedAt.getTime() - syncStarted.getTime();
      syncLog.errorMessage = msg;
      await syncLog.save().catch(() => undefined);

      await Supplier.findOneAndUpdate(
        { code: 'GG_SOMA' },
        {
          $set: { lastSyncStatus: 'FAILED', lastSyncError: msg },
          $setOnInsert: { name: 'GG Soma Partner API', code: 'GG_SOMA' },
        },
        { upsert: true },
      ).catch(() => undefined);

      throw err;
    }
  };

  const p = runSync().finally(() => {
    syncInFlight = null;
  });
  syncInFlight = p;
  return p as ReturnType<typeof runSync>;
}

/**
 * Starts the automatic GG Soma catalog scheduler:
 * - Runs initial catalog import on first startup if zero supplier products exist in MongoDB.
 * - Periodically checks `settings.ggSomaAutoSyncEnabled` and `settings.ggSomaSyncIntervalMinutes`
 *   to keep stock, supplier prices, new items, and inactive items fresh without manual action.
 */
export function startSupplierSyncScheduler(): void {
  if (env.NODE_ENV === 'test') return;
  stopSupplierSyncScheduler();

  startupTimeout = setTimeout(() => {
    void (async () => {
      try {
        if (!ggSoma.configured || syncInFlight || detailEnrichmentActive) return;
        const importedCount = await Product.countDocuments({ source: 'SUPPLIER' });
        if (importedCount === 0) {
          logger.info('No GG Soma supplier products in database; starting initial catalog import...');
          await syncSupplierCatalogToDb({
            trigger: 'INITIAL',
            actorClerkId: 'system:initial',
            fetchDetails: true,
            waitForDetails: false,
          });
        }
      } catch (err) {
        logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Initial GG Soma catalog import skipped/failed on startup',
        );
      }
    })();
  }, 8_000);
  startupTimeout.unref();

  schedulerInterval = setInterval(() => {
    void (async () => {
      try {
        if (!ggSoma.configured || syncInFlight || detailEnrichmentActive) return;
        const [settings, supplier] = await Promise.all([
          getSettings(),
          ensureGgSomaSupplierRecord(),
        ]);
        if (settings.ggSomaAutoSyncEnabled === false) return;

        const intervalMin = Math.max(5, Number(settings.ggSomaSyncIntervalMinutes ?? 15));
        const intervalMs = intervalMin * 60_000;
        const lastSyncAtMs = supplier.lastSyncAt ? new Date(supplier.lastSyncAt).getTime() : 0;
        if (Date.now() - lastSyncAtMs >= intervalMs) {
          logger.info({ intervalMin }, 'Running scheduled GG Soma catalog synchronization');
          await syncSupplierCatalogToDb({
            trigger: 'SCHEDULED',
            actorClerkId: 'system:scheduler',
            fetchDetails: settings.ggSomaFetchDetailsOnSync ?? true,
            waitForDetails: false,
          });
        }
      } catch (err) {
        logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Scheduled GG Soma catalog sync cycle encountered an error',
        );
      }
    })();
  }, 60_000);
  schedulerInterval.unref();
}

export function stopSupplierSyncScheduler(): void {
  if (startupTimeout) {
    clearTimeout(startupTimeout);
    startupTimeout = null;
  }
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
}

/**
 * Returns dedicated Stock Synchronization monitor metrics & auto-hidden out-of-stock products.
 */
export async function getStockSyncOverviewForAdmin() {
  const [supplier, settings, counts, hiddenOutOfStockDocs, recentSyncLogs, runningSync] =
    await Promise.all([
      ensureGgSomaSupplierRecord(),
      getSettings(),
      Promise.all([
        Product.countDocuments({ source: 'SUPPLIER' }),
        Product.countDocuments({
          source: 'SUPPLIER',
          isAvailable: { $ne: false },
          stockStatus: 'IN_STOCK',
        }),
        Product.countDocuments({
          source: 'SUPPLIER',
          isAvailable: { $ne: false },
          stockStatus: 'LIMITED',
        }),
        Product.countDocuments({
          source: 'SUPPLIER',
          $or: [{ isAvailable: false }, { stockStatus: 'OUT_OF_STOCK' }, { availability: 'OUT_OF_STOCK' }],
        }),
        Product.countDocuments({
          isPublished: true,
          isActive: { $ne: false },
          isAvailable: { $ne: false },
          availability: { $ne: 'OUT_OF_STOCK' },
          websiteVisible: { $ne: false },
          visibleOnWebsite: { $ne: false },
        }),
        Product.countDocuments({
          isPublished: true,
          isActive: { $ne: false },
          isAvailable: { $ne: false },
          availability: { $ne: 'OUT_OF_STOCK' },
          telegramVisible: { $ne: false },
          visibleOnTelegram: { $ne: false },
        }),
      ]),
      Product.find({
        source: 'SUPPLIER',
        $or: [{ isAvailable: false }, { stockStatus: 'OUT_OF_STOCK' }, { availability: 'OUT_OF_STOCK' }],
      })
        .sort({ lastSyncedAt: -1 })
        .limit(50)
        .select('name slug providerName stockCount stockStatus isActive isPublished websiteVisible telegramVisible supplierActive lastSyncedAt')
        .lean(),
      SupplierSyncLog.find({}).sort({ startedAt: -1 }).limit(15).lean(),
      SupplierSyncLog.findOne({ status: 'RUNNING' }).sort({ startedAt: -1 }).lean(),
    ]);

  return {
    configured: ggSoma.configured,
    supplier: {
      id: String(supplier._id),
      name: supplier.name,
      code: supplier.code,
      status: supplier.status,
      lastSyncAt: supplier.lastSyncAt ?? null,
      lastSuccessfulSyncAt: supplier.lastSuccessfulSyncAt ?? null,
      lastSyncStatus: supplier.lastSyncStatus ?? 'IDLE',
      lastSyncError: supplier.lastSyncError ?? '',
    },
    settings: {
      autoSyncEnabled: settings.ggSomaAutoSyncEnabled ?? true,
      syncIntervalMinutes: settings.ggSomaSyncIntervalMinutes ?? 15,
      publishNewProducts: settings.ggSomaPublishNewProducts ?? false,
      fetchDetailsOnSync: settings.ggSomaFetchDetailsOnSync ?? true,
      defaultMarkupPercent: settings.defaultMarkupPercent ?? 20,
    },
    metrics: {
      totalSupplierProducts: counts[0],
      inStockCount: counts[1],
      limitedCount: counts[2],
      autoHiddenOutOfStockCount: counts[3],
      websiteLiveCount: counts[4],
      telegramLiveCount: counts[5],
    },
    hiddenOutOfStockProducts: hiddenOutOfStockDocs.map((p) => ({
      id: String(p._id),
      name: p.name,
      slug: p.slug,
      providerName: p.providerName ?? '',
      stockCount: p.stockCount ?? 0,
      stockStatus: p.stockStatus ?? 'OUT_OF_STOCK',
      isActive: p.isActive !== false && p.isPublished !== false,
      websiteVisible: p.websiteVisible !== false,
      telegramVisible: p.telegramVisible !== false,
      supplierActive: p.supplierActive !== false,
      lastSyncedAt: p.lastSyncedAt ?? null,
    })),
    runningSync,
    recentSyncLogs,
  };
}
