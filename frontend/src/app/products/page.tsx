import React from 'react';
import type { Metadata } from 'next';
import {
  safeServerFetch,
  type Paged,
  type PublicCategory,
  type PublicProduct,
} from '@/lib/api';
import { CUSTOMER_BOT_USERNAME } from '@/lib/env';
import { StorefrontView } from '@/components/store/StorefrontView';

export const metadata: Metadata = {
  title: 'Digital Store Catalog',
  description:
    'Browse verified digital subscriptions, gift cards, software licenses, and instant activations on SSoma.',
};

interface ProductsPageProps {
  searchParams: Promise<{
    search?: string;
    category?: string;
    deliveryType?: string;
    offers?: string;
    sort?: string;
    page?: string;
  }>;
}

export default async function ProductsPage({ searchParams }: ProductsPageProps) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? '1') || 1);

  const qs = new URLSearchParams({ page: String(page), limit: '12' });
  if (sp.search) qs.set('search', sp.search);
  if (sp.category) qs.set('category', sp.category);
  if (sp.deliveryType) qs.set('deliveryType', sp.deliveryType);
  if (sp.offers === 'true') qs.set('offers', 'true');
  if (sp.sort) qs.set('sort', sp.sort);

  const [catalog, categories] = await Promise.all([
    safeServerFetch<Paged<PublicProduct>>(`/catalog/products?${qs.toString()}`, {
      items: [],
      total: 0,
      page: 1,
      limit: 12,
      hasMore: false,
    }),
    safeServerFetch<PublicCategory[]>('/catalog/categories', []),
  ]);

  return (
    <StorefrontView
      initialCatalog={catalog}
      categories={categories}
      featuredProducts={[]}
      botUsername={CUSTOMER_BOT_USERNAME}
      initialCategory={sp.category ?? ''}
      initialSearch={sp.search ?? ''}
      initialDeliveryType={sp.deliveryType ?? ''}
      initialSort={sp.sort ?? ''}
      initialOffersOnly={sp.offers === 'true'}
      initialPage={page}
    />
  );
}
