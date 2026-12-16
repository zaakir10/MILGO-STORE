'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Code2,
  LayoutGrid,
  PackageOpen,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  apiFetch,
  type Paged,
  type PublicCategory,
  type PublicProduct,
} from '@/lib/api';
import { resolveMediaUrl } from '@/lib/sanitizeHtml';
import { normalizeStorefrontCategories } from '@/lib/storefrontCategories';
import {
  formatSearchErrorMessage,
  getCachedSearchResult,
  isRequestAbortedError,
  setCachedSearchResult,
} from '@/lib/catalogSearchCache';
import { ProductCard } from '@/components/catalog/ProductCard';
import { ProductGridSkeleton } from '@/components/catalog/ProductGridSkeleton';
import { useStoreSearch } from '@/components/providers/StoreSearchProvider';

export interface RecentlyViewedItem {
  slug: string;
  name: string;
  price: number;
  currency: string;
  image?: string;
  providerName?: string | null;
}

const RECENT_VIEWED_KEY = 'ssoma_recent_products_v1';

const CATEGORY_DOT_COLORS = [
  'bg-indigo-500/20 text-[#4F46E5] dark:text-[#A5B4FC]',
  'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300',
  'bg-sky-500/20 text-sky-600 dark:text-sky-300',
  'bg-amber-500/20 text-amber-600 dark:text-amber-300',
  'bg-violet-500/20 text-violet-600 dark:text-violet-300',
  'bg-rose-500/20 text-rose-600 dark:text-rose-300',
];

function catBadgeColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return CATEGORY_DOT_COLORS[hash % CATEGORY_DOT_COLORS.length];
}

export function recordRecentlyViewedProduct(item: RecentlyViewedItem) {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(RECENT_VIEWED_KEY);
    const parsed: RecentlyViewedItem[] = raw ? (JSON.parse(raw) as RecentlyViewedItem[]) : [];
    const deduped = [item, ...parsed.filter((p) => p.slug !== item.slug)].slice(0, 6);
    window.localStorage.setItem(RECENT_VIEWED_KEY, JSON.stringify(deduped));
  } catch {
    // Ignore storage quota errors
  }
}

interface StorefrontViewProps {
  initialCatalog: Paged<PublicProduct>;
  categories: PublicCategory[];
  featuredProducts: PublicProduct[];
  botUsername?: string;
  initialCategory?: string;
  initialSearch?: string;
  initialDeliveryType?: string;
  initialSort?: string;
  initialOffersOnly?: boolean;
  initialPage?: number;
}

export function StorefrontView({
  initialCatalog,
  categories,
  featuredProducts,
  initialCategory = '',
  initialSearch = '',
  initialDeliveryType = '',
  initialSort = '',
  initialOffersOnly = false,
  initialPage = 1,
}: StorefrontViewProps) {
  const cleanCategories = useMemo(
    () => normalizeStorefrontCategories(categories, { hideEmptyWhenPopulated: true }),
    [categories],
  );
  const {
    searchQuery,
    setSearchQuery,
    setIsSearching,
    submitPulse,
  } = useStoreSearch();

  const [catalog, setCatalog] = useState<Paged<PublicProduct>>(initialCatalog);
  const [selectedCategory, setSelectedCategory] = useState(initialCategory);
  const [appliedSearch, setAppliedSearch] = useState(initialSearch);
  const [deliveryType, setDeliveryType] = useState(initialDeliveryType);
  const [sort, setSort] = useState(initialSort);
  const [offersOnly, setOffersOnly] = useState(initialOffersOnly);
  const [page, setPage] = useState(initialPage);
  const [loading, setLoading] = useState(false);
  const [showGridSkeleton, setShowGridSkeleton] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recentlyViewed, setRecentlyViewed] = useState<RecentlyViewedItem[]>([]);

  const catalogTopRef = useRef<HTMLDivElement>(null);
  const catRailRef = useRef<HTMLDivElement>(null);
  const isFirstRender = useRef(true);
  const syncingInitialRef = useRef(true);
  const prevSubmitPulse = useRef(submitPulse);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  // Sync SSR ?search= parameter into header search bar cleanly without triggering a duplicate fetch
  useEffect(() => {
    syncingInitialRef.current = true;
    setSearchQuery(initialSearch);
    setAppliedSearch(initialSearch);
    setIsSearching(false);
  }, [initialSearch, setSearchQuery, setIsSearching]);

  const trimmedSearchQuery = searchQuery.trim();
  const trimmedAppliedSearch = appliedSearch.trim();
  const isWaitingDebounce = trimmedSearchQuery !== trimmedAppliedSearch;

  useEffect(() => {
    setIsSearching(loading || isWaitingDebounce);
  }, [loading, isWaitingDebounce, setIsSearching]);

  useEffect(() => {
    return () => {
      setIsSearching(false);
    };
  }, [setIsSearching]);

  // Debounced live search when typing in the single header search bar
  useEffect(() => {
    if (syncingInitialRef.current) {
      syncingInitialRef.current = false;
      if (trimmedSearchQuery === initialSearch.trim()) return;
    }
    if (!isWaitingDebounce) {
      return;
    }
    const timer = window.setTimeout(() => {
      setAppliedSearch(trimmedSearchQuery);
      setPage(1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [trimmedSearchQuery, isWaitingDebounce, initialSearch]);

  // Immediate search when user submits form (Enter) or taps Clear in header
  useEffect(() => {
    if (submitPulse === prevSubmitPulse.current) return;
    prevSubmitPulse.current = submitPulse;
    setAppliedSearch(trimmedSearchQuery);
    setPage(1);
    if (trimmedSearchQuery) {
      catalogTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [submitPulse, trimmedSearchQuery]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(RECENT_VIEWED_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as RecentlyViewedItem[];
        if (Array.isArray(parsed)) setRecentlyViewed(parsed.slice(0, 4));
      }
    } catch {
      // Ignore invalid local storage
    }
  }, []);

  const fetchProducts = useCallback(
    async (opts: {
      cat: string;
      search: string;
      delivery: string;
      sortVal: string;
      offers: boolean;
      pageNum: number;
      forceRefresh?: boolean;
    }) => {
      const qs = new URLSearchParams({
        page: String(opts.pageNum),
        limit: '12',
      });
      if (opts.cat) qs.set('category', opts.cat);
      if (opts.search.trim()) qs.set('search', opts.search.trim());
      if (opts.delivery) qs.set('deliveryType', opts.delivery);
      if (opts.sortVal) qs.set('sort', opts.sortVal);
      if (opts.offers) qs.set('offers', 'true');
      const path = `/catalog/products?${qs.toString()}`;

      abortControllerRef.current?.abort();

      if (!opts.forceRefresh) {
        const cached = getCachedSearchResult(path);
        if (cached) {
          requestSeqRef.current += 1;
          setCatalog(cached);
          setError(null);
          setLoading(false);
          setShowGridSkeleton(false);
          return;
        }
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      const reqId = ++requestSeqRef.current;

      setLoading(true);
      setError(null);

      // Avoid jarring layout flicker on sub-180ms fast searches
      const skeletonTimer = window.setTimeout(() => {
        if (reqId === requestSeqRef.current) {
          setShowGridSkeleton(true);
        }
      }, 180);

      try {
        const res = await apiFetch<Paged<PublicProduct>>(path, {
          cache: 'no-store',
          signal: controller.signal,
          timeoutMs: 15000,
        });
        if (reqId !== requestSeqRef.current) return;
        setCachedSearchResult(path, res);
        setCatalog(res);
      } catch (err) {
        if (reqId !== requestSeqRef.current || isRequestAbortedError(err)) {
          return;
        }
        setError(formatSearchErrorMessage(err));
      } finally {
        window.clearTimeout(skeletonTimer);
        if (reqId === requestSeqRef.current) {
          setLoading(false);
          setShowGridSkeleton(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    void fetchProducts({
      cat: selectedCategory,
      search: appliedSearch,
      delivery: deliveryType,
      sortVal: sort,
      offers: offersOnly,
      pageNum: page,
    });
  }, [selectedCategory, appliedSearch, deliveryType, sort, offersOnly, page, fetchProducts]);

  function handleSelectCategory(slug: string) {
    setSelectedCategory(slug);
    setPage(1);
  }

  function handleResetFilters() {
    setSelectedCategory('');
    setSearchQuery('');
    setAppliedSearch('');
    setIsSearching(false);
    setDeliveryType('');
    setSort('');
    setOffersOnly(false);
    setPage(1);
  }

  function scrollCategories(dir: -1 | 1) {
    catRailRef.current?.scrollBy({ left: dir * 240, behavior: 'smooth' });
  }

  const hasDiscountedProducts = useMemo(
    () =>
      initialCatalog.items.some((p) => Boolean(p.compareAtPrice && p.compareAtPrice > p.price)),
    [initialCatalog.items],
  );

  function handleExploreDeals() {
    if (hasDiscountedProducts) {
      setOffersOnly(true);
      setSelectedCategory('');
      setPage(1);
    } else {
      setSort('popular');
      setPage(1);
    }
    catalogTopRef.current?.scrollIntoView({ behavior: 'smooth' });
  }

  const hasActiveFilters = Boolean(
    selectedCategory || appliedSearch.trim() || deliveryType || sort || offersOnly,
  );
  const showFeaturedRow = featuredProducts.length > 0 && !hasActiveFilters && page === 1;

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-5 px-3 py-4 sm:px-5 md:space-y-6 md:py-6 lg:px-7">
      {/* Compact Store Banner (Desktop + Mobile Reference Aligned) */}
      <section className="relative overflow-hidden rounded-2xl border border-[#24324D] bg-[#131C31] px-4 py-4 text-white sm:px-7 sm:py-6">
        {/* Subtle Single-Tone Indigo Radial Accent Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-16 h-64 w-64 rounded-full bg-[#5B52F6]/25 blur-3xl"
        />

        <div className="relative flex items-center justify-between gap-4">
          <div className="min-w-0 max-w-xl">
            <h1 className="font-display text-lg font-bold leading-tight tracking-tight text-white sm:text-2xl lg:text-[26px]">
              Your next digital essential.
            </h1>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-slate-300 sm:text-[13.5px]">
              Browse verified subscriptions, compare prices, and check live availability with
              instant delivery.
            </p>
            <div className="mt-3.5 hidden sm:block">
              <button
                type="button"
                onClick={handleExploreDeals}
                className="inline-flex h-9 items-center gap-2 rounded-[10px] bg-[#5B52F6] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#4F46E5] active:scale-[0.98]"
              >
                Explore Deals
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Floating Layered Digital Pass Composition (Scales cleanly on Mobile & Desktop) */}
          <div
            aria-hidden="true"
            className="relative flex shrink-0 items-center justify-end pr-1 sm:pr-3"
          >
            <span className="flex h-11 w-11 -rotate-12 items-center justify-center rounded-xl border border-white/15 bg-[#1E2949] text-sky-300 shadow-lg sm:h-14 sm:w-14 sm:rounded-2xl">
              <Code2 className="h-5 w-5 sm:h-6 sm:w-6" />
            </span>
            <span className="z-10 -mx-2 flex h-13 w-12 items-center justify-center rounded-xl border border-[#818CF8]/40 bg-[#5B52F6] text-white shadow-xl sm:h-16 sm:w-14 sm:rounded-2xl">
              <Sparkles className="h-5 w-5 sm:h-7 sm:w-7" />
            </span>
            <span className="flex h-11 w-11 rotate-12 items-center justify-center rounded-xl border border-white/15 bg-[#1B2D3A] text-emerald-300 shadow-lg sm:h-14 sm:w-14 sm:rounded-2xl">
              <ShieldCheck className="h-5 w-5 sm:h-6 sm:w-6" />
            </span>
          </div>
        </div>
      </section>

      {/* Horizontally Scrollable Category Pills Bar (Matches Reference Pill Row) */}
      <div className="relative flex items-center gap-2">
        <button
          type="button"
          onClick={() => scrollCategories(-1)}
          aria-label="Scroll categories left"
          className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#64748B] transition-colors hover:border-[#CBD5E1] hover:text-[#0F172A] dark:border-[#24324D] dark:bg-[#131C31] dark:text-[#94A3B8] dark:hover:bg-[#1A243D] md:inline-flex"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>

        <div
          ref={catRailRef}
          role="tablist"
          aria-label="Product categories"
          className="no-scrollbar flex flex-1 items-center gap-2 overflow-x-auto py-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={!selectedCategory && !offersOnly}
            onClick={() => {
              setOffersOnly(false);
              handleSelectCategory('');
            }}
            className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs transition-colors active:scale-[0.98] sm:text-[13px] ${
              !selectedCategory && !offersOnly
                ? 'bg-[#5B52F6] font-semibold text-white'
                : 'border border-[#E2E8F0] bg-white font-medium text-[#334155] hover:border-[#CBD5E1] hover:bg-[#F8FAFC] dark:border-[#24324D] dark:bg-[#131C31] dark:text-[#CBD5E1] dark:hover:bg-[#1A243D]'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
            <span className="sm:hidden">All</span>
            <span className="hidden sm:inline">All products</span>
          </button>

          {cleanCategories.map((cat) => {
            const active = selectedCategory === cat.slug;
            const resolvedCatImg = cat.image ? resolveMediaUrl(cat.image) : '';
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setOffersOnly(false);
                  handleSelectCategory(cat.slug);
                }}
                className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-full px-3 text-xs transition-colors active:scale-[0.98] sm:px-3.5 sm:text-[13px] ${
                  active
                    ? 'bg-[#5B52F6] font-semibold text-white'
                    : 'border border-[#E2E8F0] bg-white font-medium text-[#334155] hover:border-[#CBD5E1] hover:bg-[#F8FAFC] dark:border-[#24324D] dark:bg-[#131C31] dark:text-[#CBD5E1] dark:hover:bg-[#1A243D]'
                }`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full text-[10px] font-bold ${
                    active ? 'bg-white/20 text-white' : catBadgeColor(cat.name)
                  }`}
                >
                  {resolvedCatImg ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={resolvedCatImg} alt="" className="h-full w-full object-contain" />
                  ) : (
                    cat.name.slice(0, 1).toUpperCase()
                  )}
                </span>
                <span>{cat.name}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => scrollCategories(1)}
          aria-label="Scroll categories right"
          className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#64748B] transition-colors hover:border-[#CBD5E1] hover:text-[#0F172A] dark:border-[#24324D] dark:bg-[#131C31] dark:text-[#94A3B8] dark:hover:bg-[#1A243D] md:inline-flex"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {/* Real Featured Products Section */}
      {showFeaturedRow && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] sm:text-lg">
              Featured Products
            </h2>
            <Link
              href="/products?sort=popular"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
            >
              View all <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 sm:gap-5">
            {featuredProducts.slice(0, 3).map((product) => (
              <ProductCard key={`feat-${product.id}`} product={product} />
            ))}
          </div>
        </section>
      )}

      {/* Main Explore Products Header + Sort & Filter Toolbar */}
      <section id="explore-products" ref={catalogTopRef} className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h2 className="font-display text-lg font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] sm:text-xl">
              {appliedSearch.trim()
                ? `Results for "${appliedSearch.trim()}"`
                : offersOnly
                  ? 'Special Offers'
                  : selectedCategory
                    ? cleanCategories.find((c) => c.slug === selectedCategory)?.name ||
                      categories.find((c) => c.slug === selectedCategory)?.name ||
                      'Category'
                    : 'Explore products'}
            </h2>
            <span className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
              {loading
                ? 'Searching products...'
                : `Page ${catalog.page} \u00b7 ${catalog.total} available`}
            </span>
          </div>

          {/* Matching Delivery & Sort Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by delivery type"
              value={deliveryType}
              onChange={(e) => {
                setDeliveryType(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-[10px] border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-[#0F172A] outline-none transition-colors hover:border-[#CBD5E1] focus:border-[#4F46E5] dark:border-[#24324D] dark:bg-[#131C31] dark:text-[#F8FAFC] sm:text-[13px]"
            >
              <option value="">All delivery</option>
              <option value="READY_ACCOUNT">Ready Account</option>
              <option value="LINK">Direct Link</option>
              <option value="COUPON">Voucher / Code</option>
            </select>

            <select
              aria-label="Sort products"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-[10px] border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-[#0F172A] outline-none transition-colors hover:border-[#CBD5E1] focus:border-[#4F46E5] dark:border-[#24324D] dark:bg-[#131C31] dark:text-[#F8FAFC] sm:text-[13px]"
            >
              <option value="">Default order</option>
              <option value="popular">Popular</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="newest">Newest</option>
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex h-9 items-center gap-1 rounded-[10px] border border-[#4F46E5]/25 bg-[#EEF2FF] px-3 text-xs font-semibold text-[#4338CA] transition-colors hover:bg-[#E0E7FF] dark:border-[#818CF8]/30 dark:bg-[#5B52F6]/15 dark:text-[#818CF8]"
              >
                <X className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Error State */}
        {error && (
          <div className="flex flex-col items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50/80 p-4 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300 sm:flex-row">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() =>
                void fetchProducts({
                  cat: selectedCategory,
                  search: appliedSearch,
                  delivery: deliveryType,
                  sortVal: sort,
                  offers: offersOnly,
                  pageNum: page,
                  forceRefresh: true,
                })
              }
              className="inline-flex items-center gap-1 rounded-xl bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        )}

        {/* Live Responsive Product Grid */}
        {showGridSkeleton || (loading && catalog.items.length === 0) ? (
          <ProductGridSkeleton count={6} />
        ) : catalog.items.length > 0 ? (
          <>
            <div
              className={`grid grid-cols-1 gap-4 transition-opacity duration-150 sm:grid-cols-2 lg:grid-cols-3 sm:gap-5 ${
                loading ? 'opacity-65' : 'opacity-100'
              }`}
            >
              {catalog.items.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>

            {(catalog.page > 1 || catalog.hasMore) && (
              <div className="flex items-center justify-between gap-3 border-t border-[#E2E8F0] pt-5 dark:border-[#24324D]">
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Page{' '}
                  <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    {catalog.page}
                  </span>{' '}
                  of {Math.max(1, Math.ceil(catalog.total / (catalog.limit || 12)))}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={catalog.page <= 1}
                    onClick={() => {
                      setPage((p) => Math.max(1, p - 1));
                      catalogTopRef.current?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="ssoma-btn-outline !px-3.5 !py-2 !text-xs"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={!catalog.hasMore}
                    onClick={() => {
                      setPage((p) => p + 1);
                      catalogTopRef.current?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="ssoma-btn-primary !px-3.5 !py-2 !text-xs"
                  >
                    Next Page
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white px-6 py-12 text-center dark:border-[#24324D] dark:bg-[#131C31]">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#5B52F6]/15 dark:text-[#818CF8]">
              <PackageOpen className="h-6 w-6" />
            </div>
            <h3 className="mt-4 font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              No products found.
            </h3>
            <p className="mx-auto mt-1.5 max-w-sm text-xs leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
              {hasActiveFilters
                ? 'Try clearing your active category, search keyword, or delivery filter.'
                : 'No published products are currently in stock. Check back shortly.'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="ssoma-btn-primary mt-5 !py-2 !text-xs"
              >
                Show All Products
              </button>
            )}
          </div>
        )}
      </section>

      {/* Recently Viewed (Privacy-Safe Public Slugs Only) */}
      {recentlyViewed.length > 0 && !hasActiveFilters && (
        <section className="space-y-3 border-t border-[#E2E8F0] pt-5 dark:border-[#24324D]">
          <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Recently Viewed
          </h2>
          <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
            {recentlyViewed.map((item) => (
              <Link
                key={item.slug}
                href={`/products/${item.slug}`}
                className="flex min-w-[190px] max-w-[220px] shrink-0 items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 transition-colors hover:border-[#4F46E5]/45 dark:border-[#24324D] dark:bg-[#131C31]"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    {item.name}
                  </p>
                  <p className="mt-0.5 text-[11px] font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                    ${(item.price / 100).toFixed(2)}
                  </p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
