'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Boxes,
  CheckCircle2,
  Clock,
  FolderTree,
  Globe,
  ImageIcon,
  Layers,
  Lock,
  PackageCheck,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import {
  EmptyStateCard,
  PageHeader,
  PulseStatCard,
  UnderlineTabs,
} from '@/components/dashboard/DashboardPrimitives';
import { FilterToolbar } from '@/components/dashboard/FilterToolbar';
import { formatDateTime, formatUsd } from '@/lib/format';
import { formatDurationDays, resolveMediaUrl } from '@/lib/sanitizeHtml';
import type {
  AdminCategoryItem,
  AdminOverviewData,
  AdminProductItem,
  SupplierStatusData,
  SupplierSyncLogItem,
} from './types';

function ProductThumbnail({
  image,
  name,
  imageSource,
}: {
  image?: string;
  name: string;
  imageSource?: 'SUPPLIER' | 'MANUAL' | 'NONE';
}) {
  const [failed, setFailed] = useState(false);
  const src = resolveMediaUrl(image);
  return (
    <div
      className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 dark:border-[#273449] dark:bg-[#0B1120]"
      title={
        imageSource === 'SUPPLIER'
          ? 'Imported from GGSoma'
          : imageSource === 'MANUAL'
            ? 'Manually uploaded / custom image'
            : 'No product image'
      }
    >
      {src && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={name}
          onError={() => setFailed(true)}
          className="h-full w-full object-contain"
        />
      ) : (
        <ImageIcon className="h-4 w-4 text-slate-400" />
      )}
    </div>
  );
}

function ImageSourcePill({ product }: { product: AdminProductItem }) {
  const effSource =
    product.localImage?.trim()
      ? 'MANUAL'
      : product.imageSource ||
        (product.image ? (product.source === 'SUPPLIER' ? 'SUPPLIER' : 'MANUAL') : 'NONE');

  if (effSource === 'SUPPLIER') {
    return (
      <span className="inline-flex items-center rounded bg-indigo-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#4F46E5] dark:bg-indigo-950/60 dark:text-[#A5B4FC]">
        GGSoma Img
      </span>
    );
  }
  if (effSource === 'MANUAL') {
    return (
      <span className="inline-flex items-center rounded bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
        Custom Img
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
      No Img
    </span>
  );
}

function ChannelVisibilityPills({
  product,
  onToggleVisibility,
}: {
  product: AdminProductItem;
  onToggleVisibility?: (p: AdminProductItem, channel: 'website' | 'telegram') => void;
}) {
  const webVisible = product.visibleOnWebsite !== false;
  const botVisible = product.visibleOnTelegram !== false;

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        disabled={!onToggleVisibility}
        onClick={() => onToggleVisibility?.(product, 'website')}
        title={webVisible ? 'Shown on Website (click to hide)' : 'Hidden from Website'}
        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
          webVisible
            ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800/70 dark:bg-indigo-950/60 dark:text-indigo-300'
            : 'border-slate-200 bg-slate-100 text-slate-400 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500'
        }`}
      >
        <Globe className="h-2.5 w-2.5" />
        Web
      </button>
      <button
        type="button"
        disabled={!onToggleVisibility}
        onClick={() => onToggleVisibility?.(product, 'telegram')}
        title={botVisible ? 'Shown on Telegram Bot (click to hide)' : 'Hidden from Telegram Bot'}
        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
          botVisible
            ? 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300'
            : 'border-slate-200 bg-slate-100 text-slate-400 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500'
        }`}
      >
        <Send className="h-2.5 w-2.5" />
        Bot
      </button>
    </div>
  );
}

export function AdminCatalogProductsSection({
  products,
  categories,
  onOpenNew,
  onOpenEdit,
  onTogglePublish,
  onToggleVisibility,
  onRequestDelete,
  onNavigateHome,
}: {
  products: AdminProductItem[];
  categories: AdminCategoryItem[];
  onOpenNew: () => void;
  onOpenEdit: (p: AdminProductItem) => void;
  onTogglePublish: (p: AdminProductItem) => void;
  onToggleVisibility?: (p: AdminProductItem, channel: 'website' | 'telegram') => void;
  onRequestDelete: (p: AdminProductItem) => void;
  onNavigateHome: () => void;
}) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [pillFilter, setPillFilter] = useState<
    'all' | 'published' | 'draft' | 'out_of_stock' | 'missing_image'
  >('all');

  const counts = useMemo(
    () => ({
      all: products.length,
      published: products.filter((p) => p.isPublished).length,
      draft: products.filter((p) => !p.isPublished).length,
      outOfStock: products.filter((p) => p.availability === 'OUT_OF_STOCK').length,
      missingImage: products.filter((p) => !p.image && !p.localImage && !p.imageUrl).length,
    }),
    [products],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (pillFilter === 'published' && !p.isPublished) return false;
      if (pillFilter === 'draft' && p.isPublished) return false;
      if (pillFilter === 'out_of_stock' && p.availability !== 'OUT_OF_STOCK') return false;
      if (pillFilter === 'missing_image' && (p.image || p.localImage || p.imageUrl)) return false;
      if (categoryFilter && (p.categorySlug || '') !== categoryFilter) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.slug.toLowerCase().includes(q) &&
        !(p.providerName || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [products, pillFilter, categoryFilter, search]);

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Catalog' },
          { label: 'Your products' },
        ]}
        title="Your products"
        subtitle="Unified catalog powers both Storefront Website and Telegram Bot. Manage images, pricing, stock, and visibility."
        badge={{ label: `${products.length} total`, tone: 'purple' }}
        actions={
          <button type="button" onClick={onOpenNew} className="ssoma-btn-primary !py-2 !text-xs">
            <Plus className="h-4 w-4" />
            Create product
          </button>
        }
      />

      {/* Pill Filter Strip */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'all', label: 'All products', count: counts.all },
          { id: 'published', label: 'Published', count: counts.published },
          { id: 'draft', label: 'Unpublished', count: counts.draft },
          { id: 'out_of_stock', label: 'Out of stock', count: counts.outOfStock },
          { id: 'missing_image', label: 'Needs image', count: counts.missingImage },
        ].map((pill) => {
          const active = pillFilter === pill.id;
          return (
            <button
              key={pill.id}
              type="button"
              onClick={() => setPillFilter(pill.id as typeof pillFilter)}
              className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA] dark:border-[#818CF8] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]'
                  : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F1F5F9] dark:border-[#273449] dark:bg-[#111827] dark:text-[#94A3B8] dark:hover:bg-[#1E293B]'
              }`}
            >
              <span>{pill.label}</span>
              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {pill.count}
              </span>
            </button>
          );
        })}
      </div>

      <FilterToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search product name, slug, provider..."
        selects={[
          {
            id: 'cat-filter',
            label: 'Category',
            value: categoryFilter,
            onChange: setCategoryFilter,
            options: [
              { value: '', label: 'All categories' },
              ...categories.map((c) => ({ value: c.slug, label: c.name })),
            ],
          },
        ]}
        resultSummary={`${filtered.length} product(s) shown`}
      />

      {filtered.length === 0 ? (
        <EmptyStateCard
          icon={Boxes}
          title="No matching products"
          description="Try clearing search filters or create a new digital product to list on SSoma."
          action={
            <button type="button" onClick={onOpenNew} className="ssoma-btn-primary !py-2 !text-xs">
              <Plus className="h-4 w-4" />
              Create product
            </button>
          }
        />
      ) : (
        <div className="ssoma-dash-card overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {/* Mobile Product Cards */}
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#273449] md:hidden">
            {filtered.map((p) => {
              const durLabel = formatDurationDays(p.durationDays);
              const hasLocks = Boolean(
                p.manualOverrides &&
                  (p.manualOverrides.price ||
                    p.manualOverrides.description ||
                    p.manualOverrides.image ||
                    p.manualOverrides.instructions),
              );
              return (
                <div key={p.id} className="space-y-3 p-4">
                  <div className="flex items-start gap-3">
                    <ProductThumbnail
                      image={p.image}
                      name={p.name}
                      imageSource={p.imageSource}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <p className="truncate text-sm font-semibold text-[#0F172A] dark:text-slate-100">
                            {p.name}
                          </p>
                          <ImageSourcePill product={p} />
                          {hasLocks && (
                            <span
                              title="Manual edits locked against automatic sync overwrites"
                              className="inline-flex shrink-0 items-center text-[#4F46E5] dark:text-[#818CF8]"
                            >
                              <Lock className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onTogglePublish(p)}
                          className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                            p.isPublished
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {p.isPublished ? 'Published' : 'Draft'}
                        </button>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        /{p.slug} &middot; {p.deliveryType}
                        {durLabel ? ` · ${durLabel}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-xs dark:border-[#273449] dark:bg-[#0B1120]">
                    <div>
                      <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        Price
                      </p>
                      <p className="font-bold tabular-nums text-[#0F172A] dark:text-white">
                        {formatUsd(p.price)}
                      </p>
                      <p className="text-[10px] tabular-nums text-emerald-600 dark:text-emerald-400">
                        +{formatUsd(p.profitMarginMinor)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        Source
                      </p>
                      <p className="font-semibold text-[#0F172A] dark:text-slate-200">
                        {p.source}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Qty:{' '}
                        {p.source === 'MANUAL'
                          ? p.manualStockCount
                          : (p.stockCount ?? '—')}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        Stock
                      </p>
                      <p
                        className={`font-semibold ${
                          p.availability === 'IN_STOCK'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : p.availability === 'LIMITED'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-red-500 dark:text-red-400'
                        }`}
                      >
                        {p.availability}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ChannelVisibilityPills
                      product={p}
                      onToggleVisibility={onToggleVisibility}
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenEdit(p)}
                        className="inline-flex h-9 items-center rounded-xl border border-[#E2E8F0] px-3.5 text-xs font-semibold text-[#4F46E5] hover:border-[#4F46E5]/40 hover:bg-[#EEF2FF] dark:border-[#273449] dark:text-[#818CF8] dark:hover:bg-[#4F46E5]/15"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => onRequestDelete(p)}
                        aria-label={`Delete ${p.name}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-red-500 hover:bg-red-50 dark:border-slate-700 dark:text-red-400 dark:hover:bg-red-950/60"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Product Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9]/80 text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                <tr>
                  <th className="px-5 py-3">Product</th>
                  <th className="px-4 py-3">Source / Stock</th>
                  <th className="px-4 py-3">Cost / Price</th>
                  <th className="px-4 py-3">Margin</th>
                  <th className="px-4 py-3">Channels</th>
                  <th className="px-4 py-3">Publication</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                {filtered.map((p) => {
                  const durLabel = formatDurationDays(p.durationDays);
                  const hasLocks = Boolean(
                    p.manualOverrides &&
                      (p.manualOverrides.price ||
                        p.manualOverrides.description ||
                        p.manualOverrides.image ||
                        p.manualOverrides.instructions),
                  );
                  return (
                    <tr
                      key={p.id}
                      className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/50"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <ProductThumbnail
                            image={p.image}
                            name={p.name}
                            imageSource={p.imageSource}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="truncate font-semibold text-[#0F172A] dark:text-slate-100">
                                {p.name}
                              </p>
                              <ImageSourcePill product={p} />
                              {hasLocks && (
                                <span
                                  title="Manual edits locked against automatic sync overwrites"
                                  className="inline-flex items-center text-[#4F46E5] dark:text-[#818CF8]"
                                >
                                  <Lock className="h-3 w-3" />
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                              /{p.slug} &middot; {p.deliveryType}
                              {durLabel ? ` · ${durLabel}` : ''}
                              {p.warrantyEnabled
                                ? ` · ${p.warrantyDays ? `${p.warrantyDays}d` : ''} Warranty`
                                : ''}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-col gap-1">
                          <span className="inline-flex w-fit items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            {p.source}
                            {p.source === 'MANUAL'
                              ? ` (${p.manualStockCount})`
                              : p.stockCount !== undefined
                                ? ` (${p.stockCount})`
                                : ''}
                          </span>
                          <span
                            className={`text-[10px] font-semibold ${
                              p.availability === 'IN_STOCK'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : p.availability === 'LIMITED'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-red-500 dark:text-red-400'
                            }`}
                          >
                            {p.availability}
                            {p.source === 'SUPPLIER' && p.supplierActive === false
                              ? ' · Supplier inactive'
                              : ''}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 tabular-nums">
                        <p className="font-bold text-[#0F172A] dark:text-white">
                          {formatUsd(p.price)}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Cost: {formatUsd(p.supplierCost)}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                        +{formatUsd(p.profitMarginMinor)}
                      </td>
                      <td className="px-4 py-3.5">
                        <ChannelVisibilityPills
                          product={p}
                          onToggleVisibility={onToggleVisibility}
                        />
                      </td>
                      <td className="px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() => onTogglePublish(p)}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                            p.isPublished
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60'
                              : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                          }`}
                        >
                          {p.isPublished ? 'Published' : 'Draft'}
                        </button>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenEdit(p)}
                            className="rounded-lg border border-[#E2E8F0] px-2.5 py-1 text-[11px] font-semibold text-[#4F46E5] hover:border-[#4F46E5]/40 hover:bg-[#EEF2FF] dark:border-[#273449] dark:text-[#818CF8] dark:hover:border-[#818CF8]/50 dark:hover:bg-[#4F46E5]/15"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => onRequestDelete(p)}
                            aria-label={`Delete ${p.name}`}
                            className="rounded-lg border border-slate-200 p-1.5 text-red-500 hover:border-red-200 hover:bg-red-50 dark:border-slate-700 dark:text-red-400 dark:hover:border-red-800 dark:hover:bg-red-950/60"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export interface CategoryFormPayload {
  name: string;
  slug: string;
  description: string;
  image: string;
  icon: string;
  sortOrder: number;
  isActive: boolean;
  websiteVisible: boolean;
  telegramVisible: boolean;
}

const DEFAULT_CATEGORY_FORM: CategoryFormPayload = {
  name: '',
  slug: '',
  description: '',
  image: '',
  icon: 'Layers',
  sortOrder: 0,
  isActive: true,
  websiteVisible: true,
  telegramVisible: true,
};

const CATEGORY_ICON_OPTIONS = [
  { value: 'Sparkles', label: '✨ Sparkles (AI)' },
  { value: 'Palette', label: '🎨 Palette (Design)' },
  { value: 'Cpu', label: '💻 CPU (Software)' },
  { value: 'Cloud', label: '☁️ Cloud (Storage)' },
  { value: 'Briefcase', label: '💼 Briefcase (Productivity)' },
  { value: 'Layers', label: '🗂️ Layers (General)' },
  { value: 'ShoppingBag', label: '🛍️ Bag (Store)' },
  { value: 'Globe', label: '🌐 Globe (Digital)' },
];

export function AdminCategoriesSection({
  categories,
  products,
  onSaveCategory,
  onToggleCategoryFlag,
  onAssignProducts,
  onUploadImage,
  onRequestDeleteCategory,
  onNavigateHome,
}: {
  categories: AdminCategoryItem[];
  products: AdminProductItem[];
  onSaveCategory: (editingId: string | null, payload: CategoryFormPayload) => Promise<void>;
  onToggleCategoryFlag: (
    c: AdminCategoryItem,
    field: 'isActive' | 'websiteVisible' | 'telegramVisible',
  ) => Promise<void>;
  onAssignProducts: (
    categoryId: string,
    productIds: string[],
    mode: 'ADD' | 'SET',
  ) => Promise<void>;
  onUploadImage?: (dataUrl: string, filename: string) => Promise<string>;
  onRequestDeleteCategory: (c: AdminCategoryItem) => void;
  onNavigateHome: () => void;
}) {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<AdminCategoryItem | null>(null);
  const [form, setForm] = useState<CategoryFormPayload>(DEFAULT_CATEGORY_FORM);
  const [saving, setSaving] = useState(false);
  const [uploadingImg, setUploadingImg] = useState(false);

  const [assignCat, setAssignCat] = useState<AdminCategoryItem | null>(null);
  const [assignSearch, setAssignSearch] = useState('');
  const [selectedProdIds, setSelectedProdIds] = useState<Set<string>>(new Set());
  const [assignMode, setAssignMode] = useState<'ADD' | 'SET'>('SET');
  const [assigning, setAssigning] = useState(false);

  const filteredCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q) ||
        (c.description || '').toLowerCase().includes(q),
    );
  }, [categories, search]);

  const filteredAssignProducts = useMemo(() => {
    const q = assignSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        (p.providerName || '').toLowerCase().includes(q),
    );
  }, [products, assignSearch]);

  function openCreate() {
    setEditingCat(null);
    setForm({ ...DEFAULT_CATEGORY_FORM, sortOrder: (categories.length + 1) * 10 });
    setModalOpen(true);
  }

  function openEdit(c: AdminCategoryItem) {
    setEditingCat(c);
    setForm({
      name: c.name,
      slug: c.slug,
      description: c.description || '',
      image: c.image || '',
      icon: c.icon || 'Layers',
      sortOrder: c.sortOrder ?? 0,
      isActive: c.isActive !== false && c.isPublished !== false,
      websiteVisible: c.websiteVisible !== false,
      telegramVisible: c.telegramVisible !== false,
    });
    setModalOpen(true);
  }

  function openAssignModal(c: AdminCategoryItem) {
    setAssignCat(c);
    setAssignSearch('');
    setAssignMode('SET');
    const preselected = new Set(
      products
        .filter((p) => (p.categorySlug || '').toLowerCase() === c.slug.toLowerCase())
        .map((p) => p.id),
    );
    setSelectedProdIds(preselected);
  }

  async function handleImageFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadImage) return;
    setUploadingImg(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read image'));
        reader.readAsDataURL(file);
      });
      const urlPath = await onUploadImage(dataUrl, file.name);
      setForm((prev) => ({ ...prev, image: urlPath }));
    } finally {
      setUploadingImg(false);
    }
  }

  async function handleSubmitCategory(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveCategory(editingCat?._id ?? null, form);
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmAssign(e: React.FormEvent) {
    e.preventDefault();
    if (!assignCat) return;
    setAssigning(true);
    try {
      await onAssignProducts(assignCat._id, Array.from(selectedProdIds), assignMode);
      setAssignCat(null);
    } finally {
      setAssigning(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Catalog' },
          { label: 'Categories' },
        ]}
        title="Product Categories"
        subtitle="Manage storefront & Telegram Bot categories, sort ordering, icons/images, channel visibility, and multi-product assignments."
        badge={{ label: `${categories.length} categories`, tone: 'purple' }}
        actions={
          <button type="button" onClick={openCreate} className="ssoma-btn-primary !py-2 !text-xs">
            <Plus className="h-4 w-4" />
            Create Category
          </button>
        }
      />

      <FilterToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search categories by name, slug, description..."
        resultSummary={`${filteredCategories.length} category(ies)`}
      />

      {filteredCategories.length === 0 ? (
        <EmptyStateCard
          icon={FolderTree}
          title="No categories configured"
          description="Create your first category to organize products across Website and Telegram Bot."
          action={
            <button type="button" onClick={openCreate} className="ssoma-btn-primary !py-2 !text-xs">
              <Plus className="h-4 w-4" />
              Create Category
            </button>
          }
        />
      ) : (
        <div className="ssoma-dash-card overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9]/80 text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
              <tr>
                <th className="px-5 py-3">Category</th>
                <th className="px-4 py-3">Sort</th>
                <th className="px-4 py-3">Products</th>
                <th className="px-4 py-3">Channels</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
              {filteredCategories.map((c) => {
                const isActive = c.isActive !== false && c.isPublished !== false;
                const webVis = c.websiteVisible !== false;
                const tgVis = c.telegramVisible !== false;
                const imgSrc = resolveMediaUrl(c.image);
                return (
                  <tr key={c._id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#E2E8F0] bg-[#EEF2FF] text-[#4F46E5] dark:border-[#273449] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                          {imgSrc ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={imgSrc} alt={c.name} className="h-full w-full object-cover" />
                          ) : (
                            <Layers className="h-4 w-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate font-semibold text-[#0F172A] dark:text-slate-100">
                              {c.name}
                            </p>
                            {c.isProviderCategory && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                Synced Provider
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                            /{c.slug} · {c.description || 'No description'}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-slate-500 dark:text-slate-400">
                      #{c.sortOrder ?? 0}
                    </td>
                    <td className="px-4 py-3.5 tabular-nums">
                      <p className="font-bold text-[#0F172A] dark:text-white">
                        {c.productCount ?? 0} total
                      </p>
                      <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                        {c.availableProductCount ?? 0} in stock
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void onToggleCategoryFlag(c, 'websiteVisible')}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                            webVis
                              ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800/70 dark:bg-indigo-950/60 dark:text-indigo-300'
                              : 'border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500'
                          }`}
                        >
                          <Globe className="h-2.5 w-2.5" />
                          Web
                        </button>
                        <button
                          type="button"
                          onClick={() => void onToggleCategoryFlag(c, 'telegramVisible')}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                            tgVis
                              ? 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300'
                              : 'border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500'
                          }`}
                        >
                          <Send className="h-2.5 w-2.5" />
                          Bot
                        </button>
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <button
                        type="button"
                        onClick={() => void onToggleCategoryFlag(c, 'isActive')}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                          isActive
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'border-slate-200 bg-slate-100 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {isActive ? 'Active' : 'Inactive'}
                      </button>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openAssignModal(c)}
                          className="rounded-lg border border-[#E2E8F0] px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-[#F1F5F9] dark:border-[#273449] dark:text-slate-200 dark:hover:bg-[#1E293B]"
                        >
                          Assign Products
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          className="rounded-lg border border-[#E2E8F0] px-2.5 py-1 text-[11px] font-semibold text-[#4F46E5] hover:bg-[#EEF2FF] dark:border-[#273449] dark:text-[#818CF8] dark:hover:bg-[#4F46E5]/15"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => onRequestDeleteCategory(c)}
                          aria-label={`Delete category ${c.name}`}
                          className="rounded-lg border border-slate-200 p-1.5 text-red-500 hover:border-red-200 hover:bg-red-50 dark:border-slate-700 dark:text-red-400 dark:hover:border-red-800 dark:hover:bg-red-950/60"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Create / Edit Category Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white text-[#0F172A] shadow-2xl dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC]">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] px-6 py-4 dark:border-[#273449]">
              <h2 className="text-base font-bold dark:text-white">
                {editingCat ? `Edit Category — ${editingCat.name}` : 'Create Category'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitCategory(e)} className="space-y-4 overflow-y-auto p-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="ssoma-label">Category Name</label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        name: nextName,
                        ...(!editingCat
                          ? {
                              slug: nextName
                                .toLowerCase()
                                .replace(/[^a-z0-9]+/g, '-')
                                .replace(/^-+|-+$/g, ''),
                            }
                          : {}),
                      }));
                    }}
                    placeholder="e.g. AI Subscriptions"
                    className="ssoma-input"
                  />
                </div>
                <div>
                  <label className="ssoma-label">URL Slug</label>
                  <input
                    required
                    pattern="^[a-z0-9-]+$"
                    value={form.slug}
                    onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })}
                    placeholder="ai-subscriptions"
                    className="ssoma-input font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="ssoma-label">Icon</label>
                  <select
                    value={form.icon}
                    onChange={(e) => setForm({ ...form, icon: e.target.value })}
                    className="ssoma-input"
                  >
                    {CATEGORY_ICON_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="ssoma-label">Sort Order</label>
                  <input
                    type="number"
                    min="0"
                    max="9999"
                    value={form.sortOrder}
                    onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) || 0 })}
                    className="ssoma-input"
                  />
                </div>
              </div>

              <div>
                <label className="ssoma-label">Category Image (Optional Upload or URL)</label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={form.image}
                    onChange={(e) => setForm({ ...form, image: e.target.value })}
                    placeholder="/uploads/products/... or https://..."
                    className="ssoma-input flex-1 text-xs"
                  />
                  {onUploadImage && (
                    <label className="ssoma-btn-outline cursor-pointer !py-2 !text-xs">
                      <Upload className="h-3.5 w-3.5" />
                      {uploadingImg ? 'Uploading...' : 'Upload'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => void handleImageFile(e)}
                      />
                    </label>
                  )}
                </div>
              </div>

              <div>
                <label className="ssoma-label">Description</label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Short description shown on Website and Bot"
                  className="ssoma-input text-xs"
                />
              </div>

              <div className="flex flex-wrap gap-5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-xs font-medium dark:border-[#273449] dark:bg-[#0B1120]">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                    className="rounded border-slate-300 text-[#4F46E5]"
                  />
                  Active
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form.websiteVisible}
                    onChange={(e) => setForm({ ...form, websiteVisible: e.target.checked })}
                    className="rounded border-slate-300 text-[#4F46E5]"
                  />
                  Visible on Website
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form.telegramVisible}
                    onChange={(e) => setForm({ ...form, telegramVisible: e.target.checked })}
                    className="rounded border-slate-300 text-[#4F46E5]"
                  />
                  Visible on Telegram Bot
                </label>
              </div>

              <div className="flex justify-end gap-2.5 border-t border-[#E2E8F0] pt-4 dark:border-[#273449]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="ssoma-btn-outline !py-2 !text-xs"
                >
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="ssoma-btn-primary !py-2 !text-xs">
                  {saving ? 'Saving...' : editingCat ? 'Save Category' : 'Create Category'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Multi-Product Assignment Modal */}
      {assignCat && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white text-[#0F172A] shadow-2xl dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC]">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] px-6 py-4 dark:border-[#273449]">
              <div>
                <h2 className="text-base font-bold dark:text-white">
                  Assign Products to &ldquo;{assignCat.name}&rdquo;
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Selected products are locked to this category so supplier syncs will not reassign them.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignCat(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleConfirmAssign(e)} className="flex flex-1 flex-col overflow-hidden p-5">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <input
                  value={assignSearch}
                  onChange={(e) => setAssignSearch(e.target.value)}
                  placeholder="Search products to assign..."
                  className="ssoma-input flex-1 !py-2 !text-xs"
                />
                <select
                  value={assignMode}
                  onChange={(e) => setAssignMode(e.target.value as 'ADD' | 'SET')}
                  className="ssoma-input !w-auto !py-2 !text-xs"
                >
                  <option value="SET">Replace category members</option>
                  <option value="ADD">Add selected to category</option>
                </select>
              </div>

              <div className="mb-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>{selectedProdIds.size} product(s) selected</span>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedProdIds(new Set(filteredAssignProducts.map((p) => p.id)))
                    }
                    className="font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
                  >
                    Select visible
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedProdIds(new Set())}
                    className="font-semibold text-slate-500 hover:underline"
                  >
                    Clear all
                  </button>
                </div>
              </div>

              <div className="flex-1 divide-y divide-[#E2E8F0]/70 overflow-y-auto rounded-xl border border-[#E2E8F0] dark:divide-[#273449] dark:border-[#273449]">
                {filteredAssignProducts.map((p) => {
                  const checked = selectedProdIds.has(p.id);
                  return (
                    <label
                      key={p.id}
                      className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const next = new Set(selectedProdIds);
                            if (next.has(p.id)) next.delete(p.id);
                            else next.add(p.id);
                            setSelectedProdIds(next);
                          }}
                          className="rounded border-slate-300 text-[#4F46E5]"
                        />
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[#0F172A] dark:text-slate-100">
                            {p.name}
                          </p>
                          <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                            {p.providerName} · Current: {p.categorySlug || 'Unassigned'}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 font-bold tabular-nums text-slate-700 dark:text-slate-300">
                        {formatUsd(p.price)}
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="mt-4 flex justify-end gap-2.5 border-t border-[#E2E8F0] pt-4 dark:border-[#273449]">
                <button
                  type="button"
                  onClick={() => setAssignCat(null)}
                  className="ssoma-btn-outline !py-2 !text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assigning}
                  className="ssoma-btn-primary !py-2 !text-xs"
                >
                  {assigning ? 'Assigning...' : `Save ${selectedProdIds.size} Assignment(s)`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminApiProductsSection({
  supplierStatus,
  overview,
  products,
  syncPublishNew,
  syncOverwritePrices,
  syncing = false,
  savingSyncSettings = false,
  onSyncPublishChange,
  onSyncOverwriteChange,
  onSyncNow,
  onRefreshSupplierStatus,
  onSaveSyncSettings,
  onOpenSettings,
  onTogglePublish,
  onToggleVisibility,
  onOpenEdit,
  onNavigateHome,
}: {
  supplierStatus: SupplierStatusData | null;
  overview: AdminOverviewData | null;
  products: AdminProductItem[];
  syncPublishNew: boolean;
  syncOverwritePrices: boolean;
  syncing?: boolean;
  savingSyncSettings?: boolean;
  onSyncPublishChange: (v: boolean) => void;
  onSyncOverwriteChange: (v: boolean) => void;
  onSyncNow: () => void;
  onRefreshSupplierStatus?: () => void;
  onSaveSyncSettings?: (patch: {
    ggSomaAutoSyncEnabled: boolean;
    ggSomaSyncIntervalMinutes: number;
    ggSomaPublishNewProducts: boolean;
    ggSomaFetchDetailsOnSync: boolean;
    defaultMarkupPercent: number;
  }) => Promise<void>;
  onOpenSettings: () => void;
  onTogglePublish: (p: AdminProductItem) => void;
  onToggleVisibility?: (p: AdminProductItem, channel: 'website' | 'telegram') => void;
  onOpenEdit: (p: AdminProductItem) => void;
  onNavigateHome: () => void;
}) {
  const [subTab, setSubTab] = useState<'products' | 'settings' | 'sync' | 'logs'>('products');
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [filterMode, setFilterMode] = useState<
    'all' | 'in_stock' | 'missing_image' | 'inactive'
  >('all');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

  const [autoSyncEnabled, setAutoSyncEnabled] = useState(
    supplierStatus?.syncSettings?.autoSyncEnabled ?? true,
  );
  const [syncIntervalMinutes, setSyncIntervalMinutes] = useState(
    String(supplierStatus?.syncSettings?.syncIntervalMinutes ?? 60),
  );
  const [publishNewDefault, setPublishNewDefault] = useState(
    supplierStatus?.syncSettings?.publishNewProducts ?? false,
  );
  const [fetchDetailsDefault, setFetchDetailsDefault] = useState(
    supplierStatus?.syncSettings?.fetchDetailsOnSync ?? true,
  );
  const [defaultMarkup, setDefaultMarkup] = useState(
    String(supplierStatus?.syncSettings?.defaultMarkupPercent ?? 20),
  );

  useEffect(() => {
    if (!supplierStatus?.syncSettings) return;
    setAutoSyncEnabled(supplierStatus.syncSettings.autoSyncEnabled);
    setSyncIntervalMinutes(String(supplierStatus.syncSettings.syncIntervalMinutes));
    setPublishNewDefault(supplierStatus.syncSettings.publishNewProducts);
    setFetchDetailsDefault(supplierStatus.syncSettings.fetchDetailsOnSync);
    setDefaultMarkup(String(supplierStatus.syncSettings.defaultMarkupPercent));
  }, [supplierStatus?.syncSettings]);

  const allSupplierProducts = useMemo(
    () => products.filter((p) => p.source === 'SUPPLIER'),
    [products],
  );

  const providers = useMemo(() => {
    const names = Array.from(
      new Set(allSupplierProducts.map((p) => p.providerName).filter(Boolean)),
    ) as string[];
    return names.sort((a, b) => a.localeCompare(b));
  }, [allSupplierProducts]);

  const supplierProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allSupplierProducts.filter((p) => {
      if (filterMode === 'in_stock' && p.availability === 'OUT_OF_STOCK') return false;
      if (filterMode === 'missing_image' && (p.image || p.localImage || p.imageUrl)) return false;
      if (filterMode === 'inactive' && p.supplierActive !== false) return false;
      if (providerFilter && p.providerName !== providerFilter) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.slug.toLowerCase().includes(q) &&
        !(p.providerName || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allSupplierProducts, filterMode, providerFilter, search]);

  const balanceMinor =
    supplierStatus?.balance?.amountMinor ?? supplierStatus?.supplier.cachedBalance ?? 0;
  const runningSync = supplierStatus?.runningSync ?? null;
  const logs: SupplierSyncLogItem[] = supplierStatus?.recentSyncLogs ?? [];
  const syncProgressPct =
    runningSync && runningSync.detailsTotal > 0
      ? Math.min(100, Math.round((runningSync.detailsFetched / runningSync.detailsTotal) * 100))
      : null;

  async function handleSubmitSettingsForm(e: React.FormEvent) {
    e.preventDefault();
    if (!onSaveSyncSettings) return;
    await onSaveSyncSettings({
      ggSomaAutoSyncEnabled: autoSyncEnabled,
      ggSomaSyncIntervalMinutes: Math.max(5, Math.min(1440, Number(syncIntervalMinutes) || 60)),
      ggSomaPublishNewProducts: publishNewDefault,
      ggSomaFetchDetailsOnSync: fetchDetailsDefault,
      defaultMarkupPercent: Math.max(0, Math.min(500, Number(defaultMarkup) || 20)),
    });
  }

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Catalog' },
          { label: 'GG Soma API Products' },
        ]}
        title="GG Soma Partner Synchronization"
        subtitle="Central supplier sync engine populating the shared SSOMA Website & Telegram Bot database."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {onRefreshSupplierStatus && (
              <button
                type="button"
                onClick={onRefreshSupplierStatus}
                className="ssoma-btn-outline !py-2 !text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Test Connection
              </button>
            )}
            <button
              type="button"
              disabled={!supplierStatus?.configured || syncing}
              onClick={onSyncNow}
              className="ssoma-btn-primary !py-2 !text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing...' : 'Sync Catalog Now'}
            </button>
          </div>
        }
      />

      {/* Supplier Summary Card */}
      <div className="ssoma-dash-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="grid grid-cols-1 items-center gap-4 lg:grid-cols-12">
          <div className="flex items-center gap-3 lg:col-span-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-xs font-extrabold text-[#4F46E5] ring-1 ring-[#4F46E5]/20 dark:bg-[#4F46E5]/20 dark:text-[#818CF8]">
              GG
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-[#0F172A] dark:text-white">
                GG Soma Partner API
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {supplierStatus?.syncSettings?.connectionInfo?.baseUrl ||
                  supplierStatus?.supplier.baseUrl ||
                  'https://ggsoma.store/api/partner/v1'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:col-span-6">
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Purchase balance
              </p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-[#0F172A] dark:text-white">
                {formatUsd(balanceMinor, supplierStatus?.supplier.cachedCurrency ?? 'USD')}
              </p>
              <p className="text-[10px] text-slate-400 dark:text-slate-500">
                Updated: {formatDateTime(supplierStatus?.supplier.cachedBalanceAt)}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Imported catalog
              </p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-[#0F172A] dark:text-white">
                {supplierStatus?.catalogStats?.totalImported ?? allSupplierProducts.length}
              </p>
              <p className="text-[10px] text-slate-400 dark:text-slate-500">
                {supplierStatus?.catalogStats?.withImageCount ?? 0} with images
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Gross sales
              </p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-[#0F172A] dark:text-white">
                {formatUsd(overview?.metrics.grossRevenueMinor ?? 0, 'USD')}
              </p>
              <p className="text-[10px] text-slate-400 dark:text-slate-500">All verified orders</p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Supplier spend
              </p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-[#0F172A] dark:text-white">
                {formatUsd(overview?.metrics.supplierSpendMinor ?? 0, 'USD')}
              </p>
              <p className="text-[10px] text-slate-400 dark:text-slate-500">Partner ledger</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 lg:col-span-2">
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                supplierStatus?.configured
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300'
              }`}
            >
              {supplierStatus?.configured ? 'Connected' : 'Awaiting Key'}
            </span>
          </div>
        </div>
      </div>

      {/* Live Running Detail Enrichment Progress */}
      {(syncing || runningSync?.status === 'RUNNING') && (
        <div className="ssoma-dash-card border-[#4F46E5]/30 bg-[#EEF2FF]/70 p-4 dark:border-[#818CF8]/30 dark:bg-[#4F46E5]/10">
          <div className="flex items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-2 font-semibold text-[#4338CA] dark:text-[#818CF8]">
              <RefreshCw className="h-4 w-4 animate-spin" />
              <span>
                {runningSync
                  ? `Enriching GG Soma product details (${runningSync.detailsFetched}/${runningSync.detailsTotal}) · ${runningSync.syncId}`
                  : 'Synchronizing GG Soma Partner providers & catalog...'}
              </span>
            </div>
            {syncProgressPct !== null && (
              <span className="font-bold tabular-nums text-[#4338CA] dark:text-[#818CF8]">
                {syncProgressPct}%
              </span>
            )}
          </div>
          {syncProgressPct !== null && (
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-indigo-100 dark:bg-indigo-950">
              <div
                className="h-full rounded-full bg-[#4F46E5] transition-all duration-300 dark:bg-[#818CF8]"
                style={{ width: `${syncProgressPct}%` }}
              />
            </div>
          )}
        </div>
      )}

      <UnderlineTabs
        tabs={[
          { id: 'products', label: 'Synced Products', count: allSupplierProducts.length },
          { id: 'settings', label: 'Connection & Settings' },
          { id: 'sync', label: 'Manual Sync' },
          { id: 'logs', label: 'Sync Logs', count: logs.length },
        ]}
        activeId={subTab}
        onChange={(id) => setSubTab(id as typeof subTab)}
      />

      {subTab === 'products' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'all', label: 'All imported', count: allSupplierProducts.length },
              {
                id: 'in_stock',
                label: 'In stock',
                count: allSupplierProducts.filter((p) => p.availability !== 'OUT_OF_STOCK').length,
              },
              {
                id: 'missing_image',
                label: 'Needs image upload',
                count: allSupplierProducts.filter((p) => !p.image && !p.localImage && !p.imageUrl)
                  .length,
              },
              {
                id: 'inactive',
                label: 'Removed upstream',
                count: allSupplierProducts.filter((p) => p.supplierActive === false).length,
              },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFilterMode(pill.id as typeof filterMode)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  filterMode === pill.id
                    ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA] dark:border-[#818CF8] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]'
                    : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F1F5F9] dark:border-[#273449] dark:bg-[#111827] dark:text-[#94A3B8]'
                }`}
              >
                <span>{pill.label}</span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  {pill.count}
                </span>
              </button>
            ))}
          </div>

          <FilterToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search synced supplier products or providers..."
            selects={[
              {
                id: 'provider-filter',
                label: 'Provider',
                value: providerFilter,
                onChange: setProviderFilter,
                options: [
                  { value: '', label: 'All providers' },
                  ...providers.map((name) => ({ value: name, label: name })),
                ],
              },
            ]}
            resultSummary={`${supplierProducts.length} synced item(s)`}
          />

          {supplierProducts.length === 0 ? (
            <EmptyStateCard
              icon={Layers}
              title="No matching GG Soma products"
              description="Run synchronization with your configured GG Soma Partner API key or clear active search filters."
              action={
                <button
                  type="button"
                  disabled={!supplierStatus?.configured || syncing}
                  onClick={onSyncNow}
                  className="ssoma-btn-primary !py-2 !text-xs"
                >
                  <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                  Synchronize GG Soma Catalog
                </button>
              }
            />
          ) : (
            <div className="ssoma-dash-card overflow-hidden">
              {/* Mobile Synced Supplier Product Cards */}
              <div className="divide-y divide-[#E2E8F0] dark:divide-[#273449] md:hidden">
                {supplierProducts.map((p) => {
                  const durLabel = formatDurationDays(p.durationDays);
                  return (
                    <div key={p.id} className="space-y-3 p-4 text-xs">
                      <div className="flex items-start gap-3">
                        <ProductThumbnail image={p.image} name={p.name} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="truncate text-sm font-semibold text-[#0F172A] dark:text-slate-100">
                              {p.name}
                            </p>
                            <button
                              type="button"
                              onClick={() => onTogglePublish(p)}
                              className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                                p.isPublished
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {p.isPublished ? 'Active' : 'Paused'}
                            </button>
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {p.providerName} &middot; {durLabel || 'Digital'}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-[#273449] dark:bg-[#0B1120]">
                        <div>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">Cost</p>
                          <p className="font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                            {formatUsd(p.supplierPrice ?? p.supplierCost)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">Price</p>
                          <p className="font-bold tabular-nums text-[#0F172A] dark:text-white">
                            {formatUsd(p.price)}
                          </p>
                          <p className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                            +{formatUsd(p.profitMarginMinor)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">Stock</p>
                          <p
                            className={`font-semibold ${
                              p.availability === 'OUT_OF_STOCK' || p.supplierActive === false
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {p.availability}
                            {p.stockCount !== undefined ? ` (${p.stockCount})` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <ChannelVisibilityPills
                          product={p}
                          onToggleVisibility={onToggleVisibility}
                        />
                        <button
                          type="button"
                          onClick={() => onOpenEdit(p)}
                          className="inline-flex h-9 items-center rounded-xl border border-[#E2E8F0] px-3 text-xs font-semibold text-[#4F46E5] hover:bg-[#EEF2FF] dark:border-[#273449] dark:text-[#818CF8]"
                        >
                          Edit / Image
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Synced Supplier Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9]/80 text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                  <tr>
                    <th className="px-5 py-3">Product &amp; Provider</th>
                    <th className="px-4 py-3">Source Cost</th>
                    <th className="px-4 py-3">Selling Price</th>
                    <th className="px-4 py-3">Stock &amp; Plan</th>
                    <th className="px-4 py-3">Channels</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                  {supplierProducts.map((p) => {
                    const durLabel = formatDurationDays(p.durationDays);
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3">
                            <ProductThumbnail image={p.image} name={p.name} />
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-[#0F172A] dark:text-slate-100">
                                {p.name}
                              </p>
                              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {p.providerName} &middot; Ref:{' '}
                                {p.supplierRef?.productSlug || p.externalProductId || p.slug}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5 tabular-nums text-slate-500 dark:text-slate-400">
                          {formatUsd(p.supplierPrice ?? p.supplierCost)}
                        </td>
                        <td className="px-4 py-3.5 tabular-nums">
                          <div className="flex items-center gap-1 font-bold text-[#0F172A] dark:text-white">
                            <span>{formatUsd(p.price)}</span>
                            {p.manualOverrides?.price && (
                              <Lock
                                className="h-3 w-3 text-[#4F46E5] dark:text-[#818CF8]"
                                aria-label="Custom selling price protected"
                              />
                            )}
                          </div>
                          <p className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                            +{formatUsd(p.profitMarginMinor)} margin
                          </p>
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                              p.availability === 'OUT_OF_STOCK' || p.supplierActive === false
                                ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                            }`}
                          >
                            {p.availability}
                            {p.stockCount !== undefined ? ` (${p.stockCount})` : ''}
                          </span>
                          <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                            {durLabel || 'Digital'}
                            {p.warrantyEnabled ? ' · Warranty' : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3.5">
                          <ChannelVisibilityPills
                            product={p}
                            onToggleVisibility={onToggleVisibility}
                          />
                        </td>
                        <td className="px-4 py-3.5">
                          <button
                            type="button"
                            onClick={() => onTogglePublish(p)}
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                              p.isPublished
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {p.isPublished ? 'Active' : 'Paused'}
                          </button>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => onOpenEdit(p)}
                            className="rounded-lg border border-[#E2E8F0] px-2.5 py-1 text-[11px] font-semibold text-[#4F46E5] hover:border-[#4F46E5]/40 hover:bg-[#EEF2FF] dark:border-[#273449] dark:text-[#818CF8]"
                          >
                            Edit / Image
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'settings' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <PulseStatCard
              label="Health Probe"
              value={supplierStatus?.supplier.lastHealthStatus || 'UNKNOWN'}
              sublabel={`Checked ${formatDateTime(supplierStatus?.supplier.lastHealthAt)}`}
              accent="emerald"
              icon={Activity}
            />
            <PulseStatCard
              label="Rate Limits"
              value="60 / 10 min"
              sublabel="60 req/min general · 10 req/min orders"
              accent="sky"
              icon={CheckCircle2}
            />
            <PulseStatCard
              label="Wallet Reserve"
              value={formatUsd(balanceMinor, supplierStatus?.supplier.cachedCurrency ?? 'USD')}
              sublabel="Checked before partner order dispatch"
              accent="purple"
              icon={Wallet}
            />
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Read-only server-side security notice */}
            <div className="ssoma-dash-card space-y-4 p-5 lg:col-span-5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Partner API Connection
                </h3>
              </div>
              <dl className="space-y-2.5 text-xs">
                <div className="flex justify-between gap-2 border-b border-[#E2E8F0]/70 pb-2 dark:border-[#273449]">
                  <dt className="text-slate-500 dark:text-slate-400">Base Endpoint</dt>
                  <dd className="font-mono text-[11px] font-semibold text-[#0F172A] dark:text-slate-100">
                    {supplierStatus?.syncSettings?.connectionInfo?.baseUrl ||
                      'https://ggsoma.store/api/partner/v1'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2 border-b border-[#E2E8F0]/70 pb-2 dark:border-[#273449]">
                  <dt className="text-slate-500 dark:text-slate-400">Authentication</dt>
                  <dd className="font-semibold text-[#0F172A] dark:text-slate-100">
                    {supplierStatus?.syncSettings?.connectionInfo?.authMode ||
                      'Bearer Token (backend/.env)'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2 border-b border-[#E2E8F0]/70 pb-2 dark:border-[#273449]">
                  <dt className="text-slate-500 dark:text-slate-400">API Key Status</dt>
                  <dd className="font-semibold text-emerald-600 dark:text-emerald-400">
                    {supplierStatus?.configured
                      ? 'Configured server-side (masked)'
                      : 'Missing GG_SOMA_API_KEY in backend/.env'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400">Last Sync</dt>
                  <dd className="text-[#0F172A] dark:text-slate-100">
                    {formatDateTime(supplierStatus?.supplier.lastSyncAt)} (
                    {supplierStatus?.supplier.lastSyncStatus || 'IDLE'})
                  </dd>
                </div>
              </dl>
              <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600 dark:border-[#273449] dark:bg-[#0B1120] dark:text-slate-400">
                API keys never leave the Node.js backend or get stored in MongoDB. Update{' '}
                <code>GG_SOMA_API_KEY</code> inside server environment configuration when rotating credentials.
              </p>
              <button
                type="button"
                onClick={onOpenSettings}
                className="ssoma-btn-outline w-full !py-2 !text-xs"
              >
                Open General Store Settings
              </button>
            </div>

            {/* Editable Sync Schedule & Markup Settings */}
            <form
              onSubmit={(e) => void handleSubmitSettingsForm(e)}
              className="ssoma-dash-card space-y-4 p-5 lg:col-span-7"
            >
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                Automatic Synchronization &amp; Pricing
              </h3>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="ssoma-label">Sync Interval (Minutes)</label>
                  <input
                    type="number"
                    min="5"
                    max="1440"
                    value={syncIntervalMinutes}
                    onChange={(e) => setSyncIntervalMinutes(e.target.value)}
                    className="ssoma-input"
                  />
                  <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                    Between 5 and 1,440 minutes (24h).
                  </p>
                </div>
                <div>
                  <label className="ssoma-label">Default Markup Percentage (%)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="500"
                    value={defaultMarkup}
                    onChange={(e) => setDefaultMarkup(e.target.value)}
                    className="ssoma-input"
                  />
                  <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                    Applied to new imports and unlocked supplier prices.
                  </p>
                </div>
              </div>

              <div className="space-y-2.5 pt-1 text-xs text-slate-700 dark:text-slate-300">
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={autoSyncEnabled}
                    onChange={(e) => setAutoSyncEnabled(e.target.checked)}
                    className="rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5]"
                  />
                  Enable automatic background catalog synchronization
                </label>
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={publishNewDefault}
                    onChange={(e) => setPublishNewDefault(e.target.checked)}
                    className="rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5]"
                  />
                  Automatically publish newly detected GG Soma products on initial/scheduled syncs
                </label>
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={fetchDetailsDefault}
                    onChange={(e) => setFetchDetailsDefault(e.target.checked)}
                    className="rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5]"
                  />
                  Fetch full HTML descriptions and instructions via{' '}
                  <code>/catalog/products/:ref</code>
                </label>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={savingSyncSettings || !onSaveSyncSettings}
                  className="ssoma-btn-primary !py-2 !text-xs"
                >
                  {savingSyncSettings ? 'Saving Settings...' : 'Save Sync Settings'}
                </button>
              </div>
            </form>
          </div>

          {supplierStatus?.usage && (
            <div className="ssoma-dash-card p-5">
              <p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Live Partner API Usage Telemetry
              </p>
              <pre className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-4 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-300">
                {JSON.stringify(supplierStatus.usage, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}

      {subTab === 'sync' && (
        <div className="ssoma-dash-card space-y-5 p-6">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Manual Catalog Synchronization
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Pulls upstream providers, products, wholesale prices, stock counts, duration/warranty metadata, bulk pricing tiers, and HTML descriptions into SSoma&apos;s central catalog.
            </p>
          </div>

          <div className="rounded-xl border border-indigo-200 bg-[#EEF2FF]/70 p-3.5 text-xs text-[#4338CA] dark:border-indigo-800/50 dark:bg-[#4F46E5]/10 dark:text-indigo-200">
            <strong>Override Protection Active:</strong> Manually edited product names, HTML descriptions, delivery instructions, uploaded/custom images, and selling prices remain locked across every sync unless explicitly reset inside the product editor.
          </div>

          <div className="space-y-3 text-xs text-slate-700 dark:text-slate-300">
            <label className="flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={syncPublishNew}
                onChange={(e) => onSyncPublishChange(e.target.checked)}
                className="rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5] dark:border-[#273449]"
              />
              Publish newly discovered products immediately to Website &amp; Telegram Bot
            </label>
            <label className="flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={syncOverwritePrices}
                onChange={(e) => onSyncOverwriteChange(e.target.checked)}
                className="rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5] dark:border-[#273449]"
              />
              Recalculate unlocked selling prices using default markup % (never overrides manually locked prices)
            </label>
          </div>

          <button
            type="button"
            disabled={!supplierStatus?.configured || syncing}
            onClick={onSyncNow}
            className="ssoma-btn-primary !py-2.5 !text-xs"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Synchronizing Catalog...' : 'Synchronize GG Soma Partner Catalog'}
          </button>
        </div>
      )}

      {subTab === 'logs' && (
        <div className="space-y-4">
          {logs.length === 0 ? (
            <EmptyStateCard
              icon={Clock}
              title="No synchronization logs recorded yet"
              description="Run your first GG Soma synchronization to inspect detailed import counts, updates, and errors."
            />
          ) : (
            <div className="ssoma-dash-card overflow-hidden">
              {/* Mobile Sync Log Cards */}
              <div className="divide-y divide-[#E2E8F0] dark:divide-[#273449] md:hidden">
                {logs.map((log) => {
                  const isExpanded = expandedLogId === log.syncId;
                  return (
                    <div
                      key={log._id || log.syncId}
                      onClick={() => setExpandedLogId(isExpanded ? null : log.syncId)}
                      className="cursor-pointer space-y-2 p-4 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-mono text-[11px] font-semibold text-[#0F172A] dark:text-slate-100">
                            {log.syncId}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            {formatDateTime(log.startedAt)} · {log.trigger}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                            log.status === 'COMPLETED'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : log.status === 'RUNNING'
                                ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800/70 dark:bg-indigo-950/60 dark:text-indigo-300'
                                : log.status === 'PARTIAL'
                                  ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300'
                                  : 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300'
                          }`}
                        >
                          {log.status}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                        <span>
                          {log.providersFound} prov · {log.productsFetched} prod
                        </span>
                        <span className="tabular-nums">
                          <span className="text-emerald-600 dark:text-emerald-400">+{log.createdCount}</span> /{' '}
                          <span className="text-indigo-600 dark:text-indigo-400">{log.updatedCount} upd</span>
                          {log.durationMs ? ` · ${(log.durationMs / 1000).toFixed(1)}s` : ''}
                        </span>
                      </div>
                      {isExpanded && log.errorMessage && (
                        <p className="rounded-lg bg-red-50 p-2 text-[11px] font-medium text-red-600 dark:bg-red-950/40 dark:text-red-300">
                          {log.errorMessage}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Sync Logs Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9]/80 text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                    <tr>
                      <th className="px-5 py-3">Sync Run</th>
                      <th className="px-4 py-3">Trigger &amp; Status</th>
                      <th className="px-4 py-3">Catalog Scan</th>
                      <th className="px-4 py-3">Changes</th>
                      <th className="px-4 py-3">Details Enriched</th>
                      <th className="px-5 py-3 text-right">Duration</th>
                    </tr>
                  </thead>
                <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                  {logs.map((log) => {
                    const isExpanded = expandedLogId === log.syncId;
                    return (
                      <React.Fragment key={log._id || log.syncId}>
                        <tr
                          onClick={() => setExpandedLogId(isExpanded ? null : log.syncId)}
                          className="cursor-pointer hover:bg-slate-50/80 dark:hover:bg-slate-800/50"
                        >
                          <td className="px-5 py-3.5">
                            <p className="font-mono text-[11px] font-semibold text-[#0F172A] dark:text-slate-100">
                              {log.syncId}
                            </p>
                            <p className="text-[10px] text-slate-500 dark:text-slate-400">
                              {formatDateTime(log.startedAt)} · {log.triggeredBy}
                            </p>
                          </td>
                          <td className="px-4 py-3.5">
                            <span
                              className={`mr-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                log.status === 'COMPLETED'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : log.status === 'RUNNING'
                                    ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800/70 dark:bg-indigo-950/60 dark:text-indigo-300'
                                    : log.status === 'PARTIAL'
                                      ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300'
                                      : 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300'
                              }`}
                            >
                              {log.status}
                            </span>
                            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                              {log.trigger}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 tabular-nums text-slate-600 dark:text-slate-300">
                            {log.providersFound} providers · {log.productsFetched} products
                          </td>
                          <td className="px-4 py-3.5 tabular-nums">
                            <span className="text-emerald-600 dark:text-emerald-400">
                              +{log.createdCount}
                            </span>{' '}
                            / <span className="text-indigo-600 dark:text-indigo-400">{log.updatedCount} upd</span>
                            {log.deactivatedCount > 0 && (
                              <span className="text-red-500"> / -{log.deactivatedCount} off</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 tabular-nums text-slate-500 dark:text-slate-400">
                            {log.detailsFetched}/{log.detailsTotal}
                            {log.errorCount > 0 && (
                              <span className="ml-1 text-red-500">({log.errorCount} err)</span>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                            {log.durationMs ? `${(log.durationMs / 1000).toFixed(1)}s` : '—'}
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="bg-slate-50/70 dark:bg-[#0B1120]">
                            <td colSpan={6} className="px-5 py-3 text-[11px]">
                              {log.errorMessage && (
                                <p className="mb-2 font-semibold text-red-600 dark:text-red-400">
                                  Error: {log.errorMessage}
                                </p>
                              )}
                              {log.sampleChanges && log.sampleChanges.length > 0 ? (
                                <div className="space-y-1">
                                  <p className="font-semibold text-slate-600 dark:text-slate-300">
                                    Recorded changes (sample):
                                  </p>
                                  {log.sampleChanges.map((ch, idx) => (
                                    <p key={idx} className="text-slate-500 dark:text-slate-400">
                                      <span className="font-mono font-semibold text-[#0F172A] dark:text-slate-200">
                                        [{ch.action}]
                                      </span>{' '}
                                      {ch.name || ch.slug}: {ch.detail}
                                    </p>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-slate-500 dark:text-slate-400">
                                  No item-level anomalies logged for this sync run.
                                </p>
                              )}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AdminInventorySection({
  products,
  onAppendStock,
  onOpenNewProduct,
  onNavigateHome,
}: {
  products: AdminProductItem[];
  onAppendStock: (productId: string, stockLines: string) => Promise<void>;
  onOpenNewProduct: () => void;
  onNavigateHome: () => void;
}) {
  const manualProducts = useMemo(
    () => products.filter((p) => p.source === 'MANUAL'),
    [products],
  );
  const [selectedId, setSelectedId] = useState<string>(manualProducts[0]?.id ?? '');
  const [stockLines, setStockLines] = useState('');
  const [saving, setSaving] = useState(false);

  const activeProduct =
    manualProducts.find((p) => p.id === selectedId) ?? manualProducts[0] ?? null;

  async function handleSubmitStock(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProduct || !stockLines.trim()) return;
    setSaving(true);
    try {
      await onAppendStock(activeProduct.id, stockLines);
      setStockLines('');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Inventory' },
        ]}
        title="Inventory"
        subtitle="Manage AES-256-GCM encrypted digital stock units for instant-delivery manual products."
        actions={
          <button type="button" onClick={onOpenNewProduct} className="ssoma-btn-primary !py-2 !text-xs">
            <Plus className="h-4 w-4" />
            New Manual Product
          </button>
        }
      />

      {manualProducts.length === 0 ? (
        <EmptyStateCard
          icon={PackageCheck}
          title="No manual-fulfillment products yet"
          description="Create a MANUAL source product to store encrypted coupon codes, activation links, or ready accounts."
          action={
            <button type="button" onClick={onOpenNewProduct} className="ssoma-btn-primary !py-2 !text-xs">
              Create Manual Product
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <div className="ssoma-dash-card p-5">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Select Product Vault
              </p>
              <select
                value={activeProduct?.id ?? ''}
                onChange={(e) => setSelectedId(e.target.value)}
                className="ssoma-input"
              >
                {manualProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.manualStockCount} units ready)
                  </option>
                ))}
              </select>

              {activeProduct && (
                <div className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-700 dark:bg-[#0B1120]">
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">
                      Available Encrypted Units
                    </span>
                    <span className="font-extrabold tabular-nums text-[#4F46E5] dark:text-[#818CF8]">
                      {activeProduct.manualStockCount}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Delivery Format</span>
                    <span className="font-semibold text-[#0F172A] dark:text-slate-100">
                      {activeProduct.deliveryType}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Catalog Availability</span>
                    <span className="font-semibold text-[#0F172A] dark:text-slate-100">
                      {activeProduct.availability}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <form
            onSubmit={handleSubmitStock}
            className="ssoma-dash-card space-y-4 p-5 lg:col-span-7"
          >
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                Append Encrypted Stock Units
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Paste one voucher code, activation URL, or account credential per line. Stored units remain encrypted and unreadable in listings.
              </p>
            </div>
            <textarea
              required
              rows={6}
              value={stockLines}
              onChange={(e) => setStockLines(e.target.value)}
              placeholder={'CODE-XXXX-1111\nCODE-XXXX-2222\nhttps://activate.partner.example/token'}
              className="ssoma-input font-mono text-xs"
            />
            <button
              type="submit"
              disabled={saving || !stockLines.trim()}
              className="ssoma-btn-primary !py-2 !text-xs"
            >
              <Plus className="h-4 w-4" />
              {saving ? 'Encrypting & Appending...' : 'Add Units to Vault'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
