'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ChevronRight,
  Layers,
  PackageOpen,
  RefreshCw,
} from 'lucide-react';
import {
  apiFetch,
  type Paged,
  type PublicCategory,
  type PublicProduct,
} from '@/lib/api';
import {
  formatSearchErrorMessage,
  getCachedSearchResult,
  isRequestAbortedError,
  setCachedSearchResult,
} from '@/lib/catalogSearchCache';
import { resolveMediaUrl } from '@/lib/sanitizeHtml';
import { normalizeStorefrontCategories } from '@/lib/storefrontCategories';
import { ProductCard } from '@/components/catalog/ProductCard';
import { ProductGridSkeleton } from '@/components/catalog/ProductGridSkeleton';

interface CategoriesBrowseViewProps {
  categories: PublicCategory[];
  initialCategorySlug?: string;
}

export function CategoriesBrowseView({
  categories,
  initialCategorySlug = '',
}: CategoriesBrowseViewProps) {
  const cleanCategories = React.useMemo(
    () => normalizeStorefrontCategories(categories, { hideEmptyWhenPopulated: true }),
    [categories],
  );
  const [selectedSlug, setSelectedSlug] = useState(initialCategorySlug);
  const [sort, setSort] = useState('');
  const [deliveryType, setDeliveryType] = useState('');
  const [products, setProducts] = useState<Paged<PublicProduct> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  const activeCategory =
    cleanCategories.find((c) => c.slug === selectedSlug) ??
    categories.find((c) => c.slug === selectedSlug) ??
    null;

  const loadCategoryProducts = useCallback(
    async (forceRefresh = false) => {
      abortControllerRef.current?.abort();
      if (!selectedSlug) {
        requestSeqRef.current += 1;
        setProducts(null);
        setError(null);
        setLoading(false);
        return;
      }

      const qs = new URLSearchParams({
        category: selectedSlug,
        page: '1',
        limit: '24',
      });
      if (sort) qs.set('sort', sort);
      if (deliveryType) qs.set('deliveryType', deliveryType);
      const path = `/catalog/products?${qs.toString()}`;

      if (!forceRefresh) {
        const cached = getCachedSearchResult(path);
        if (cached) {
          requestSeqRef.current += 1;
          setProducts(cached);
          setError(null);
          setLoading(false);
          return;
        }
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      const reqId = ++requestSeqRef.current;

      setLoading(true);
      setError(null);
      try {
        const data = await apiFetch<Paged<PublicProduct>>(path, {
          cache: 'no-store',
          signal: controller.signal,
          timeoutMs: 15000,
        });
        if (reqId !== requestSeqRef.current) return;
        setCachedSearchResult(path, data);
        setProducts(data);
      } catch (err) {
        if (reqId !== requestSeqRef.current || isRequestAbortedError(err)) {
          return;
        }
        setError(formatSearchErrorMessage(err));
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [selectedSlug, sort, deliveryType],
  );

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    void loadCategoryProducts();
  }, [loadCategoryProducts]);

  return (
    <div className="ssoma-container py-5 md:py-8">
      {!selectedSlug ? (
        <>
          <div className="mb-6">
            <h1 className="font-display text-xl font-extrabold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] sm:text-2xl">
              Categories
            </h1>
            <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8] sm:text-sm">
              Choose a category to explore live digital subscriptions, tools, and instant passes.
            </p>
          </div>

          {cleanCategories.length > 0 ? (
            <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
              {cleanCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setSelectedSlug(cat.slug);
                    setSort('');
                    setDeliveryType('');
                  }}
                  className="group flex flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left shadow-xs transition-all active:scale-[0.98] hover:-translate-y-0.5 hover:border-[#4F46E5]/45 hover:shadow-elevated dark:border-[#273449] dark:bg-[#111827] dark:hover:border-[#818CF8]/55 sm:p-5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl bg-[#EEF2FF] p-1 text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                        {cat.image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={resolveMediaUrl(cat.image)}
                            alt={cat.name}
                            loading="lazy"
                            className="h-full w-full object-contain"
                          />
                        ) : (
                          <Layers className="h-5 w-5" />
                        )}
                      </span>
                      <span className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                        {cat.productCount}
                      </span>
                    </div>

                    <h2 className="mt-3.5 line-clamp-2 font-display text-sm font-bold text-[#0F172A] group-hover:text-[#4F46E5] dark:text-[#F8FAFC] dark:group-hover:text-[#818CF8] sm:text-base">
                      {cat.name}
                    </h2>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#64748B] dark:text-[#94A3B8] sm:text-xs">
                      {cat.description || `Explore ${cat.name} digital products.`}
                    </p>
                  </div>

                  <div className="mt-3.5 flex items-center justify-between text-[11px] font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                    <span>Browse</span>
                    <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center dark:border-[#273449] dark:bg-[#111827]">
              <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">
                No categories published yet. Categories appear automatically once created in Admin
                Dashboard or synced from suppliers.
              </p>
            </div>
          )}
        </>
      ) : (
        <div className="space-y-5">
          {/* Selected Category Header + Back + Controls */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setSelectedSlug('')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                All Categories
              </button>
              <h1 className="font-display text-xl font-extrabold text-[#0F172A] dark:text-[#F8FAFC] sm:text-2xl">
                {activeCategory?.name || selectedSlug}
              </h1>
              {activeCategory?.description && (
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  {activeCategory.description}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter delivery"
                value={deliveryType}
                onChange={(e) => setDeliveryType(e.target.value)}
                className="h-9 rounded-[10px] border border-[#E2E8F0] bg-white px-3 text-[13px] font-medium text-[#0F172A] outline-none transition-colors hover:border-[#CBD5E1] focus:border-[#4F46E5] dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC]"
              >
                <option value="">All delivery</option>
                <option value="READY_ACCOUNT">Ready Account</option>
                <option value="LINK">Direct Link</option>
                <option value="COUPON">Voucher / Code</option>
              </select>

              <select
                aria-label="Sort category products"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
                className="h-9 rounded-[10px] border border-[#E2E8F0] bg-white px-3 text-[13px] font-medium text-[#0F172A] outline-none transition-colors hover:border-[#CBD5E1] focus:border-[#4F46E5] dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC]"
              >
                <option value="">Default order</option>
                <option value="popular">Popular</option>
                <option value="price_asc">Price: Low to High</option>
                <option value="price_desc">Price: High to Low</option>
                <option value="newest">Newest</option>
              </select>
            </div>
          </div>

          {error && (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {error}
              </span>
              <button
                type="button"
                onClick={() => void loadCategoryProducts(true)}
                className="inline-flex items-center gap-1 rounded-xl bg-red-600 px-3 py-1.5 font-semibold text-white"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </button>
            </div>
          )}

          {loading ? (
            <ProductGridSkeleton count={6} />
          ) : products && products.items.length > 0 ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 sm:gap-5">
              {products.items.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white px-6 py-12 text-center dark:border-[#273449] dark:bg-[#111827]">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                <PackageOpen className="h-6 w-6" />
              </div>
              <h2 className="mt-4 font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                No available items in this category
              </h2>
              <p className="mt-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                Check back shortly or browse other categories.
              </p>
              <button
                type="button"
                onClick={() => setSelectedSlug('')}
                className="ssoma-btn-primary mt-5 !py-2 !text-xs"
              >
                Back to All Categories
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
