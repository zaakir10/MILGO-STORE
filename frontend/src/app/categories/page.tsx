import React from 'react';
import type { Metadata } from 'next';
import { safeServerFetch, type PublicCategory } from '@/lib/api';
import { CategoriesBrowseView } from '@/components/store/CategoriesBrowseView';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Product Categories',
  description: 'Explore all SSoma digital product and subscription categories.',
};

interface CategoriesPageProps {
  searchParams: Promise<{ slug?: string }>;
}

export default async function CategoriesPage({ searchParams }: CategoriesPageProps) {
  const sp = await searchParams;
  const categories = await safeServerFetch<PublicCategory[]>('/catalog/categories', []);

  return (
    <CategoriesBrowseView
      categories={categories}
      initialCategorySlug={sp.slug ?? ''}
    />
  );
}
