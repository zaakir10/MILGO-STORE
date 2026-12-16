import React from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { BookOpen, CheckCircle2, Clock, PackageCheck, Shield, Sparkles, Tag } from 'lucide-react';
import { apiFetch, type PublicProduct } from '@/lib/api';
import { deliveryTypeLabel, formatUsd } from '@/lib/format';
import {
  formatDurationDays,
  resolveMediaUrl,
  sanitizeProductHtml,
} from '@/lib/sanitizeHtml';
import { ProductDetailTopBar } from '@/components/catalog/ProductDetailTopBar';
import { ProductPurchasePanel } from '@/components/catalog/ProductPurchasePanel';
import { StructuredApiContent } from '@/components/catalog/StructuredApiContent';

interface ProductDetailPageProps {
  params: Promise<{ slug: string }>;
}

async function fetchProduct(slug: string): Promise<PublicProduct | null> {
  try {
    return await apiFetch<PublicProduct>(`/catalog/products/${encodeURIComponent(slug)}`, {
      cache: 'no-store',
    });
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: ProductDetailPageProps): Promise<Metadata> {
  const { slug } = await params;
  const product = await fetchProduct(slug);
  if (!product) {
    return { title: 'Product Not Found' };
  }
  return {
    title: product.name,
    description: product.shortDescription || (product.description ?? '').slice(0, 160),
  };
}

export default async function ProductDetailPage({ params }: ProductDetailPageProps) {
  const { slug } = await params;
  const product = await fetchProduct(slug);

  if (!product) {
    notFound();
  }

  const delivery = deliveryTypeLabel(product.deliveryType);
  const resolvedImage = resolveMediaUrl(product.image);
  const durationLabel = formatDurationDays(product.durationDays);
  const warrantyLabel = product.warrantyEnabled
    ? product.warrantyDays
      ? `${product.warrantyDays} Days Warranty`
      : 'Warranty Covered'
    : '';

  const outOfStock = product.availability === 'OUT_OF_STOCK';
  const stockSummary = outOfStock
    ? 'Out of Stock'
    : product.availability === 'LIMITED'
      ? typeof product.stockCount === 'number' && product.stockCount > 0
        ? `Limited (${product.stockCount} left)`
        : 'Limited Stock'
      : typeof product.stockCount === 'number' && product.stockCount > 0
        ? `In Stock (${product.stockCount} available)`
        : 'In Stock';

  const rawDescription = (product.description || product.shortDescription || '').trim();
  const showSeparateLead =
    Boolean(product.shortDescription?.trim()) &&
    product.shortDescription.trim() !== product.description?.trim();
  const isHtmlDescription =
    product.descriptionFormat === 'HTML' ||
    /<(h[1-6]|p|ul|ol|li|blockquote|b|strong|i|em|u|code|br|tg-emoji|a)\b/i.test(rawDescription);
  const sanitizedDescriptionHtml =
    rawDescription && isHtmlDescription ? sanitizeProductHtml(rawDescription) : '';

  const instructionsText = (product.instructions || product.deliveryInstructions || '').trim();
  const hasFeatures = Boolean(product.features && product.features.length > 0);
  const hasBenefits = Boolean(product.benefits && product.benefits.length > 0);

  const specs: Array<{ label: string; value: string }> = [
    { label: 'Price', value: formatUsd(product.price, product.currency) },
    { label: 'Availability', value: stockSummary },
    { label: 'Delivery Type', value: delivery.label },
    ...(durationLabel ? [{ label: 'Duration', value: durationLabel }] : []),
    ...(warrantyLabel ? [{ label: 'Warranty', value: warrantyLabel }] : []),
  ];

  return (
    <div className="ssoma-container font-sans pb-28 pt-5 sm:pt-8 lg:py-10">
      {/* Top Bar & Breadcrumb */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <ProductDetailTopBar
          slug={product.slug}
          name={product.name}
          price={product.price}
          currency={product.currency}
          image={resolvedImage || undefined}
          providerName={product.providerName}
        />

        <nav
          aria-label="Breadcrumb"
          className="hidden flex-wrap items-center gap-1.5 text-xs text-[#475569] dark:text-[#94A3B8] sm:flex"
        >
          <Link href="/" className="hover:text-[#4F46E5] dark:hover:text-[#818CF8]">
            Store
          </Link>
          <span className="text-slate-300 dark:text-[#273449]">/</span>
          <Link href="/categories" className="hover:text-[#4F46E5] dark:hover:text-[#818CF8]">
            Categories
          </Link>
          <span className="text-slate-300 dark:text-[#273449]">/</span>
          <span className="max-w-[260px] truncate font-medium text-[#0F172A] dark:text-[#F8FAFC]">
            {product.name}
          </span>
        </nav>
      </div>

      {/* Full-Width Text-Only Product Header (Zero Image Container) */}
      <header className="mt-6 border-b border-[#E2E8F0] pb-6 dark:border-[#24324D]">
        <div className="flex flex-wrap items-center gap-2">
          {product.providerName?.trim() && (
            <span className="rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] px-2.5 py-1 text-xs font-semibold text-[#0F172A] dark:border-[#273449] dark:bg-[#1E293B] dark:text-[#F8FAFC]">
              {product.providerName.trim()}
            </span>
          )}
          <span className="rounded-lg border border-[#4F46E5]/20 bg-[#EEF2FF] px-2.5 py-1 text-xs font-semibold text-[#4338CA] dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
            {delivery.label}
          </span>
          {durationLabel && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-semibold text-[#0F172A] dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC]">
              <Clock className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#818CF8]" />
              {durationLabel}
            </span>
          )}
          {warrantyLabel && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-[#16A34A] dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
              <Shield className="h-3.5 w-3.5" />
              {warrantyLabel}
            </span>
          )}
        </div>

        <h1 className="mt-4 font-display text-2xl font-extrabold leading-[1.18] tracking-tight text-[#0F172A] dark:text-[#F8FAFC] sm:text-3xl lg:text-[36px]">
          {product.name}
        </h1>

        {showSeparateLead && (
          <p className="mt-3 max-w-4xl text-[15.5px] leading-[1.65] text-[#475569] dark:text-[#94A3B8] sm:text-base">
            {product.shortDescription}
          </p>
        )}
      </header>

      {/* Main Content Split: Editorial Overview (8 Cols) + Sticky Purchase Card (4 Cols) */}
      <div className="mt-7 grid grid-cols-1 gap-7 lg:grid-cols-12 lg:items-start lg:gap-10">
        {/* Right Sidebar (Top on Mobile for immediate Price & Buy Now, Sticky Right on Desktop) */}
        <aside className="order-1 lg:order-2 lg:col-span-4 lg:sticky lg:top-24">
          <ProductPurchasePanel product={product} />
        </aside>

        {/* Left Full Text-Focused Editorial Section */}
        <div className="order-2 min-w-0 space-y-6 lg:order-1 lg:col-span-8">
          {/* Structured Specifications Strip (Only Existing API Fields) */}
          <section
            aria-label="Product Specifications"
            className="ssoma-card p-5 sm:p-6"
          >
            <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              <Tag className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
              Specifications
            </h2>
            <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {specs.map((spec) => (
                <div
                  key={spec.label}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 dark:border-[#273449] dark:bg-[#0B1120]"
                >
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                    {spec.label}
                  </dt>
                  <dd className="mt-1 break-words text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    {spec.value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {/* Product Description (Formatted HTML or Structured Text) */}
          {rawDescription && (
            <section className="ssoma-card p-5 sm:p-7">
              <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
                <PackageCheck className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                Product Overview
              </h2>

              {sanitizedDescriptionHtml ? (
                <div
                  className="mt-4 space-y-3 break-words font-sans text-[15px] leading-[1.78] text-[#334155] dark:text-[#CBD5E1] [&_a]:font-semibold [&_a]:text-[#4F46E5] [&_a]:underline dark:[&_a]:text-[#818CF8] [&_b]:font-semibold [&_b]:text-[#0F172A] dark:[&_b]:text-[#F8FAFC] [&_blockquote]:my-4 [&_blockquote]:rounded-r-xl [&_blockquote]:border-l-2 [&_blockquote]:border-[#4F46E5] [&_blockquote]:bg-[#F8FAFC] [&_blockquote]:px-4 [&_blockquote]:py-3 [&_blockquote]:text-[#0F172A] dark:[&_blockquote]:border-[#818CF8] dark:[&_blockquote]:bg-[#0B1120] dark:[&_blockquote]:text-[#E2E8F0] [&_code]:rounded-md [&_code]:border [&_code]:border-[#E2E8F0] [&_code]:bg-[#F1F5F9] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[13px] dark:[&_code]:border-[#273449] dark:[&_code]:bg-[#1E293B] [&_h2]:pt-2 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-[#0F172A] dark:[&_h2]:text-[#F8FAFC] [&_h3]:pt-1 [&_h3]:text-[15px] [&_h3]:font-semibold [&_h3]:text-[#0F172A] dark:[&_h3]:text-[#F8FAFC] [&_h4]:text-sm [&_h4]:font-semibold [&_h4]:text-[#0F172A] dark:[&_h4]:text-[#F8FAFC] [&_li]:leading-[1.7] [&_ol]:list-decimal [&_ol]:space-y-1.5 [&_ol]:pl-5 [&_p]:leading-[1.78] [&_strong]:font-semibold [&_strong]:text-[#0F172A] dark:[&_strong]:text-[#F8FAFC] [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5"
                  dangerouslySetInnerHTML={{ __html: sanitizedDescriptionHtml }}
                />
              ) : (
                <div className="mt-4">
                  <StructuredApiContent text={rawDescription} />
                </div>
              )}
            </section>
          )}

          {/* Features & Benefits */}
          {(hasBenefits || hasFeatures) && (
            <section className="ssoma-card p-5 sm:p-7">
              <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
                <Sparkles className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                Features &amp; Benefits
              </h2>

              {hasFeatures && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {product.features.map((feat) => (
                    <span
                      key={feat}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-[13px] font-medium text-[#0F172A] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#F8FAFC]"
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" />
                      {feat}
                    </span>
                  ))}
                </div>
              )}

              {hasBenefits && (
                <ul className="mt-4 space-y-3">
                  {product.benefits.map((benefit) => (
                    <li
                      key={benefit}
                      className="flex items-start gap-2.5 text-[15px] leading-[1.65] text-[#334155] dark:text-[#CBD5E1]"
                    >
                      <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" />
                      <span className="min-w-0 flex-1 break-words">{benefit}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* Setup & Redemption Instructions */}
          {instructionsText && (
            <section className="ssoma-card p-5 sm:p-7">
              <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
                <BookOpen className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                Setup &amp; Redemption Instructions
              </h2>
              <div className="mt-4">
                <StructuredApiContent text={instructionsText} />
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
