import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import {
  DELIVERY_TYPES,
  type DeliveryType,
  type ProductAvailability,
  type ProductSource,
} from '../utils/domain.js';

/**
 * A digital product or service sold by SSoma.
 * Single source of truth shared across Website and Customer Telegram Bot.
 *
 * Visibility & Automatic Stock Separation:
 * - `isActive` (mirrored with `isPublished`): admin master publication switch.
 * - `isAvailable`: automatically managed by stock synchronization (`stock.inStock && stock.count > 0`).
 *   Out-of-stock items are NEVER deleted; setting `isAvailable = false` hides them on both Website
 *   and Telegram Bot and automatically restores visibility when stock returns.
 * - `websiteVisible` (mirrored with `visibleOnWebsite`): admin storefront channel switch.
 * - `telegramVisible` (mirrored with `visibleOnTelegram`): admin Telegram bot channel switch.
 * - `stockStatus` (mirrored with `availability`): `'IN_STOCK' | 'LIMITED' | 'OUT_OF_STOCK'`.
 *
 * SECURITY BOUNDARY:
 * - `supplierId`, `externalProductId`, `externalProductSlug`, `externalProductCode`, `productCode`,
 *   `supplierRef`, `supplierCost`, `supplierPrice`, `supplierCatalogPrice`, `source`, `manualStock`,
 *   `manualOverrides`, and `metadata` are STRICTLY INTERNAL and stripped by `toPublicProduct()`.
 */
export interface SupplierRef {
  provider?: string;
  providerId?: string;
  providerKey?: string;
  productId?: string;
  productSlug?: string;
  productCode?: string;
}

export interface BulkPricingTier {
  minQuantity: number;
  discountPercent?: number;
  unitPrice: number;
  supplierUnitPrice?: number;
}

export type DescriptionFormat = 'HTML' | 'TEXT' | 'MARKDOWN';
export type ProductImageSource = 'SUPPLIER' | 'MANUAL' | 'NONE';

const bulkPricingTierSchema = new Schema(
  {
    minQuantity: { type: Number, required: true, min: 2 },
    discountPercent: { type: Number, min: 0, max: 100 },
    /** Customer unit price in integer minor USD cents. */
    unitPrice: { type: Number, required: true, min: 0 },
    /** Internal supplier unit price at tier in minor USD cents. */
    supplierUnitPrice: { type: Number, min: 0, default: 0 },
  },
  { _id: false },
);

const productSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, index: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    shortDescription: { type: String, trim: true, default: '' },
    description: { type: String, trim: true, default: '' },
    descriptionFormat: {
      type: String,
      enum: ['HTML', 'TEXT', 'MARKDOWN'],
      default: 'TEXT',
    },
    /** Activation / usage instructions retrieved from supplier or curated by admin. */
    instructions: { type: String, trim: true, default: '' },
    benefits: [{ type: String }],
    features: [{ type: String }],

    /** Primary resolved image shown publicly (`localImage || imageUrl || image`). */
    image: { type: String, trim: true, default: '' },
    /** External API or supplier-synced image URL (or cached local `/uploads/products/ggsoma-...` mirror). */
    imageUrl: { type: String, trim: true, default: '' },
    /** Ordered gallery of product images imported from supplier or curated by admin. */
    images: { type: [String], default: [] },
    /** Admin-uploaded local image path (`/uploads/products/prod-...`). */
    localImage: { type: String, trim: true, default: '' },
    /** Origin of the active primary product image (`SUPPLIER`, `MANUAL`, or `NONE`). */
    imageSource: { type: String, enum: ['SUPPLIER', 'MANUAL', 'NONE'], default: 'NONE' },
    /** Last seen external supplier Telegram custom emoji ID for change detection during sync. */
    externalEmojiId: { type: String, trim: true, default: '' },

    categoryId: { type: String, index: true },
    categorySlug: { type: String, lowercase: true, trim: true, index: true },

    /** Public brand/provider label & key. */
    providerName: { type: String, trim: true, index: true },
    providerKey: { type: String, lowercase: true, trim: true, index: true, default: '' },
    providerId: { type: String, trim: true, default: '' },

    /** Customer selling price in integer minor units (USD cents). */
    price: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'USD' },
    compareAtPrice: { type: Number, min: 0 },

    stockCount: { type: Number, min: 0, default: 0 },
    stockStatus: {
      type: String,
      enum: ['IN_STOCK', 'LIMITED', 'OUT_OF_STOCK'],
      default: 'IN_STOCK',
      index: true,
    },
    availability: {
      type: String,
      enum: ['IN_STOCK', 'LIMITED', 'OUT_OF_STOCK'],
      default: 'IN_STOCK',
      index: true,
    },
    durationDays: { type: Number, min: 0, default: null },
    warrantyEnabled: { type: Boolean, default: false },
    warrantyDays: { type: Number, min: 0, default: null },

    bulkDiscountEnabled: { type: Boolean, default: false },
    bulkPricingTiers: { type: [bulkPricingTierSchema], default: [] },

    deliveryType: { type: String, enum: DELIVERY_TYPES, required: true },
    deliveryInstructions: { type: String, trim: true, default: '' },

    minQuantity: { type: Number, default: 1, min: 1 },
    maxQuantity: { type: Number, default: 5, min: 1 },

    isFeatured: { type: Boolean, default: false, index: true },
    isPopular: { type: Boolean, default: false, index: true },
    salesCount: { type: Number, default: 0, min: 0 },

    /** Publication, automatic stock availability, and independent channel visibility toggles. */
    isActive: { type: Boolean, default: true, index: true },
    isPublished: { type: Boolean, default: true, index: true },
    isAvailable: { type: Boolean, default: true, index: true },
    websiteVisible: { type: Boolean, default: true, index: true },
    visibleOnWebsite: { type: Boolean, default: true, index: true },
    telegramVisible: { type: Boolean, default: true, index: true },
    visibleOnTelegram: { type: Boolean, default: true, index: true },

    // --- INTERNAL SUPPLIER & INVENTORY FIELDS (NEVER EXPOSED TO CUSTOMERS) ---
    source: { type: String, enum: ['SUPPLIER', 'MANUAL'], default: 'MANUAL', index: true },
    supplierId: { type: String, trim: true, index: true, default: '' },
    externalProductId: { type: String, trim: true, index: true, default: '' },
    externalProductSlug: { type: String, trim: true, lowercase: true, index: true, default: '' },
    externalProductCode: { type: String, trim: true, default: '' },
    productCode: { type: String, trim: true, default: '' },
    supplierRef: { type: Schema.Types.Mixed, default: {} },
    /** Supplier wholesale cost (`yourPrice`) in minor USD cents. Mirrored with `supplierCost`. */
    supplierPrice: { type: Number, min: 0, default: 0 },
    supplierCost: { type: Number, min: 0, default: 0 },
    supplierCatalogPrice: { type: Number, min: 0, default: 0 },
    supplierActive: { type: Boolean, default: true, index: true },
    lastSyncedAt: { type: Date, index: true },
    externalUpdatedAt: { type: Date },

    /** Manual-override locks prevent scheduled/manual syncs from overwriting admin edits. */
    manualOverrides: {
      name: { type: Boolean, default: false },
      description: { type: Boolean, default: false },
      shortDescription: { type: Boolean, default: false },
      instructions: { type: Boolean, default: false },
      image: { type: Boolean, default: false },
      price: { type: Boolean, default: false },
      category: { type: Boolean, default: false },
    },

    /** Encrypted digital stock items for MANUAL fulfillment products. */
    manualStock: [{ type: Schema.Types.Mixed }],
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true },
);

productSchema.index({ isPublished: 1, isActive: 1, isAvailable: 1, websiteVisible: 1, categorySlug: 1, price: 1 });
productSchema.index({
  isPublished: 1,
  isActive: 1,
  isAvailable: 1,
  stockStatus: 1,
  availability: 1,
  visibleOnWebsite: 1,
  websiteVisible: 1,
  isFeatured: -1,
  createdAt: -1,
});
productSchema.index({ isPublished: 1, isActive: 1, isAvailable: 1, telegramVisible: 1, providerName: 1 });
productSchema.index({ isPublished: 1, isFeatured: -1, isPopular: -1 });
productSchema.index({ source: 1, supplierId: 1, externalProductId: 1 });

export type ProductDoc = HydratedDocument<InferSchemaType<typeof productSchema>>;

export function asSupplierRef(p: Pick<ProductDoc, 'supplierRef'>): SupplierRef {
  return (p.supplierRef ?? {}) as SupplierRef;
}

export function resolveEffectiveProductImage(p: {
  localImage?: string | null;
  imageUrl?: string | null;
  image?: string | null;
}): string {
  const local = p.localImage?.trim() ?? '';
  if (local) return local;
  const remote = p.imageUrl?.trim() ?? '';
  if (remote) return remote;
  return p.image?.trim() ?? '';
}

export function resolveEffectiveProductImages(p: {
  localImage?: string | null;
  imageUrl?: string | null;
  image?: string | null;
  images?: Array<string | null | undefined> | null;
}): string[] {
  const out: string[] = [];
  const push = (val?: string | null) => {
    const clean = val?.trim() ?? '';
    if (clean && !out.includes(clean)) out.push(clean);
  };
  const primary = resolveEffectiveProductImage(p);
  push(primary);
  if (Array.isArray(p.images)) {
    for (const img of p.images) push(img);
  }
  push(p.imageUrl);
  return out;
}

export function resolveProductImageSource(p: {
  localImage?: string | null;
  imageUrl?: string | null;
  image?: string | null;
  imageSource?: string | null;
  source?: string | null;
}): ProductImageSource {
  if (p.localImage?.trim()) return 'MANUAL';
  const effective = resolveEffectiveProductImage(p);
  if (!effective) return 'NONE';
  if (p.imageSource === 'MANUAL') return 'MANUAL';
  if (p.imageSource === 'SUPPLIER') return 'SUPPLIER';
  return p.source === 'SUPPLIER' ? 'SUPPLIER' : 'MANUAL';
}

export interface PublicBulkTierDTO {
  minQuantity: number;
  discountPercent?: number | null;
  unitPrice: number;
}

export interface PublicProductDTO {
  id: string;
  name: string;
  slug: string;
  shortDescription: string;
  description: string;
  descriptionFormat: DescriptionFormat;
  instructions: string;
  benefits: string[];
  features: string[];
  image: string;
  imageUrl?: string;
  images: string[];
  localImage?: string;
  imageSource: ProductImageSource;
  categoryId?: string | null;
  categorySlug?: string | null;
  providerName?: string | null;
  providerKey?: string | null;
  price: number;
  currency: string;
  compareAtPrice?: number | null;
  stockCount: number;
  stockStatus: ProductAvailability;
  availability: ProductAvailability;
  isAvailable: boolean;
  durationDays?: number | null;
  warrantyEnabled: boolean;
  warrantyDays?: number | null;
  bulkDiscountEnabled: boolean;
  bulkPricingTiers: PublicBulkTierDTO[];
  deliveryType: DeliveryType;
  deliveryInstructions: string;
  minQuantity: number;
  maxQuantity: number;
  isFeatured: boolean;
  isPopular: boolean;
  updatedAt?: Date;
}

/** Strips supplier IDs, supplier references, supplier cost/price, margins, and internal stock. */
export function toPublicProduct(
  p: Pick<
    ProductDoc,
    | '_id'
    | 'name'
    | 'slug'
    | 'shortDescription'
    | 'description'
    | 'descriptionFormat'
    | 'instructions'
    | 'benefits'
    | 'features'
    | 'image'
    | 'imageUrl'
    | 'localImage'
    | 'images'
    | 'categoryId'
    | 'categorySlug'
    | 'providerName'
    | 'providerKey'
    | 'price'
    | 'currency'
    | 'compareAtPrice'
    | 'source'
    | 'manualStock'
    | 'stockCount'
    | 'stockStatus'
    | 'availability'
    | 'isAvailable'
    | 'durationDays'
    | 'warrantyEnabled'
    | 'warrantyDays'
    | 'bulkDiscountEnabled'
    | 'bulkPricingTiers'
    | 'deliveryType'
    | 'deliveryInstructions'
    | 'minQuantity'
    | 'maxQuantity'
    | 'isFeatured'
    | 'isPopular'
    | 'updatedAt'
  >,
): PublicProductDTO {
  const effectiveImage = resolveEffectiveProductImage(p);
  const effectiveImages = resolveEffectiveProductImages(p);
  const imageSource = resolveProductImageSource(p);
  const resolvedInstructions = p.instructions?.trim() || p.deliveryInstructions?.trim() || '';
  const resolvedStock =
    p.source === 'MANUAL'
      ? Array.isArray(p.manualStock)
        ? p.manualStock.length
        : 0
      : Math.max(0, Number(p.stockCount ?? 0));
  const resolvedAvailability = (p.stockStatus || p.availability || 'IN_STOCK') as ProductAvailability;
  const resolvedAvailable = p.isAvailable !== false && resolvedAvailability !== 'OUT_OF_STOCK';

  return {
    id: String(p._id),
    name: p.name,
    slug: p.slug,
    shortDescription: p.shortDescription ?? '',
    description: p.description ?? '',
    descriptionFormat: (p.descriptionFormat as DescriptionFormat) ?? 'TEXT',
    instructions: resolvedInstructions,
    benefits: p.benefits ?? [],
    features: p.features ?? [],
    image: effectiveImage,
    images: effectiveImages,
    imageSource,
    ...(p.imageUrl ? { imageUrl: p.imageUrl } : {}),
    ...(p.localImage ? { localImage: p.localImage } : {}),
    categoryId: p.categoryId ?? null,
    categorySlug: p.categorySlug ?? null,
    providerName: p.providerName ?? null,
    providerKey: p.providerKey || null,
    price: p.price,
    currency: p.currency ?? 'USD',
    compareAtPrice: p.compareAtPrice ?? null,
    stockCount: resolvedStock,
    stockStatus: resolvedAvailability,
    availability: resolvedAvailability,
    isAvailable: resolvedAvailable,
    durationDays: typeof p.durationDays === 'number' ? p.durationDays : null,
    warrantyEnabled: Boolean(p.warrantyEnabled),
    warrantyDays: typeof p.warrantyDays === 'number' ? p.warrantyDays : null,
    bulkDiscountEnabled: Boolean(p.bulkDiscountEnabled && (p.bulkPricingTiers?.length ?? 0) > 0),
    bulkPricingTiers: (p.bulkPricingTiers ?? []).map((t) => ({
      minQuantity: Number(t.minQuantity),
      discountPercent: typeof t.discountPercent === 'number' ? t.discountPercent : null,
      unitPrice: Number(t.unitPrice),
    })),
    deliveryType: p.deliveryType as DeliveryType,
    deliveryInstructions: p.deliveryInstructions ?? resolvedInstructions,
    minQuantity: p.minQuantity ?? 1,
    maxQuantity: p.maxQuantity ?? 1,
    isFeatured: Boolean(p.isFeatured),
    isPopular: Boolean(p.isPopular),
    updatedAt: p.updatedAt,
  };
}

export const Product = model<ProductDoc>('Product', productSchema);
export type { DeliveryType, ProductAvailability, ProductSource };
