'use client';

import React, { useState } from 'react';
import { Code2, Eye, ImagePlus, Lock, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { resolveMediaUrl, sanitizeProductHtml } from '@/lib/sanitizeHtml';
import type { AdminCategoryItem, AdminProductBulkTier } from './types';

export interface ProductFormState {
  name: string;
  slug: string;
  shortDescription: string;
  description: string;
  descriptionFormat: 'HTML' | 'TEXT' | 'MARKDOWN';
  instructions: string;
  benefitsText: string;
  image: string;
  imageUrl: string;
  images: string[];
  localImage: string;
  imageSource?: 'SUPPLIER' | 'MANUAL' | 'NONE';
  categorySlug: string;
  providerName: string;
  priceUsd: string;
  compareAtPriceUsd: string;
  supplierCostUsd: string;
  stockCount: string;
  availability: 'IN_STOCK' | 'LIMITED' | 'OUT_OF_STOCK';
  durationDays: string;
  warrantyEnabled: boolean;
  warrantyDays: string;
  minQuantity: string;
  maxQuantity: string;
  bulkDiscountEnabled: boolean;
  bulkPricingTiers: AdminProductBulkTier[];
  deliveryType: 'LINK' | 'COUPON' | 'READY_ACCOUNT';
  deliveryInstructions: string;
  source: 'SUPPLIER' | 'MANUAL';
  supplierProductId: string;
  supplierProductSlug: string;
  manualStockLines: string;
  isFeatured: boolean;
  isPopular: boolean;
  isPublished: boolean;
  visibleOnWebsite: boolean;
  visibleOnTelegram: boolean;
  manualOverrides?: {
    name: boolean;
    description: boolean;
    shortDescription: boolean;
    instructions: boolean;
    image: boolean;
    price: boolean;
  };
  resetManualOverrides?: Array<'name' | 'description' | 'shortDescription' | 'instructions' | 'image' | 'price'>;
}

export function AdminProductEditorModal({
  open,
  editingProductId,
  form,
  categories,
  saving,
  onUploadImage,
  onChange,
  onSubmit,
  onClose,
}: {
  open: boolean;
  editingProductId: string | null;
  form: ProductFormState;
  categories: AdminCategoryItem[];
  saving: boolean;
  onUploadImage?: (dataUrl: string, filename: string) => Promise<string>;
  onChange: (next: ProductFormState) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}) {
  const [descTab, setDescTab] = useState<'edit' | 'preview'>('edit');
  const [uploadingImg, setUploadingImg] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [brokenPreviewUrl, setBrokenPreviewUrl] = useState<string | null>(null);

  if (!open) return null;

  const activeGallery = Array.from(
    new Set(
      [form.localImage || form.imageUrl || form.image, ...(form.images ?? []), form.imageUrl]
        .map((x) => resolveMediaUrl(x))
        .filter(Boolean),
    ),
  );
  const previewImageSrc = activeGallery[previewIdx] || activeGallery[0] || '';
  const isManualActive = Boolean(form.localImage?.trim()) || form.imageSource === 'MANUAL';
  const isSupplierActive =
    !form.localImage?.trim() &&
    Boolean(form.imageUrl?.trim() || form.image?.trim()) &&
    (form.imageSource === 'SUPPLIER' || form.source === 'SUPPLIER');
  const priceNum = Number(form.priceUsd || 0);
  const costNum = Number(form.supplierCostUsd || 0);
  const marginUsd = Number.isFinite(priceNum - costNum) ? priceNum - costNum : 0;

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadImage) return;
    setUploadError(null);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setUploadError('Only PNG, JPEG, and WEBP image files are accepted.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setUploadError('Image exceeds 2 MB limit.');
      return;
    }
    setUploadingImg(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read selected file'));
        reader.readAsDataURL(file);
      });
      const urlPath = await onUploadImage(dataUrl, file.name);
      setPreviewIdx(0);
      setBrokenPreviewUrl(null);
      onChange({
        ...form,
        localImage: urlPath,
        image: urlPath,
        imageSource: 'MANUAL',
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Image upload failed');
    } finally {
      setUploadingImg(false);
    }
  }

  function queueOverrideReset(field: 'name' | 'description' | 'shortDescription' | 'instructions' | 'image' | 'price') {
    const cur = new Set(form.resetManualOverrides ?? []);
    cur.add(field);
    onChange({
      ...form,
      resetManualOverrides: Array.from(cur),
      ...(form.manualOverrides
        ? { manualOverrides: { ...form.manualOverrides, [field]: false } }
        : {}),
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/55 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl border border-[#E2E8F0] bg-white text-[#0F172A] shadow-2xl dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC] sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-3.5 dark:border-[#273449] sm:px-6 sm:py-4">
          <div className="min-w-0 pr-2">
            <h2 className="truncate text-base font-bold dark:text-white">
              {editingProductId ? 'Edit Digital Product' : 'Create Digital Product'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              One central catalog synced across SSoma Storefront and Telegram Customer Bot.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close product dialog"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="pb-safe space-y-5 overflow-y-auto p-4 sm:p-6">
          {/* Core Metadata */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="ssoma-label">Product Name</label>
              <input
                required
                value={form.name}
                onChange={(e) => onChange({ ...form, name: e.target.value })}
                className="ssoma-input"
              />
            </div>
            <div>
              <label className="ssoma-label">URL Slug (lowercase-hyphens)</label>
              <input
                required
                pattern="^[a-z0-9-]+$"
                value={form.slug}
                onChange={(e) => onChange({ ...form, slug: e.target.value.toLowerCase() })}
                className="ssoma-input font-mono text-xs"
              />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label className="ssoma-label">Selling Price (USD)</label>
                {form.manualOverrides?.price && (
                  <button
                    type="button"
                    onClick={() => queueOverrideReset('price')}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
                    title="Protected from supplier sync overwrite"
                  >
                    <Lock className="h-2.5 w-2.5" /> Protected · Reset
                  </button>
                )}
              </div>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={form.priceUsd}
                onChange={(e) => onChange({ ...form, priceUsd: e.target.value })}
                className="ssoma-input"
              />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label className="ssoma-label">Supplier Price / Cost (USD)</label>
                <span
                  className={`text-[10.5px] font-bold ${
                    marginUsd >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'
                  }`}
                >
                  Margin: {marginUsd >= 0 ? '+' : ''}${marginUsd.toFixed(2)}
                </span>
              </div>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.supplierCostUsd}
                onChange={(e) => onChange({ ...form, supplierCostUsd: e.target.value })}
                className="ssoma-input"
              />
            </div>
            <div>
              <label className="ssoma-label">Compare-At Price (USD Offer Strike)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                placeholder="Optional original price"
                value={form.compareAtPriceUsd}
                onChange={(e) => onChange({ ...form, compareAtPriceUsd: e.target.value })}
                className="ssoma-input"
              />
            </div>
            <div>
              <label className="ssoma-label">Category / Provider Group</label>
              <select
                value={form.categorySlug}
                onChange={(e) => onChange({ ...form, categorySlug: e.target.value })}
                className="ssoma-input"
              >
                <option value="">Uncategorized</option>
                {categories.map((c) => (
                  <option key={c._id} value={c.slug}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="ssoma-label">Provider Brand Name</label>
              <input
                value={form.providerName}
                onChange={(e) => onChange({ ...form, providerName: e.target.value })}
                placeholder="e.g. Gemini, Spotify, Heygen"
                className="ssoma-input"
              />
            </div>
            <div>
              <label className="ssoma-label">Delivery Format</label>
              <select
                value={form.deliveryType}
                onChange={(e) =>
                  onChange({
                    ...form,
                    deliveryType: e.target.value as 'LINK' | 'COUPON' | 'READY_ACCOUNT',
                  })
                }
                className="ssoma-input"
              >
                <option value="LINK">LINK (Activation URL)</option>
                <option value="COUPON">COUPON (Voucher / Code)</option>
                <option value="READY_ACCOUNT">READY_ACCOUNT (Credentials)</option>
              </select>
            </div>
          </div>

          {/* Stock, Duration & Warranty */}
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#273449] dark:bg-[#0B1120] sm:grid-cols-4">
            <div>
              <label className="ssoma-label">Availability</label>
              <select
                value={form.availability}
                onChange={(e) =>
                  onChange({
                    ...form,
                    availability: e.target.value as 'IN_STOCK' | 'LIMITED' | 'OUT_OF_STOCK',
                  })
                }
                className="ssoma-input !text-xs"
              >
                <option value="IN_STOCK">IN_STOCK</option>
                <option value="LIMITED">LIMITED</option>
                <option value="OUT_OF_STOCK">OUT_OF_STOCK</option>
              </select>
            </div>
            <div>
              <label className="ssoma-label">Stock Count</label>
              <input
                type="number"
                min="0"
                value={form.stockCount}
                onChange={(e) => onChange({ ...form, stockCount: e.target.value })}
                className="ssoma-input !text-xs"
              />
            </div>
            <div>
              <label className="ssoma-label">Duration (Days)</label>
              <input
                type="number"
                min="0"
                placeholder="e.g. 30, 90, 360"
                value={form.durationDays}
                onChange={(e) => onChange({ ...form, durationDays: e.target.value })}
                className="ssoma-input !text-xs"
              />
            </div>
            <div>
              <label className="ssoma-label">Warranty (Days)</label>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.warrantyEnabled}
                  onChange={(e) => onChange({ ...form, warrantyEnabled: e.target.checked })}
                  className="rounded border-slate-300 text-[#4F46E5]"
                />
                <input
                  type="number"
                  min="0"
                  disabled={!form.warrantyEnabled}
                  placeholder="Days"
                  value={form.warrantyDays}
                  onChange={(e) => onChange({ ...form, warrantyDays: e.target.value })}
                  className="ssoma-input !py-1.5 !text-xs disabled:opacity-50"
                />
              </div>
            </div>
          </div>

          {/* Image Management (GGSoma Imported vs Manual Upload + Gallery Preview + Override Protection) */}
          <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#273449] dark:bg-[#0B1120]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <ImagePlus className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Product Image (Website &amp; Telegram sendPhoto)
                </span>
                {isSupplierActive ? (
                  <span className="inline-flex items-center rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-[#4F46E5] dark:bg-indigo-950/70 dark:text-[#A5B4FC]">
                    Imported from GGSoma
                  </span>
                ) : isManualActive ? (
                  <span className="inline-flex items-center rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                    Manual Upload / Custom
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/70 dark:text-amber-300">
                    No Image
                  </span>
                )}
              </div>
              {form.manualOverrides?.image && (
                <button
                  type="button"
                  onClick={() => queueOverrideReset('image')}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
                >
                  <RotateCcw className="h-3 w-3" /> Unlock Sync Override
                </button>
              )}
            </div>

            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <div className="flex flex-col gap-2">
                <div className="flex h-24 w-36 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#E2E8F0] bg-white p-2 dark:border-[#273449] dark:bg-[#111827]">
                  {previewImageSrc && brokenPreviewUrl !== previewImageSrc ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={previewImageSrc}
                      alt={form.name || 'Preview'}
                      onError={() => setBrokenPreviewUrl(previewImageSrc)}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[11px] text-slate-400">
                      {brokenPreviewUrl === previewImageSrc && previewImageSrc
                        ? 'Preview failed'
                        : 'No image'}
                    </div>
                  )}
                </div>

                {activeGallery.length > 1 && (
                  <div className="flex max-w-[144px] flex-wrap gap-1.5">
                    {activeGallery.map((url, idx) => (
                      <button
                        key={url}
                        type="button"
                        onClick={() => {
                          setPreviewIdx(idx);
                          setBrokenPreviewUrl(null);
                        }}
                        className={`h-8 w-8 overflow-hidden rounded-md border bg-white p-0.5 dark:bg-[#111827] ${
                          idx === previewIdx
                            ? 'border-[#4F46E5] ring-1 ring-[#4F46E5]/30 dark:border-[#818CF8]'
                            : 'border-[#E2E8F0] opacity-70 hover:opacity-100 dark:border-[#273449]'
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url} alt="" className="h-full w-full object-contain" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  {onUploadImage && (
                    <label className="ssoma-btn-primary cursor-pointer !px-3 !py-1.5 !text-xs">
                      <Upload className="h-3.5 w-3.5" />
                      {uploadingImg ? 'Uploading...' : 'Upload Image (PNG/JPG/WEBP)'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="sr-only"
                        disabled={uploadingImg}
                        onChange={handleFileSelect}
                      />
                    </label>
                  )}
                  {form.localImage && form.imageUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewIdx(0);
                        setBrokenPreviewUrl(null);
                        const curReset = new Set(form.resetManualOverrides ?? []);
                        curReset.add('image');
                        onChange({
                          ...form,
                          localImage: '',
                          image: form.imageUrl,
                          imageSource: form.source === 'SUPPLIER' ? 'SUPPLIER' : 'MANUAL',
                          resetManualOverrides: Array.from(curReset),
                          ...(form.manualOverrides
                            ? { manualOverrides: { ...form.manualOverrides, image: false } }
                            : {}),
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 px-2.5 py-1.5 text-[11px] font-semibold text-[#4F46E5] hover:bg-indigo-50 dark:border-indigo-800/70 dark:text-[#A5B4FC] dark:hover:bg-indigo-950/60"
                    >
                      <RotateCcw className="h-3 w-3" /> Use GGSoma Image
                    </button>
                  )}
                  {(form.localImage || form.imageUrl || form.image) && (
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...form,
                          localImage: '',
                          imageUrl: '',
                          images: [],
                          image: '',
                          imageSource: 'NONE',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-800/70 dark:text-red-400 dark:hover:bg-red-950/60"
                    >
                      <Trash2 className="h-3 w-3" /> Remove Image
                    </button>
                  )}
                </div>

                <div>
                  <input
                    value={form.imageUrl}
                    onChange={(e) => {
                      setBrokenPreviewUrl(null);
                      onChange({
                        ...form,
                        imageUrl: e.target.value,
                        image: form.localImage || e.target.value,
                        imageSource: form.localImage
                          ? 'MANUAL'
                          : e.target.value.trim()
                            ? 'MANUAL'
                            : 'NONE',
                      });
                    }}
                    placeholder="Imported GGSoma image path or external HTTPS image URL"
                    className="ssoma-input !py-1.5 !text-xs"
                  />
                </div>
                {form.localImage && (
                  <p className="truncate font-mono text-[10.5px] text-[#16A34A]">
                    Manual upload active: {form.localImage}
                  </p>
                )}
                {!form.localImage && form.imageUrl && isSupplierActive && (
                  <p className="truncate font-mono text-[10.5px] text-[#4F46E5] dark:text-[#A5B4FC]">
                    Synced from GGSoma: {form.imageUrl}
                  </p>
                )}
                {uploadError && <p className="text-[11px] font-medium text-[#DC2626]">{uploadError}</p>}
              </div>
            </div>
          </div>

          {/* Source Mapping */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="ssoma-label">Fulfillment Source</label>
              <select
                value={form.source}
                onChange={(e) =>
                  onChange({ ...form, source: e.target.value as 'SUPPLIER' | 'MANUAL' })
                }
                className="ssoma-input"
              >
                <option value="MANUAL">MANUAL (Encrypted Local Stock)</option>
                <option value="SUPPLIER">SUPPLIER (GG Soma Partner API)</option>
              </select>
            </div>
            <div>
              <label className="ssoma-label">Short Description</label>
              <input
                value={form.shortDescription}
                onChange={(e) => onChange({ ...form, shortDescription: e.target.value })}
                className="ssoma-input"
              />
            </div>
          </div>

          {form.source === 'SUPPLIER' ? (
            <div className="grid grid-cols-1 gap-4 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/80 p-4 dark:border-[#273449] dark:bg-[#0B1120] sm:grid-cols-2">
              <div>
                <label className="ssoma-label">External GG Soma Product ID</label>
                <input
                  value={form.supplierProductId}
                  onChange={(e) => onChange({ ...form, supplierProductId: e.target.value })}
                  className="ssoma-input font-mono text-xs"
                />
              </div>
              <div>
                <label className="ssoma-label">GG Soma Supplier Product Slug</label>
                <input
                  value={form.supplierProductSlug}
                  onChange={(e) => onChange({ ...form, supplierProductSlug: e.target.value })}
                  className="ssoma-input font-mono text-xs"
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="ssoma-label">Append Encrypted Stock Items (One per line)</label>
              <textarea
                rows={3}
                value={form.manualStockLines}
                onChange={(e) => onChange({ ...form, manualStockLines: e.target.value })}
                placeholder="Each line is encrypted individually at rest using AES-256-GCM"
                className="ssoma-input font-mono text-xs"
              />
            </div>
          )}

          {/* Description Editor (HTML & Live Preview) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label className="ssoma-label !mb-0">Full Description</label>
                {form.manualOverrides?.description && (
                  <button
                    type="button"
                    onClick={() => queueOverrideReset('description')}
                    className="inline-flex items-center gap-1 rounded bg-[#EEF2FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#4338CA] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]"
                  >
                    <Lock className="h-2.5 w-2.5" /> Protected · Reset
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={form.descriptionFormat}
                  onChange={(e) =>
                    onChange({
                      ...form,
                      descriptionFormat: e.target.value as 'HTML' | 'TEXT' | 'MARKDOWN',
                    })
                  }
                  className="rounded-lg border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-semibold dark:border-[#273449] dark:bg-[#0B1120]"
                >
                  <option value="HTML">HTML</option>
                  <option value="TEXT">Plain Text</option>
                  <option value="MARKDOWN">Markdown</option>
                </select>
                <div className="inline-flex rounded-lg border border-[#E2E8F0] p-0.5 text-[11px] dark:border-[#273449]">
                  <button
                    type="button"
                    onClick={() => setDescTab('edit')}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${
                      descTab === 'edit'
                        ? 'bg-[#4F46E5] text-white'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Code2 className="h-3 w-3" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setDescTab('preview')}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${
                      descTab === 'preview'
                        ? 'bg-[#4F46E5] text-white'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Eye className="h-3 w-3" /> Preview
                  </button>
                </div>
              </div>
            </div>

            {descTab === 'edit' ? (
              <textarea
                rows={6}
                value={form.description}
                onChange={(e) => onChange({ ...form, description: e.target.value })}
                className="ssoma-input font-mono text-xs"
              />
            ) : (
              <div
                className="min-h-[140px] rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs leading-relaxed text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8] [&_b]:font-bold [&_b]:text-[#0F172A] dark:[&_b]:text-[#F8FAFC] [&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-[#4F46E5] [&_blockquote]:pl-3"
                dangerouslySetInnerHTML={{
                  __html:
                    form.descriptionFormat === 'HTML'
                      ? sanitizeProductHtml(form.description)
                      : form.description.replace(/\n/g, '<br />'),
                }}
              />
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="ssoma-label">Product Instructions</label>
              <textarea
                rows={3}
                value={form.instructions}
                onChange={(e) => onChange({ ...form, instructions: e.target.value })}
                placeholder="Activation steps shown on product page & Telegram"
                className="ssoma-input text-xs"
              />
            </div>
            <div>
              <label className="ssoma-label">Delivery Vault Instructions</label>
              <textarea
                rows={3}
                value={form.deliveryInstructions}
                onChange={(e) => onChange({ ...form, deliveryInstructions: e.target.value })}
                placeholder="Instructions shown after order delivery unlocks"
                className="ssoma-input text-xs"
              />
            </div>
          </div>

          <div>
            <label className="ssoma-label">Benefits (One per line)</label>
            <textarea
              rows={2}
              value={form.benefitsText}
              onChange={(e) => onChange({ ...form, benefitsText: e.target.value })}
              className="ssoma-input text-xs"
            />
          </div>

          {/* Publication & Channel Visibility */}
          <div className="flex flex-wrap gap-5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-xs font-medium text-slate-700 dark:border-[#273449] dark:bg-[#0B1120] dark:text-slate-300">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.isPublished}
                onChange={(e) => onChange({ ...form, isPublished: e.target.checked })}
                className="rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5]"
              />
              Master Published
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.visibleOnWebsite}
                onChange={(e) => onChange({ ...form, visibleOnWebsite: e.target.checked })}
                className="rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5]"
              />
              Visible on Website
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.visibleOnTelegram}
                onChange={(e) => onChange({ ...form, visibleOnTelegram: e.target.checked })}
                className="rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5]"
              />
              Visible on Telegram Bot
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.isFeatured}
                onChange={(e) => onChange({ ...form, isFeatured: e.target.checked })}
                className="rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5]"
              />
              Featured
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.isPopular}
                onChange={(e) => onChange({ ...form, isPopular: e.target.checked })}
                className="rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5]"
              />
              Popular Badge
            </label>
          </div>

          <div className="flex flex-col-reverse gap-2.5 border-t border-[#E2E8F0] pt-4 dark:border-[#273449] sm:flex-row sm:justify-end">
            <button type="button" onClick={onClose} className="ssoma-btn-outline min-h-[42px] !py-2 !text-xs">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="ssoma-btn-primary min-h-[42px] !py-2 !text-xs">
              {saving ? 'Saving...' : editingProductId ? 'Save Changes' : 'Create Product'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
