import { ApiClientError, type Paged, type PublicProduct } from './api';

const SEARCH_CACHE_TTL_MS = 30_000;
const SEARCH_CACHE_MAX_ENTRIES = 40;

interface CacheEntry {
  data: Paged<PublicProduct>;
  expiresAt: number;
}

const searchCache = new Map<string, CacheEntry>();

export function getCachedSearchResult(key: string): Paged<PublicProduct> | null {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    searchCache.delete(key);
    return null;
  }
  // Refresh LRU recency
  searchCache.delete(key);
  searchCache.set(key, entry);
  return entry.data;
}

export function setCachedSearchResult(key: string, data: Paged<PublicProduct>): void {
  if (searchCache.has(key)) {
    searchCache.delete(key);
  } else if (searchCache.size >= SEARCH_CACHE_MAX_ENTRIES) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey !== undefined) {
      searchCache.delete(oldestKey);
    }
  }
  searchCache.set(key, {
    data,
    expiresAt: Date.now() + SEARCH_CACHE_TTL_MS,
  });
}

export function clearSearchCache(): void {
  searchCache.clear();
}

export function isRequestAbortedError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

export function formatSearchErrorMessage(err: unknown): string {
  if (err instanceof ApiClientError) {
    if (err.code === 'REQUEST_TIMEOUT' || err.status === 408) {
      return 'Search is taking too long. Please try again.';
    }
    if (err.code === 'NETWORK_ERROR' || err.status === 0 || err.status >= 500) {
      return 'Connection problem. Please try again.';
    }
    if (err.message && !/timed?\s*out|signal|abort|failed to fetch/i.test(err.message)) {
      return err.message;
    }
    return 'Connection problem. Please try again.';
  }

  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || /timed?\s*out|signal timed out/i.test(err.message)) {
      return 'Search is taking too long. Please try again.';
    }
  }

  return 'Connection problem. Please try again.';
}
