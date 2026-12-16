import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/env';
import { safeServerFetch, type Paged, type PublicProduct } from '@/lib/api';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticPaths = [
    '',
    '/products',
    '/categories',
    '/search',
    '/about',
    '/faq',
    '/terms',
    '/privacy',
  ];

  const entries: MetadataRoute.Sitemap = staticPaths.map((p) => ({
    url: `${SITE_URL}${p}`,
    lastModified: new Date(),
    changeFrequency: p === '' || p === '/products' ? 'hourly' : 'weekly',
    priority: p === '' ? 1.0 : 0.8,
  }));

  const catalog = await safeServerFetch<Paged<PublicProduct>>('/catalog/products?limit=50', {
    items: [],
    total: 0,
    page: 1,
    limit: 50,
    hasMore: false,
  });

  for (const prod of catalog.items) {
    entries.push({
      url: `${SITE_URL}/products/${prod.slug}`,
      lastModified: prod.updatedAt ? new Date(prod.updatedAt) : new Date(),
      changeFrequency: 'daily',
      priority: 0.85,
    });
  }

  return entries;
}
