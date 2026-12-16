import React from 'react';
import {
  safeServerFetch,
  type Paged,
  type PublicCategory,
  type PublicProduct,
} from '@/lib/api';
import { CUSTOMER_BOT_USERNAME } from '@/lib/env';
import { StorefrontView } from '@/components/store/StorefrontView';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const [catalog, categories, featured] = await Promise.all([
    safeServerFetch<Paged<PublicProduct>>('/catalog/products?page=1&limit=12', {
      items: [],
      total: 0,
      page: 1,
      limit: 12,
      hasMore: false,
    }),
    safeServerFetch<PublicCategory[]>('/catalog/categories', []),
    safeServerFetch<Paged<PublicProduct>>('/catalog/products?featured=true&limit=4', {
      items: [],
      total: 0,
      page: 1,
      limit: 4,
      hasMore: false,
    }),
  ]);

  return (
    <StorefrontView
      initialCatalog={catalog}
      categories={categories}
      featuredProducts={featured.items}
      botUsername={CUSTOMER_BOT_USERNAME}
    />
  );
}
