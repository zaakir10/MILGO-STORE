import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import {
  Category,
  Product,
  getSettings,
  resolveEffectiveProductImage,
  toPublicProduct,
  type BulkPricingTier,
  type CategoryDoc,
  type DescriptionFormat,
  type ProductDoc,
  type PublicProductDTO,
  type DeliveryType,
  type ProductAvailability,
  type ProductSource,
  type SupplierRef,
} from '../models/index.js';
import { sanitizeProductHtml } from '../utils/html.js';
import { AppError } from '../utils/errors.js';
import { pageParams, type Paged } from '../utils/domain.js';
import { encryptSensitivePayload } from '../utils/security.js';
import { parsePositiveIntegerSupplierId } from '../integrations/gg-soma/client.js';
import { recordAudit } from './auditService.js';

interface PublicCatalogCacheEntry<T> {
  data: T;
  expiresAt: number;
}

const PUBLIC_CACHE_TTL_MS = 60_000;
const publicCatalogCache = new Map<string, PublicCatalogCacheEntry<unknown>>();

export function invalidatePublicCatalogCache(): void {
  publicCatalogCache.clear();
}

function getCachedPublic<T>(key: string): T | null {
  const entry = publicCatalogCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    publicCatalogCache.delete(key);
    return null;
  }
  return entry.data as T;
}

function setCachedPublic<T>(key: string, data: T): void {
  publicCatalogCache.set(key, { data, expiresAt: Date.now() + PUBLIC_CACHE_TTL_MS });
}

export interface PublicProductFilter {
  search?: string;
  category?: string;
  provider?: string;
  deliveryType?: DeliveryType;
  availability?: ProductAvailability;
  featured?: boolean;
  popular?: boolean;
  offers?: boolean;
  sort?: 'newest' | 'price_asc' | 'price_desc' | 'popular';
  page?: number;
  limit?: number;
}

function buildLivePublicProductFilter(channel: 'website' | 'telegram'): Record<string, unknown> {
  return {
    isPublished: true,
    isActive: { $ne: false },
    isAvailable: { $ne: false },
    stockStatus: { $ne: 'OUT_OF_STOCK' },
    availability: { $ne: 'OUT_OF_STOCK' },
    ...(channel === 'telegram'
      ? { visibleOnTelegram: { $ne: false }, telegramVisible: { $ne: false } }
      : { visibleOnWebsite: { $ne: false }, websiteVisible: { $ne: false } }),
  };
}

interface PublicCatalogSortableItem {
  dto: PublicProductDTO;
  isFeatured: boolean;
  isPopular: boolean;
  salesCount: number;
  createdAtMs: number;
}

const channelBaseCatalogInflight = new Map<
  'website' | 'telegram',
  Promise<PublicCatalogSortableItem[]>
>();

async function getLiveChannelCatalogItems(
  channel: 'website' | 'telegram',
): Promise<PublicCatalogSortableItem[]> {
  const baseCacheKey = `base_live:${channel}`;
  const cached = getCachedPublic<PublicCatalogSortableItem[]>(baseCacheKey);
  if (cached) return cached;

  const existingInflight = channelBaseCatalogInflight.get(channel);
  if (existingInflight) return existingInflight;

  const loadPromise = (async () => {
    const baseFilter = buildLivePublicProductFilter(channel);
    const docs = await Product.find(baseFilter)
      .select(
        '_id name slug shortDescription description descriptionFormat instructions benefits features image imageUrl localImage images categoryId categorySlug providerName providerKey price currency compareAtPrice source manualStock stockCount stockStatus availability isAvailable durationDays warrantyEnabled warrantyDays bulkDiscountEnabled bulkPricingTiers deliveryType deliveryInstructions minQuantity maxQuantity isFeatured isPopular salesCount createdAt updatedAt',
      )
      .lean();

    const mapped: PublicCatalogSortableItem[] = docs.map((d) => ({
      dto: toPublicProduct(d as unknown as Parameters<typeof toPublicProduct>[0]),
      isFeatured: Boolean(d.isFeatured),
      isPopular: Boolean(d.isPopular),
      salesCount: Number(d.salesCount ?? 0),
      createdAtMs: d.createdAt ? new Date(d.createdAt).getTime() : 0,
    }));

    setCachedPublic(baseCacheKey, mapped);
    return mapped;
  })();

  channelBaseCatalogInflight.set(channel, loadPromise);
  try {
    return await loadPromise;
  } finally {
    channelBaseCatalogInflight.delete(channel);
  }
}

export async function listPublicProducts(
  params: PublicProductFilter & { channel?: 'website' | 'telegram' },
): Promise<Paged<PublicProductDTO>> {
  const channel = params.channel ?? 'website';
  const cacheKey = `list:${channel}:${JSON.stringify(params)}`;
  const cached = getCachedPublic<Paged<PublicProductDTO>>(cacheKey);
  if (cached) return cached;

  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 12, 60);
  const allLive = await getLiveChannelCatalogItems(channel);

  const catLower = params.category?.toLowerCase().trim() ?? '';
  const catRaw = params.category?.trim() ?? '';
  const provLower = params.provider?.trim().toLowerCase() ?? '';
  const searchLower = params.search?.trim().toLowerCase() ?? '';

  const filtered = allLive.filter(({ dto }) => {
    if (catRaw) {
      const slugMatch = (dto.categorySlug ?? '').toLowerCase() === catLower;
      const idMatch = (dto.categoryId ?? '') === catRaw;
      if (!slugMatch && !idMatch) return false;
    }
    if (provLower && (dto.providerName ?? '').trim().toLowerCase() !== provLower) {
      return false;
    }
    if (params.deliveryType && dto.deliveryType !== params.deliveryType) {
      return false;
    }
    if (params.availability && dto.availability !== params.availability) {
      return false;
    }
    if (params.featured !== undefined && dto.isFeatured !== params.featured) {
      return false;
    }
    if (params.popular !== undefined && dto.isPopular !== params.popular) {
      return false;
    }
    if (params.offers) {
      if (!dto.compareAtPrice || dto.compareAtPrice <= dto.price) return false;
    }
    if (searchLower) {
      const haystackName = dto.name.toLowerCase();
      const haystackDesc = (dto.shortDescription ?? '').toLowerCase();
      const haystackProv = (dto.providerName ?? '').toLowerCase();
      const haystackCat = (dto.categorySlug ?? '').toLowerCase();
      if (
        !haystackName.includes(searchLower) &&
        !haystackDesc.includes(searchLower) &&
        !haystackProv.includes(searchLower) &&
        !haystackCat.includes(searchLower)
      ) {
        return false;
      }
    }
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    if (params.sort === 'price_asc') {
      return a.dto.price - b.dto.price || b.createdAtMs - a.createdAtMs;
    }
    if (params.sort === 'price_desc') {
      return b.dto.price - a.dto.price || b.createdAtMs - a.createdAtMs;
    }
    if (params.sort === 'popular') {
      return (
        Number(b.isPopular) - Number(a.isPopular) ||
        b.salesCount - a.salesCount ||
        b.createdAtMs - a.createdAtMs
      );
    }
    if (params.sort === 'newest') {
      return b.createdAtMs - a.createdAtMs;
    }
    return Number(b.isFeatured) - Number(a.isFeatured) || b.createdAtMs - a.createdAtMs;
  });

  const total = sorted.length;
  const sliced = sorted.slice(skip, skip + limit).map((item) => item.dto);

  const result: Paged<PublicProductDTO> = {
    items: sliced,
    total,
    page,
    limit,
    hasMore: skip + sliced.length < total,
  };

  setCachedPublic(cacheKey, result);
  return result;
}

export async function getPublicProductBySlugOrId(
  slugOrId: string,
  channel: 'website' | 'telegram' = 'website',
): Promise<PublicProductDTO> {
  const clean = slugOrId.trim();
  const cacheKey = `detail:${channel}:${clean.toLowerCase()}`;
  const cached = getCachedPublic<PublicProductDTO>(cacheKey);
  if (cached) return cached;

  const visibilityClause = buildLivePublicProductFilter(channel);

  const query = Types.ObjectId.isValid(clean)
    ? {
        ...visibilityClause,
        $or: [{ _id: clean }, { slug: clean.toLowerCase() }],
      }
    : {
        ...visibilityClause,
        slug: clean.toLowerCase(),
      };

  const doc = await Product.findOne(query);
  if (!doc) {
    throw AppError.notFound('Product not found', 'PRODUCT_NOT_FOUND');
  }

  const dto = toPublicProduct(doc);
  setCachedPublic(cacheKey, dto);
  return dto;
}

export async function listPublicCategories(channel: 'website' | 'telegram' = 'website') {
  const cacheKey = `categories:${channel}`;
  const cached = getCachedPublic<
    Array<{
      id: string;
      name: string;
      slug: string;
      description: string;
      image: string;
      icon: string;
      sortOrder: number;
      productCount: number;
    }>
  >(cacheKey);
  if (cached) return cached;

  const categoryChannelClause =
    channel === 'telegram'
      ? { telegramVisible: { $ne: false } }
      : { websiteVisible: { $ne: false } };

  const [categories, counts] = await Promise.all([
    Category.find({
      isPublished: true,
      isActive: { $ne: false },
      ...categoryChannelClause,
    }).sort({ sortOrder: 1, name: 1 }),
    Product.aggregate<{ _id: string; count: number }>([
      { $match: buildLivePublicProductFilter(channel) },
      { $group: { _id: '$categorySlug', count: { $sum: 1 } } },
    ]),
  ]);

  const countMap = new Map(counts.map((c) => [c._id, c.count]));
  const result = categories.map((c) => ({
    id: String(c._id),
    name: c.name,
    slug: c.slug,
    description: c.description ?? '',
    image: c.image ?? '',
    icon: c.icon ?? 'Layers',
    sortOrder: c.sortOrder ?? 0,
    productCount: countMap.get(c.slug) ?? 0,
  }));

  setCachedPublic(cacheKey, result);
  return result;
}

export async function listPublicProviders(): Promise<string[]> {
  const cacheKey = 'providers';
  const cached = getCachedPublic<string[]>(cacheKey);
  if (cached) return cached;

  const providers = await Product.distinct('providerName', {
    ...buildLivePublicProductFilter('website'),
    providerName: { $nin: [null, ''] },
  });
  const sorted = (providers.filter((p): p is string => typeof p === 'string' && p.length > 0)).sort(
    (a, b) => a.localeCompare(b),
  );
  setCachedPublic(cacheKey, sorted);
  return sorted;
}

// --- Admin Product & Category Management ------------------------------------

export interface AdminProductDTO extends PublicProductDTO {
  isActive: boolean;
  isPublished: boolean;
  websiteVisible: boolean;
  visibleOnWebsite: boolean;
  telegramVisible: boolean;
  visibleOnTelegram: boolean;
  source: ProductSource;
  supplierId: string;
  externalProductId: string;
  externalProductSlug: string;
  externalProductCode: string;
  productCode: string;
  supplierPrice: number;
  supplierCost: number;
  supplierCatalogPrice: number;
  supplierActive: boolean;
  profitMarginMinor: number;
  supplierRef: SupplierRef;
  manualStockCount: number;
  salesCount: number;
  lastSyncedAt?: Date | null;
  externalUpdatedAt?: Date | null;
  externalEmojiId: string;
  manualOverrides: {
    name: boolean;
    description: boolean;
    shortDescription: boolean;
    instructions: boolean;
    image: boolean;
    price: boolean;
    category: boolean;
  };
  bulkPricingTiers: Array<BulkPricingTier>;
}

export function toAdminProduct(p: ProductDoc): AdminProductDTO {
  const pub = toPublicProduct(p);
  const cost = p.supplierPrice || p.supplierCost || 0;
  const ov = (p.manualOverrides ?? {}) as Partial<AdminProductDTO['manualOverrides']>;
  const ref = (p.supplierRef ?? {}) as SupplierRef;
  const active = p.isActive !== false && p.isPublished !== false;
  const webVis = p.websiteVisible !== false && p.visibleOnWebsite !== false;
  const tgVis = p.telegramVisible !== false && p.visibleOnTelegram !== false;
  return {
    ...pub,
    isActive: active,
    isPublished: active,
    websiteVisible: webVis,
    visibleOnWebsite: webVis,
    telegramVisible: tgVis,
    visibleOnTelegram: tgVis,
    source: (p.source as ProductSource) ?? 'MANUAL',
    supplierId: p.supplierId || '',
    externalProductId: p.externalProductId || '',
    externalProductSlug: p.externalProductSlug || ref.productSlug || '',
    externalProductCode: p.externalProductCode || p.productCode || ref.productCode || '',
    productCode: p.productCode || p.externalProductCode || '',
    supplierPrice: cost,
    supplierCost: cost,
    supplierCatalogPrice: p.supplierCatalogPrice ?? 0,
    supplierActive: p.supplierActive !== false,
    profitMarginMinor: p.price - cost,
    supplierRef: ref,
    manualStockCount: Array.isArray(p.manualStock) ? p.manualStock.length : 0,
    salesCount: p.salesCount ?? 0,
    lastSyncedAt: p.lastSyncedAt ?? null,
    externalUpdatedAt: p.externalUpdatedAt ?? null,
    externalEmojiId: p.externalEmojiId || '',
    manualOverrides: {
      name: Boolean(ov.name),
      description: Boolean(ov.description),
      shortDescription: Boolean(ov.shortDescription),
      instructions: Boolean(ov.instructions),
      image: Boolean(ov.image),
      price: Boolean(ov.price),
      category: Boolean(ov.category),
    },
    bulkPricingTiers: (p.bulkPricingTiers ?? []).map((t) => ({
      minQuantity: Number(t.minQuantity),
      discountPercent: typeof t.discountPercent === 'number' ? t.discountPercent : undefined,
      unitPrice: Number(t.unitPrice),
      supplierUnitPrice: typeof t.supplierUnitPrice === 'number' ? t.supplierUnitPrice : undefined,
    })),
  };
}

export async function listAdminProducts(params: {
  page?: number;
  limit?: number;
  search?: string;
  category?: string;
  source?: ProductSource;
  isPublished?: boolean;
}): Promise<Paged<AdminProductDTO>> {
  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 20, 100);
  const filter: Record<string, unknown> = {};
  if (params.category) filter.categorySlug = params.category.toLowerCase();
  if (params.source) filter.source = params.source;
  if (params.isPublished !== undefined) filter.isPublished = params.isPublished;
  if (params.search?.trim()) {
    const escaped = params.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(escaped, 'i');
    filter.$or = [{ name: rx }, { slug: rx }, { providerName: rx }, { externalProductId: rx }];
  }

  const [docs, total] = await Promise.all([
    Product.find(filter).sort({ updatedAt: -1 }).skip(skip).limit(limit),
    Product.countDocuments(filter),
  ]);

  return {
    items: docs.map(toAdminProduct),
    total,
    page,
    limit,
    hasMore: skip + docs.length < total,
  };
}

export interface UpsertProductInput {
  name: string;
  slug: string;
  shortDescription?: string;
  description?: string;
  descriptionFormat?: DescriptionFormat;
  instructions?: string;
  benefits?: string[];
  features?: string[];
  image?: string;
  imageUrl?: string;
  images?: string[];
  localImage?: string;
  categoryId?: string;
  categorySlug?: string;
  providerName?: string;
  price: number;
  currency?: string;
  compareAtPrice?: number | null;
  stockCount?: number;
  stockStatus?: ProductAvailability;
  availability?: ProductAvailability;
  isAvailable?: boolean;
  durationDays?: number | null;
  warrantyEnabled?: boolean;
  warrantyDays?: number | null;
  bulkDiscountEnabled?: boolean;
  bulkPricingTiers?: BulkPricingTier[];
  deliveryType: DeliveryType;
  deliveryInstructions?: string;
  minQuantity?: number;
  maxQuantity?: number;
  isFeatured?: boolean;
  isPopular?: boolean;
  source?: ProductSource;
  supplierId?: string;
  supplierCost?: number;
  supplierPrice?: number;
  supplierRef?: SupplierRef;
  manualStockItems?: unknown[];
  isActive?: boolean;
  isPublished?: boolean;
  websiteVisible?: boolean;
  visibleOnWebsite?: boolean;
  telegramVisible?: boolean;
  visibleOnTelegram?: boolean;
  resetManualOverrides?: Array<
    'name' | 'description' | 'shortDescription' | 'instructions' | 'image' | 'price' | 'category'
  >;
}

export async function createProductByAdmin(
  actorClerkId: string,
  input: UpsertProductInput,
): Promise<AdminProductDTO> {
  const normalizedSlug = input.slug.toLowerCase().trim();
  const exists = await Product.findOne({ slug: normalizedSlug });
  if (exists) {
    throw AppError.conflict(`A product with slug "${normalizedSlug}" already exists`, 'SLUG_CONFLICT');
  }

  const encryptedStock = (input.manualStockItems ?? []).map((item) =>
    encryptSensitivePayload(item),
  );
  const descFormat: DescriptionFormat = input.descriptionFormat ?? 'TEXT';
  const cleanDescription =
    descFormat === 'HTML'
      ? sanitizeProductHtml(input.description ?? '')
      : (input.description ?? '');
  const imgUrl = input.imageUrl ?? (input.localImage ? '' : input.image ?? '');
  const locImg = input.localImage ?? '';
  const effectiveImage = resolveEffectiveProductImage({
    localImage: locImg,
    imageUrl: imgUrl,
    image: input.image,
  });
  const mergedImages = Array.from(
    new Set(
      [effectiveImage, ...(input.images ?? []), imgUrl]
        .map((v) => v?.trim() ?? '')
        .filter(Boolean),
    ),
  );
  const createdImageSource = locImg.trim()
    ? 'MANUAL'
    : effectiveImage
      ? input.source === 'SUPPLIER'
        ? 'SUPPLIER'
        : 'MANUAL'
      : 'NONE';
  const cost = input.supplierCost ?? input.supplierPrice ?? 0;
  const resolvedAvail = input.stockStatus ?? input.availability ?? 'IN_STOCK';
  const resolvedActive = input.isActive ?? input.isPublished ?? true;
  const resolvedWebVis = input.websiteVisible ?? input.visibleOnWebsite ?? true;
  const resolvedTgVis = input.telegramVisible ?? input.visibleOnTelegram ?? true;
  const resolvedAvailable = input.isAvailable ?? resolvedAvail !== 'OUT_OF_STOCK';

  const rawSupplierProdId = input.supplierRef?.productId?.trim() ?? '';
  let normalizedSupplierProdId = rawSupplierProdId;
  if (input.source === 'SUPPLIER' && rawSupplierProdId) {
    const parsed = parsePositiveIntegerSupplierId(rawSupplierProdId);
    if (parsed === null) {
      throw AppError.badRequest(
        'Supplier productId must be a valid positive integer.',
        'INVALID_SUPPLIER_PRODUCT_ID',
      );
    }
    normalizedSupplierProdId = String(parsed);
  }
  const normalizedSupplierRef = input.supplierRef
    ? {
        ...input.supplierRef,
        ...(normalizedSupplierProdId ? { productId: normalizedSupplierProdId } : {}),
      }
    : {};

  const created = await Product.create({
    name: input.name.trim(),
    slug: normalizedSlug,
    shortDescription: input.shortDescription ?? '',
    description: cleanDescription,
    descriptionFormat: descFormat,
    instructions: input.instructions ?? input.deliveryInstructions ?? '',
    benefits: input.benefits ?? [],
    features: input.features ?? [],
    image: effectiveImage,
    imageUrl: imgUrl,
    images: mergedImages,
    localImage: locImg,
    imageSource: createdImageSource,
    categoryId: input.categoryId,
    categorySlug: input.categorySlug?.toLowerCase().trim(),
    providerName: input.providerName?.trim(),
    price: input.price,
    currency: input.currency ?? 'USD',
    compareAtPrice: input.compareAtPrice ?? undefined,
    stockCount:
      input.stockCount ?? (input.source !== 'SUPPLIER' ? encryptedStock.length : 0),
    stockStatus: resolvedAvail,
    availability: resolvedAvail,
    isAvailable: resolvedAvailable,
    durationDays: input.durationDays ?? null,
    warrantyEnabled: Boolean(input.warrantyEnabled),
    warrantyDays: input.warrantyDays ?? null,
    bulkDiscountEnabled: Boolean(
      input.bulkDiscountEnabled && (input.bulkPricingTiers?.length ?? 0) > 0,
    ),
    bulkPricingTiers: input.bulkPricingTiers ?? [],
    deliveryType: input.deliveryType,
    deliveryInstructions: input.deliveryInstructions ?? input.instructions ?? '',
    minQuantity: input.minQuantity ?? 1,
    maxQuantity: input.maxQuantity ?? 5,
    isFeatured: input.isFeatured ?? false,
    isPopular: input.isPopular ?? false,
    source: input.source ?? 'MANUAL',
    supplierId: input.supplierId ?? '',
    externalProductId: normalizedSupplierProdId,
    externalProductSlug: input.supplierRef?.productSlug?.toLowerCase().trim() ?? '',
    externalProductCode: input.supplierRef?.productCode ?? '',
    productCode: input.supplierRef?.productCode ?? '',
    supplierPrice: cost,
    supplierCost: cost,
    supplierRef: normalizedSupplierRef,
    manualStock: encryptedStock,
    isActive: resolvedActive,
    isPublished: resolvedActive,
    websiteVisible: resolvedWebVis,
    visibleOnWebsite: resolvedWebVis,
    telegramVisible: resolvedTgVis,
    visibleOnTelegram: resolvedTgVis,
  });

  invalidatePublicCatalogCache();

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    action: 'product.create',
    entityType: 'Product',
    entityId: String(created._id),
    meta: { slug: created.slug, price: created.price, source: created.source },
  });

  return toAdminProduct(created);
}

export async function updateProductByAdmin(
  actorClerkId: string,
  productId: string,
  input: Partial<UpsertProductInput>,
): Promise<AdminProductDTO> {
  if (!Types.ObjectId.isValid(productId)) {
    throw AppError.badRequest('Invalid product ID');
  }
  const product = await Product.findById(productId);
  if (!product) {
    throw AppError.notFound('Product not found');
  }

  const overrides = {
    name: Boolean(product.manualOverrides?.name),
    description: Boolean(product.manualOverrides?.description),
    shortDescription: Boolean(product.manualOverrides?.shortDescription),
    instructions: Boolean(product.manualOverrides?.instructions),
    image: Boolean(product.manualOverrides?.image),
    price: Boolean(product.manualOverrides?.price),
    category: Boolean(product.manualOverrides?.category),
  };

  if (input.slug && input.slug.toLowerCase().trim() !== product.slug) {
    const conflict = await Product.findOne({ slug: input.slug.toLowerCase().trim() });
    if (conflict) {
      throw AppError.conflict(`Slug "${input.slug}" is already in use`, 'SLUG_CONFLICT');
    }
    product.slug = input.slug.toLowerCase().trim();
  }

  if (input.name !== undefined && input.name.trim() !== product.name) {
    product.name = input.name.trim();
    if (product.source === 'SUPPLIER') overrides.name = true;
  }
  if (input.shortDescription !== undefined && input.shortDescription !== product.shortDescription) {
    product.shortDescription = input.shortDescription;
    if (product.source === 'SUPPLIER') overrides.shortDescription = true;
  }
  if (input.descriptionFormat !== undefined) {
    product.descriptionFormat = input.descriptionFormat;
  }
  if (input.description !== undefined) {
    const fmt = (input.descriptionFormat ?? product.descriptionFormat ?? 'TEXT') as DescriptionFormat;
    const cleanDesc = fmt === 'HTML' ? sanitizeProductHtml(input.description) : input.description;
    if (cleanDesc !== product.description) {
      product.description = cleanDesc;
      if (product.source === 'SUPPLIER') overrides.description = true;
    }
  }
  if (input.instructions !== undefined && input.instructions !== product.instructions) {
    product.instructions = input.instructions;
    if (product.source === 'SUPPLIER') overrides.instructions = true;
  }
  if (input.benefits !== undefined) product.benefits = input.benefits;
  if (input.features !== undefined) product.features = input.features;

  if (
    input.localImage !== undefined ||
    input.imageUrl !== undefined ||
    input.image !== undefined ||
    input.images !== undefined
  ) {
    if (input.localImage !== undefined) product.localImage = input.localImage.trim();
    if (input.imageUrl !== undefined) product.imageUrl = input.imageUrl.trim();
    if (input.images !== undefined) {
      product.images = Array.from(
        new Set(input.images.map((s) => s.trim()).filter(Boolean)),
      );
    }
    if (
      input.image !== undefined &&
      input.imageUrl === undefined &&
      input.localImage === undefined
    ) {
      const trimmed = input.image.trim();
      if (trimmed.startsWith('/uploads/') && !trimmed.startsWith('/uploads/products/ggsoma-')) {
        product.localImage = trimmed;
      } else {
        product.imageUrl = trimmed;
        if (!trimmed) product.localImage = '';
      }
    }
    const nextEff = resolveEffectiveProductImage(product);
    if (nextEff !== product.image || input.localImage === '') {
      product.image = nextEff;
      if (product.source === 'SUPPLIER') {
        const isSupAsset = !product.localImage?.trim() && nextEff.startsWith('/uploads/products/ggsoma-');
        overrides.image = Boolean(nextEff) && !isSupAsset;
      }
    }
    if (product.localImage?.trim()) {
      product.imageSource = 'MANUAL';
    } else if (!nextEff) {
      product.imageSource = 'NONE';
    } else if (product.source === 'SUPPLIER' && !overrides.image) {
      product.imageSource = 'SUPPLIER';
    } else {
      product.imageSource = 'MANUAL';
    }
  }

  if (input.categoryId !== undefined && input.categoryId !== product.categoryId) {
    product.categoryId = input.categoryId;
    if (product.source === 'SUPPLIER') overrides.category = true;
  }
  if (input.categorySlug !== undefined && input.categorySlug.toLowerCase().trim() !== product.categorySlug) {
    product.categorySlug = input.categorySlug.toLowerCase().trim();
    if (product.source === 'SUPPLIER') overrides.category = true;
  }
  if (input.providerName !== undefined) product.providerName = input.providerName.trim();
  if (input.price !== undefined && input.price !== product.price) {
    product.price = input.price;
    if (product.source === 'SUPPLIER') overrides.price = true;
  }
  if (input.compareAtPrice !== undefined) {
    product.compareAtPrice = input.compareAtPrice ?? undefined;
  }
  if (input.stockCount !== undefined) product.stockCount = Math.max(0, input.stockCount);
  const nextAvail = input.stockStatus ?? input.availability;
  if (nextAvail !== undefined) {
    product.availability = nextAvail;
    product.stockStatus = nextAvail;
    product.isAvailable = nextAvail !== 'OUT_OF_STOCK';
  }
  if (input.isAvailable !== undefined) {
    product.isAvailable = input.isAvailable;
    if (!input.isAvailable) {
      product.stockStatus = 'OUT_OF_STOCK';
      product.availability = 'OUT_OF_STOCK';
    }
  }
  if (input.durationDays !== undefined) product.durationDays = input.durationDays;
  if (input.warrantyEnabled !== undefined) product.warrantyEnabled = input.warrantyEnabled;
  if (input.warrantyDays !== undefined) product.warrantyDays = input.warrantyDays;
  if (input.bulkDiscountEnabled !== undefined) product.bulkDiscountEnabled = input.bulkDiscountEnabled;
  if (input.bulkPricingTiers !== undefined) {
    product.bulkPricingTiers = input.bulkPricingTiers as typeof product.bulkPricingTiers;
    if (input.bulkDiscountEnabled === undefined) {
      product.bulkDiscountEnabled = input.bulkPricingTiers.length > 0;
    }
  }
  if (input.deliveryType !== undefined) product.deliveryType = input.deliveryType;
  if (
    input.deliveryInstructions !== undefined &&
    input.deliveryInstructions !== product.deliveryInstructions
  ) {
    product.deliveryInstructions = input.deliveryInstructions;
    if (product.source === 'SUPPLIER') overrides.instructions = true;
  }
  if (input.minQuantity !== undefined) product.minQuantity = input.minQuantity;
  if (input.maxQuantity !== undefined) product.maxQuantity = input.maxQuantity;
  if (input.isFeatured !== undefined) product.isFeatured = input.isFeatured;
  if (input.isPopular !== undefined) product.isPopular = input.isPopular;
  if (input.source !== undefined) product.source = input.source;
  if (input.supplierCost !== undefined || input.supplierPrice !== undefined) {
    const cost = input.supplierCost ?? input.supplierPrice ?? 0;
    product.supplierCost = cost;
    product.supplierPrice = cost;
  }
  if (input.supplierId !== undefined) product.supplierId = input.supplierId.trim();
  if (input.supplierRef !== undefined) {
    const existingRef = (product.supplierRef ?? {}) as SupplierRef;
    const mergedRef: SupplierRef = {
      ...existingRef,
      ...input.supplierRef,
    };
    const nextRawProdId = input.supplierRef.productId?.trim();
    if (nextRawProdId !== undefined && nextRawProdId !== '') {
      if (product.source === 'SUPPLIER') {
        const parsed = parsePositiveIntegerSupplierId(nextRawProdId);
        if (parsed === null) {
          throw AppError.badRequest(
            'Supplier productId must be a valid positive integer.',
            'INVALID_SUPPLIER_PRODUCT_ID',
          );
        }
        mergedRef.productId = String(parsed);
        product.externalProductId = String(parsed);
      } else {
        mergedRef.productId = nextRawProdId;
        product.externalProductId = nextRawProdId;
      }
    } else if (input.supplierRef.productId === undefined && existingRef.productId) {
      mergedRef.productId = existingRef.productId;
    }
    product.supplierRef = mergedRef;
    if (mergedRef.productSlug) {
      product.externalProductSlug = mergedRef.productSlug.toLowerCase().trim();
    }
    if (mergedRef.productCode) {
      product.productCode = mergedRef.productCode;
      product.externalProductCode = mergedRef.productCode;
    }
  }
  const nextPublished = input.isActive ?? input.isPublished;
  if (nextPublished !== undefined) {
    product.isPublished = nextPublished;
    product.isActive = nextPublished;
  }
  const nextWebVis = input.websiteVisible ?? input.visibleOnWebsite;
  if (nextWebVis !== undefined) {
    product.visibleOnWebsite = nextWebVis;
    product.websiteVisible = nextWebVis;
  }
  const nextTgVis = input.telegramVisible ?? input.visibleOnTelegram;
  if (nextTgVis !== undefined) {
    product.visibleOnTelegram = nextTgVis;
    product.telegramVisible = nextTgVis;
  }

  if (input.resetManualOverrides && input.resetManualOverrides.length > 0) {
    for (const key of input.resetManualOverrides) {
      overrides[key] = false;
    }
  }
  product.manualOverrides = overrides;

  if (input.manualStockItems && input.manualStockItems.length > 0) {
    const newEncrypted = input.manualStockItems.map((item) => encryptSensitivePayload(item));
    product.manualStock = [...(product.manualStock ?? []), ...newEncrypted];
    product.stockCount = product.manualStock.length;
    if (product.availability === 'OUT_OF_STOCK' || product.isAvailable === false) {
      product.availability = 'IN_STOCK';
      product.stockStatus = 'IN_STOCK';
      product.isAvailable = true;
    }
  }

  await product.save();
  invalidatePublicCatalogCache();

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    action: 'product.update',
    entityType: 'Product',
    entityId: String(product._id),
    meta: {
      slug: product.slug,
      price: product.price,
      isPublished: product.isPublished,
      visibleOnWebsite: product.visibleOnWebsite,
      visibleOnTelegram: product.visibleOnTelegram,
    },
  });

  return toAdminProduct(product);
}

export async function deleteProductByAdmin(
  actorClerkId: string,
  productId: string,
): Promise<void> {
  if (!Types.ObjectId.isValid(productId)) {
    throw AppError.badRequest('Invalid product ID');
  }
  const deleted = await Product.findByIdAndDelete(productId);
  if (!deleted) {
    throw AppError.notFound('Product not found');
  }
  invalidatePublicCatalogCache();
  await recordAudit({
    actor: `admin:${actorClerkId}`,
    action: 'product.delete',
    entityType: 'Product',
    entityId: productId,
    meta: { slug: deleted.slug, name: deleted.name },
  });
}

// --- Categories Admin -------------------------------------------------------

export interface AdminCategoryDTO {
  _id: string;
  id: string;
  name: string;
  slug: string;
  description: string;
  image: string;
  icon: string;
  sortOrder: number;
  isActive: boolean;
  isPublished: boolean;
  websiteVisible: boolean;
  telegramVisible: boolean;
  isProviderCategory: boolean;
  productCount: number;
  availableProductCount: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export async function listAdminCategories(): Promise<AdminCategoryDTO[]> {
  const [cats, prodAgg] = await Promise.all([
    Category.find().sort({ sortOrder: 1, name: 1 }),
    Product.aggregate<{ _id: string; total: number; available: number }>([
      {
        $group: {
          _id: '$categorySlug',
          total: { $sum: 1 },
          available: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ['$isAvailable', false] },
                    { $ne: ['$availability', 'OUT_OF_STOCK'] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
  ]);

  const counts = new Map(prodAgg.map((r) => [r._id, { total: r.total, available: r.available }]));
  return cats.map((c) => {
    const stat = counts.get(c.slug) ?? { total: 0, available: 0 };
    const active = c.isActive !== false && c.isPublished !== false;
    return {
      _id: String(c._id),
      id: String(c._id),
      name: c.name,
      slug: c.slug,
      description: c.description ?? '',
      image: c.image ?? '',
      icon: c.icon ?? 'Layers',
      sortOrder: c.sortOrder ?? 0,
      isActive: active,
      isPublished: active,
      websiteVisible: c.websiteVisible !== false,
      telegramVisible: c.telegramVisible !== false,
      isProviderCategory: Boolean(c.isProviderCategory),
      productCount: stat.total,
      availableProductCount: stat.available,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    };
  });
}

export async function createCategoryByAdmin(
  actorClerkId: string,
  input: {
    name: string;
    slug: string;
    description?: string;
    image?: string;
    icon?: string;
    sortOrder?: number;
    isActive?: boolean;
    isPublished?: boolean;
    websiteVisible?: boolean;
    telegramVisible?: boolean;
  },
): Promise<CategoryDoc> {
  const slug = input.slug.toLowerCase().trim();
  const exists = await Category.findOne({ slug });
  if (exists) throw AppError.conflict(`Category slug "${slug}" already exists`);

  const active = input.isActive ?? input.isPublished ?? true;
  const cat = await Category.create({
    name: input.name.trim(),
    slug,
    description: input.description ?? '',
    image: input.image?.trim() ?? '',
    icon: input.icon ?? 'Layers',
    sortOrder: input.sortOrder ?? 0,
    isActive: active,
    isPublished: active,
    websiteVisible: input.websiteVisible ?? true,
    telegramVisible: input.telegramVisible ?? true,
    isProviderCategory: false,
  });
  invalidatePublicCatalogCache();
  await recordAudit({
    actor: `admin:${actorClerkId}`,
    action: 'category.create',
    entityType: 'Category',
    entityId: String(cat._id),
    meta: { slug: cat.slug, websiteVisible: cat.websiteVisible, telegramVisible: cat.telegramVisible },
  });
  return cat;
}

export async function updateCategoryByAdmin(
  actorClerkId: string,
  categoryId: string,
  input: Partial<{
    name: string;
    slug: string;
    description: string;
    image: string;
    icon: string;
    sortOrder: number;
    isActive: boolean;
    isPublished: boolean;
    websiteVisible: boolean;
    telegramVisible: boolean;
  }>,
): Promise<CategoryDoc> {
  if (!Types.ObjectId.isValid(categoryId)) throw AppError.badRequest('Invalid category ID');
  const cat = await Category.findById(categoryId);
  if (!cat) throw AppError.notFound('Category not found');

  const oldSlug = cat.slug;
  if (input.slug && input.slug.toLowerCase().trim() !== cat.slug) {
    const nextSlug = input.slug.toLowerCase().trim();
    const conflict = await Category.findOne({ slug: nextSlug });
    if (conflict) throw AppError.conflict(`Category slug "${input.slug}" already exists`);
    cat.slug = nextSlug;
  }
  if (input.name !== undefined) cat.name = input.name.trim();
  if (input.description !== undefined) cat.description = input.description;
  if (input.image !== undefined) cat.image = input.image.trim();
  if (input.icon !== undefined) cat.icon = input.icon;
  if (input.sortOrder !== undefined) cat.sortOrder = input.sortOrder;
  const active = input.isActive ?? input.isPublished;
  if (active !== undefined) {
    cat.isActive = active;
    cat.isPublished = active;
  }
  if (input.websiteVisible !== undefined) cat.websiteVisible = input.websiteVisible;
  if (input.telegramVisible !== undefined) cat.telegramVisible = input.telegramVisible;

  await cat.save();

  if (oldSlug !== cat.slug) {
    await Product.updateMany(
      { $or: [{ categoryId: String(cat._id) }, { categorySlug: oldSlug }] },
      { $set: { categoryId: String(cat._id), categorySlug: cat.slug } },
    );
  }

  invalidatePublicCatalogCache();
  await recordAudit({
    actor: `admin:${actorClerkId}`,
    action: 'category.update',
    entityType: 'Category',
    entityId: categoryId,
    meta: {
      slug: cat.slug,
      isActive: cat.isActive,
      websiteVisible: cat.websiteVisible,
      telegramVisible: cat.telegramVisible,
    },
  });
  return cat;
}

/** Assigns multiple products to a category in one atomic admin operation and locks `manualOverrides.category`. */
export async function assignProductsToCategoryByAdmin(
  actorClerkId: string,
  categoryId: string,
  productIds: string[],
  mode: 'ADD' | 'SET' = 'ADD',
): Promise<{ categoryId: string; categorySlug: string; assignedCount: number; clearedCount: number }> {
  if (!Types.ObjectId.isValid(categoryId)) throw AppError.badRequest('Invalid category ID');
  const cat = await Category.findById(categoryId);
  if (!cat) throw AppError.notFound('Category not found');

  const validIds = productIds.filter((id) => Types.ObjectId.isValid(id));
  let clearedCount = 0;

  if (mode === 'SET') {
    const clearRes = await Product.updateMany(
      {
        $or: [{ categoryId: String(cat._id) }, { categorySlug: cat.slug }],
        _id: { $nin: validIds },
      },
      { $set: { categoryId: '', categorySlug: '' } },
    );
    clearedCount = clearRes.modifiedCount ?? 0;
  }

  let assignedCount = 0;
  if (validIds.length > 0) {
    const updateRes = await Product.updateMany(
      { _id: { $in: validIds } },
      {
        $set: {
          categoryId: String(cat._id),
          categorySlug: cat.slug,
          'manualOverrides.category': true,
        },
      },
    );
    assignedCount = updateRes.modifiedCount ?? validIds.length;
  }

  invalidatePublicCatalogCache();
  await recordAudit({
    actor: `admin:${actorClerkId}`,
    action: 'category.assign_products',
    entityType: 'Category',
    entityId: String(cat._id),
    meta: { slug: cat.slug, mode, selectedCount: validIds.length, assignedCount, clearedCount },
  });

  return {
    categoryId: String(cat._id),
    categorySlug: cat.slug,
    assignedCount: validIds.length,
    clearedCount,
  };
}

export async function deleteCategoryByAdmin(
  actorClerkId: string,
  categoryId: string,
): Promise<void> {
  if (!Types.ObjectId.isValid(categoryId)) throw AppError.badRequest('Invalid category ID');
  const deleted = await Category.findByIdAndDelete(categoryId);
  if (!deleted) throw AppError.notFound('Category not found');
  invalidatePublicCatalogCache();
  await recordAudit({
    actor: `admin:${actorClerkId}`,
    action: 'category.delete',
    entityType: 'Category',
    entityId: categoryId,
    meta: { slug: deleted.slug },
  });
}

export interface BotCatalogSnapshot {
  unchanged: boolean;
  version: string;
  syncedAt: string;
  products: PublicProductDTO[];
  categories: Array<{
    id: string;
    name: string;
    slug: string;
    description: string;
    icon: string;
    productCount: number;
  }>;
  providers: Array<{
    name: string;
    key: string;
    productCount: number;
    inStockCount: number;
  }>;
  support: {
    supportEmail: string;
    supportTelegram: string;
    enabledPaymentMethods: string[];
  };
}

/**
 * Returns live synchronized storefront catalog data for the Customer Telegram Bot.
 * Respects `visibleOnTelegram` and computes a deterministic fingerprint across all
 * published products (price, stock, duration, warranty, image, visibility, updatedAt)
 * and categories so changes reflect immediately on both Website & Bot.
 */
export async function getBotCatalogSnapshot(knownVersion?: string): Promise<BotCatalogSnapshot> {
  const botProductFilter = buildLivePublicProductFilter('telegram');
  const botCategoryFilter = {
    isPublished: true,
    isActive: { $ne: false },
    telegramVisible: { $ne: false },
  };

  const [prodStamps, catStamps] = await Promise.all([
    Product.find(botProductFilter)
      .sort({ _id: 1 })
      .select(
        '_id name price compareAtPrice availability stockStatus isAvailable stockCount durationDays warrantyEnabled warrantyDays deliveryType image imageUrl localImage instructions descriptionFormat visibleOnTelegram telegramVisible lastSyncedAt updatedAt',
      )
      .lean(),
    Category.find(botCategoryFilter)
      .sort({ _id: 1 })
      .select('_id name slug image icon sortOrder telegramVisible updatedAt')
      .lean(),
  ]);

  const digest = createHash('sha256');
  for (const p of prodStamps) {
    const ts = p.updatedAt ? new Date(p.updatedAt).getTime() : 0;
    const syncTs = p.lastSyncedAt ? new Date(p.lastSyncedAt).getTime() : 0;
    digest.update(
      `p:${String(p._id)}:${p.name}:${p.price}:${p.compareAtPrice ?? ''}:${p.stockStatus ?? p.availability}:${p.isAvailable !== false}:${p.stockCount ?? 0}:${p.durationDays ?? ''}:${Boolean(p.warrantyEnabled)}:${p.warrantyDays ?? ''}:${p.deliveryType}:${p.imageUrl ?? ''}:${p.localImage ?? ''}:${p.image ?? ''}:${p.telegramVisible !== false}:${syncTs}:${ts};`,
    );
  }
  for (const c of catStamps) {
    const ts = c.updatedAt ? new Date(c.updatedAt).getTime() : 0;
    digest.update(`c:${String(c._id)}:${c.name}:${c.slug}:${c.sortOrder ?? 0}:${c.telegramVisible !== false}:${ts};`);
  }
  const version = digest.digest('hex').slice(0, 24);
  const syncedAt = new Date().toISOString();

  if (knownVersion && knownVersion.trim() === version) {
    return {
      unchanged: true,
      version,
      syncedAt,
      products: [],
      categories: [],
      providers: [],
      support: {
        supportEmail: '',
        supportTelegram: '',
        enabledPaymentMethods: [],
      },
    };
  }

  const [productDocs, categoryDocs, settings] = await Promise.all([
    Product.find(botProductFilter).sort({
      isFeatured: -1,
      isPopular: -1,
      salesCount: -1,
      createdAt: -1,
    }),
    Category.find(botCategoryFilter).sort({ sortOrder: 1, name: 1 }),
    getSettings(),
  ]);

  const publicProducts = productDocs.map(toPublicProduct);

  // Build live category counts scoped strictly to Telegram-visible products
  const catCountMap = new Map<string, number>();
  const provMap = new Map<string, { name: string; key: string; productCount: number; inStockCount: number }>();

  for (const prod of publicProducts) {
    if (prod.categorySlug) {
      catCountMap.set(prod.categorySlug, (catCountMap.get(prod.categorySlug) ?? 0) + 1);
    }
    const provName = prod.providerName?.trim();
    if (provName) {
      const provKey = prod.providerKey || provName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const existing = provMap.get(provKey) ?? {
        name: provName,
        key: provKey,
        productCount: 0,
        inStockCount: 0,
      };
      existing.productCount += 1;
      if (prod.availability !== 'OUT_OF_STOCK') existing.inStockCount += 1;
      provMap.set(provKey, existing);
    }
  }

  const categories = categoryDocs
    .map((c) => ({
      id: String(c._id),
      name: c.name,
      slug: c.slug,
      description: c.description ?? '',
      icon: c.icon ?? 'Layers',
      productCount: catCountMap.get(c.slug) ?? 0,
    }))
    .filter((c) => c.productCount > 0);

  const providers = Array.from(provMap.values()).sort((a, b) => a.name.localeCompare(b.name));

  return {
    unchanged: false,
    version,
    syncedAt,
    products: publicProducts,
    categories,
    providers,
    support: {
      supportEmail: settings.supportEmail ?? 'support@ssoma.store',
      supportTelegram: settings.supportTelegram ?? '@SSomaSupport',
      enabledPaymentMethods: settings.enabledPaymentMethods ?? ['EVC_PLUS', 'BINANCE'],
    },
  };
}
