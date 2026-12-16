import React from 'react';
import type { Metadata } from 'next';
import {
  safeServerFetch,
  type Paged,
  type PublicCategory,
  type PublicProduct,
} from '@/lib/api';
import { SearchStoreView } from '@/components/store/SearchStoreView';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Search Products',
  description: 'Search live digital subscriptions, software tools, and gift cards on SSoma.',
};

interface SearchPageProps {
  searchParams: Promise<{ q?: string; search?: string }>;
}

export default async function SearchPage({ searchParams }: SearchPageProps) {
  const sp = await searchParams;
  const initialQuery = (sp.q ?? sp.search ?? '').trim();

  const qs = new URLSearchParams({ page: '1', limit: '24' });
  if (initialQuery) qs.set('search', initialQuery);

  const [categories, initialResults] = await Promise.all([
    safeServerFetch<PublicCategory[]>('/catalog/categories', []),
    safeServerFetch<Paged<PublicProduct>>(`/catalog/products?${qs.toString()}`, {
      items: [],
      total: 0,
      page: 1,
      limit: 24,
      hasMore: false,
    }),
  ]);

  return (
    <SearchStoreView
      categories={categories}
      initialQuery={initialQuery}
      initialResults={initialResults}
    />
  );
}
