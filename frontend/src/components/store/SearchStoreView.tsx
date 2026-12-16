'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Clock,
  Loader2,
  PackageOpen,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiFetch,
  type Paged,
  type PublicCategory,
  type PublicProduct,
} from '@/lib/api';
import { ProductCard } from '@/components/catalog/ProductCard';
import { ProductGridSkeleton } from '@/components/catalog/ProductGridSkeleton';
import { normalizeStorefrontCategories } from '@/lib/storefrontCategories';
import {
  formatSearchErrorMessage,
  getCachedSearchResult,
  isRequestAbortedError,
  setCachedSearchResult,
} from '@/lib/catalogSearchCache';

const RECENT_SEARCHES_KEY = 'ssoma_recent_searches_v1';

interface SearchStoreViewProps {
  categories: PublicCategory[];
  initialQuery?: string;
  initialResults: Paged<PublicProduct>;
}

export function SearchStoreView({
  categories,
  initialQuery = '',
  initialResults,
}: SearchStoreViewProps) {
  const cleanCategories = React.useMemo(
    () => normalizeStorefrontCategories(categories, { hideEmptyWhenPopulated: true }),
    [categories],
  );
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [category, setCategory] = useState('');
  const [deliveryType, setDeliveryType] = useState('');
  const [availability, setAvailability] = useState('');
  const [sort, setSort] = useState('');
  const [results, setResults] = useState<Paged<PublicProduct>>(initialResults);
  const [loading, setLoading] = useState(false);
  const [showGridSkeleton, setShowGridSkeleton] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  const inputRef = useRef<HTMLInputElement>(null);
  const firstRun = useRef(true);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
    try {
      const saved = window.localStorage.getItem(RECENT_SEARCHES_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as string[];
        if (Array.isArray(parsed)) setRecentSearches(parsed.slice(0, 6));
      }
    } catch {
      // Ignore invalid localStorage
    }
  }, []);

  const saveRecentSearch = useCallback((term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((s) => s.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
      try {
        window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === debouncedQuery.trim()) return;
    const t = setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 260);
    return () => clearTimeout(t);
  }, [query, debouncedQuery]);

  const runSearch = useCallback(
    async (forceRefresh = false) => {
      const qs = new URLSearchParams({ page: '1', limit: '24' });
      if (debouncedQuery.trim()) qs.set('search', debouncedQuery.trim());
      if (category) qs.set('category', category);
      if (deliveryType) qs.set('deliveryType', deliveryType);
      if (availability) qs.set('availability', availability);
      if (sort) qs.set('sort', sort);
      const path = `/catalog/products?${qs.toString()}`;

      abortControllerRef.current?.abort();

      if (!forceRefresh) {
        const cached = getCachedSearchResult(path);
        if (cached) {
          requestSeqRef.current += 1;
          setResults(cached);
          setError(null);
          setLoading(false);
          setShowGridSkeleton(false);
          if (debouncedQuery.trim().length >= 2) {
            saveRecentSearch(debouncedQuery.trim());
          }
          return;
        }
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      const reqId = ++requestSeqRef.current;

      setLoading(true);
      setError(null);

      const skeletonTimer = window.setTimeout(() => {
        if (reqId === requestSeqRef.current) {
          setShowGridSkeleton(true);
        }
      }, 180);

      try {
        const data = await apiFetch<Paged<PublicProduct>>(path, {
          cache: 'no-store',
          signal: controller.signal,
          timeoutMs: 15000,
        });
        if (reqId !== requestSeqRef.current) return;
        setCachedSearchResult(path, data);
        setResults(data);
        if (debouncedQuery.trim().length >= 2) {
          saveRecentSearch(debouncedQuery.trim());
        }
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
    [debouncedQuery, category, deliveryType, availability, sort, saveRecentSearch],
  );

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    void runSearch();
  }, [runSearch]);

  function clearRecentSearches() {
    setRecentSearches([]);
    try {
      window.localStorage.removeItem(RECENT_SEARCHES_KEY);
    } catch {
      // Ignore
    }
  }

  const hasFilters = Boolean(query.trim() || category || deliveryType || availability || sort);
  const showSpinner = loading || query.trim() !== debouncedQuery.trim();

  return (
    <div className="ssoma-container py-5 md:py-8">
      {/* Focused Search Header */}
      <div className="mx-auto max-w-3xl space-y-4">
        <div>
          <h1 className="font-display text-xl font-extrabold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] sm:text-2xl">
            Search Products
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
            Find digital subscriptions, software keys, vouchers, and instant accounts in real time.
          </p>
        </div>

        {/* Single Focused Search Input with Animated Loading Spinner */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setDebouncedQuery(query.trim());
          }}
          className="relative"
        >
          {showSpinner ? (
            <Loader2
              className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#4F46E5] dark:text-[#818CF8]"
              aria-label="Searching products"
            />
          ) : (
            <Search
              className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#4F46E5] dark:text-[#818CF8]"
              aria-hidden="true"
            />
          )}
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search ChatGPT, CapCut, Gemini, Canva, VPN..."
            aria-label="Search digital products"
            className="w-full rounded-2xl border border-[#E2E8F0] bg-white py-3.5 pl-11 pr-11 text-sm text-[#0F172A] placeholder-slate-400 shadow-sm transition-colors focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/20 dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC] dark:placeholder-[#94A3B8]/60 dark:focus:border-[#818CF8]"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setDebouncedQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search query"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </form>

        {/* Privacy-safe Recent Searches */}
        {recentSearches.length > 0 && !query.trim() && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#64748B] dark:text-[#94A3B8]">
                <Clock className="h-3.5 w-3.5" />
                Recent searches
              </span>
              <button
                type="button"
                onClick={clearRecentSearches}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-red-500"
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {recentSearches.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => setQuery(term)}
                  className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] transition-colors hover:border-[#4F46E5]/40 hover:bg-[#EEF2FF] hover:text-[#4338CA] dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC]"
                >
                  {term}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Dynamic Category Suggestions */}
        {cleanCategories.length > 0 && (
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
              <Sparkles className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#818CF8]" />
              Browse by category
            </span>
            <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setCategory('')}
                className={`shrink-0 rounded-[10px] px-3 py-1.5 text-xs font-medium transition-colors ${
                  !category
                    ? 'bg-[#4F46E5] font-semibold text-white'
                    : 'border border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] dark:border-[#273449] dark:bg-[#111827] dark:text-[#94A3B8]'
                }`}
              >
                All
              </button>
              {cleanCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.slug)}
                  className={`shrink-0 rounded-[10px] px-3 py-1.5 text-xs font-medium transition-colors ${
                    category === cat.slug
                      ? 'bg-[#4F46E5] font-semibold text-white'
                      : 'border border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] dark:border-[#273449] dark:bg-[#111827] dark:text-[#94A3B8]'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Filter & Sort Controls */}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <select
            aria-label="Filter by delivery type"
            value={deliveryType}
            onChange={(e) => setDeliveryType(e.target.value)}
            className="h-9 rounded-xl border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-[#0F172A] outline-none focus:border-[#4F46E5] dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC]"
          >
            <option value="">All delivery types</option>
            <option value="READY_ACCOUNT">Ready Account</option>
            <option value="LINK">Direct Link</option>
            <option value="COUPON">Voucher / Code</option>
          </select>

          <select
            aria-label="Filter by availability"
            value={availability}
            onChange={(e) => setAvailability(e.target.value)}
            className="h-9 rounded-xl border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-[#0F172A] outline-none focus:border-[#4F46E5] dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC]"
          >
            <option value="">Any availability</option>
            <option value="IN_STOCK">In Stock</option>
            <option value="LIMITED">Limited Stock</option>
          </select>

          <select
            aria-label="Sort results"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="col-span-2 h-9 rounded-xl border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-[#0F172A] outline-none focus:border-[#4F46E5] dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC] sm:col-span-1"
          >
            <option value="">Sort: Default</option>
            <option value="popular">Popular</option>
            <option value="price_asc">Price: Low to High</option>
            <option value="price_desc">Price: High to Low</option>
            <option value="newest">Newest</option>
          </select>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setDebouncedQuery('');
                setCategory('');
                setDeliveryType('');
                setAvailability('');
                setSort('');
              }}
              className="col-span-2 inline-flex h-9 items-center justify-center gap-1 rounded-xl border border-[#4F46E5]/25 bg-[#EEF2FF] px-3 text-xs font-semibold text-[#4338CA] dark:border-[#818CF8]/30 dark:bg-[#4F46E5]/15 dark:text-[#818CF8] sm:col-span-1"
            >
              <X className="h-3.5 w-3.5" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Results Header (single clean status line) */}
      <div className="mt-6 flex items-center justify-between border-t border-[#E2E8F0] pt-5 dark:border-[#273449]">
        <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
          {loading
            ? 'Searching products...'
            : `${results.total} ${results.total === 1 ? 'product' : 'products'} found${
                debouncedQuery.trim() ? ` for "${debouncedQuery.trim()}"` : ''
              }`}
        </p>
      </div>

      {/* Error State */}
      {error && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => void runSearch(true)}
            className="inline-flex items-center gap-1 rounded-xl bg-red-600 px-3 py-1.5 font-semibold text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Results Grid */}
      <div className="mt-4">
        {showGridSkeleton || (loading && results.items.length === 0) ? (
          <ProductGridSkeleton count={6} />
        ) : results.items.length > 0 ? (
          <div
            className={`grid grid-cols-1 gap-4 transition-opacity duration-150 sm:grid-cols-2 lg:grid-cols-3 sm:gap-5 ${
              loading ? 'opacity-65' : 'opacity-100'
            }`}
          >
            {results.items.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white px-6 py-12 text-center dark:border-[#273449] dark:bg-[#111827]">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              <PackageOpen className="h-6 w-6" />
            </div>
            <h2 className="mt-4 font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              No products found.
            </h2>
            <p className="mx-auto mt-1.5 max-w-sm text-xs text-[#64748B] dark:text-[#94A3B8]">
              Try a broader keyword or clear your active filters to browse all live SSoma items.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
