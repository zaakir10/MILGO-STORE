import type { PublicCategory } from '@/lib/api';

/**
 * Deduplicates public categories by normalized display name (preferring the record
 * with live available products) and optionally hides 0-product orphan categories
 * when populated categories exist so the storefront bar stays clean and scannable.
 */
export function normalizeStorefrontCategories(
  categories: PublicCategory[],
  options?: { hideEmptyWhenPopulated?: boolean },
): PublicCategory[] {
  const byName = new Map<string, PublicCategory>();

  for (const cat of categories) {
    const cleanName = (cat.name || '').trim();
    if (!cleanName) continue;
    const key = cleanName.toLowerCase();
    const existing = byName.get(key);
    if (!existing) {
      byName.set(key, cat);
      continue;
    }
    // Keep the entry with more available products (or lower sortOrder on tie)
    if (
      (cat.productCount ?? 0) > (existing.productCount ?? 0) ||
      ((cat.productCount ?? 0) === (existing.productCount ?? 0) &&
        (cat.sortOrder ?? 999) < (existing.sortOrder ?? 999))
    ) {
      byName.set(key, cat);
    }
  }

  const unique = Array.from(byName.values());
  if (options?.hideEmptyWhenPopulated) {
    const populated = unique.filter((c) => (c.productCount ?? 0) > 0);
    if (populated.length > 0) {
      return populated;
    }
  }

  return unique;
}
