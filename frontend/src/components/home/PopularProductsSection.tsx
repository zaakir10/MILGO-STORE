import React from 'react';
import Link from 'next/link';
import { ArrowRight, PackageOpen } from 'lucide-react';
import { safeServerFetch, type Paged, type PublicProduct } from '@/lib/api';
import { ProductCard } from '@/components/catalog/ProductCard';

export async function PopularProductsSection() {
  const popularData = await safeServerFetch<Paged<PublicProduct>>(
    '/catalog/products?sort=popular&limit=8',
    {
      items: [],
      total: 0,
      page: 1,
      limit: 8,
      hasMore: false,
    },
    0,
  );

  // If no products are marked popular yet, fall back cleanly to published catalog items
  const products =
    popularData.items.length > 0
      ? popularData.items
      : (
          await safeServerFetch<Paged<PublicProduct>>(
            '/catalog/products?limit=8',
            {
              items: [],
              total: 0,
              page: 1,
              limit: 8,
              hasMore: false,
            },
            0,
          )
        ).items;

  return (
    <section
      aria-labelledby="popular-products-heading"
      className="bg-[#F8FAFC] py-16 transition-colors duration-150 dark:bg-[#0B1120]"
    >
      <div className="ssoma-container">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <span className="inline-flex items-center rounded-full border border-[#4F46E5]/20 bg-[#EEF2FF] px-3 py-1 text-xs font-semibold text-[#4F46E5] dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              Storefront Catalog
            </span>
            <h2
              id="popular-products-heading"
              className="mt-2 font-display text-2xl font-extrabold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] sm:text-3xl"
            >
              Popular Products
            </h2>
            <p className="mt-1.5 text-sm text-[#475569] dark:text-[#94A3B8]">
              Live digital subscriptions, software keys, and gift vouchers ready for instant delivery.
            </p>
          </div>

          <Link
            href="/products"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#4F46E5] transition-colors hover:text-[#4338CA] dark:text-[#818CF8] dark:hover:text-[#A5B4FC]"
          >
            View All Products
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        {products.length > 0 ? (
          <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        ) : (
          <div className="mt-8 rounded-2xl border border-dashed border-[#E2E8F0] bg-white p-12 text-center dark:border-[#273449] dark:bg-[#111827]">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              <PackageOpen className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              No Published Products Available Yet
            </h3>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Published digital products from MongoDB and the SSoma Partner catalog will automatically
              appear here as soon as items are added in the Admin Console.
            </p>
            <div className="mt-5">
              <Link href="/categories" className="ssoma-btn-outline !text-xs">
                View Categories
              </Link>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
