'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Flame, ShoppingCart, Sparkles } from 'lucide-react';
import type { PublicProduct } from '@/lib/api';
import { useCart } from '@/components/providers/CartProvider';
import { deliveryTypeLabel, formatUsd } from '@/lib/format';
import { formatDurationDays } from '@/lib/sanitizeHtml';
import { ProductMediaStage } from '@/components/catalog/ProductMediaStage';

function stripPlainSummary(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function ProductCard({ product }: { product: PublicProduct }) {
  const { addItem } = useCart();
  const [justAdded, setJustAdded] = useState(false);

  const delivery = deliveryTypeLabel(product.deliveryType);
  const durationLabel = formatDurationDays(product.durationDays);
  const outOfStock = product.availability === 'OUT_OF_STOCK';
  const limited = product.availability === 'LIMITED';
  const hasDiscount = Boolean(product.compareAtPrice && product.compareAtPrice > product.price);
  const discountPercent = hasDiscount
    ? Math.round(
        (((product.compareAtPrice as number) - product.price) /
          (product.compareAtPrice as number)) *
          100,
      )
    : 0;

  const eyebrowLabel = product.providerName?.trim() || delivery.label || 'SSoma Digital';
  const brandSeed = product.providerName?.trim() || product.name.split(/\s+/).slice(0, 2).join(' ') || 'SSoma';

  const summaryText =
    stripPlainSummary(product.shortDescription) ||
    stripPlainSummary(product.description) ||
    [durationLabel, delivery.label].filter(Boolean).join(' · ') ||
    'Instant verified digital product delivery.';

  const warrantyLabel =
    product.warrantyEnabled && product.warrantyDays
      ? `${product.warrantyDays}d Warranty`
      : product.warrantyEnabled
        ? 'Warranty Included'
        : '';

  const stockLabel = outOfStock
    ? 'Unavailable'
    : limited
      ? typeof product.stockCount === 'number' && product.stockCount > 0
        ? `${product.stockCount} left`
        : 'Limited'
      : typeof product.stockCount === 'number' && product.stockCount > 0
        ? `${product.stockCount} in stock`
        : 'Available';

  function handleAddToCart(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (outOfStock) return;
    const added = addItem(product, product.minQuantity || 1);
    if (added) {
      setJustAdded(true);
      setTimeout(() => setJustAdded(false), 1400);
    }
  }

  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded-[20px] border border-[#E2E8F0] bg-white shadow-[0_2px_12px_-6px_rgba(15,23,42,0.08)] transition-all duration-200 ease-out hover:-translate-y-0.5 hover:border-[#4F46E5]/45 hover:shadow-[0_14px_30px_-14px_rgba(79,70,229,0.2)] dark:border-white/[0.08] dark:bg-[#19191C] dark:shadow-[0_6px_20px_-8px_rgba(0,0,0,0.5)] dark:hover:border-white/20 dark:hover:shadow-[0_16px_34px_-14px_rgba(0,0,0,0.75)]">
      {/* Upper Patterned Header Section (Reference-Matched Layout) */}
      <Link
        href={`/products/${product.slug}`}
        className="ssoma-product-card-pattern relative block flex-1 p-4 focus:outline-none sm:px-5 sm:pb-[18px] sm:pt-5"
      >
        {/* Top Two-Column Row: Prominent Square Image Showcase + Provider & Bold Title */}
        <div className="flex items-start gap-3.5 sm:gap-4">
          <ProductMediaStage
            variant="card"
            name={product.name}
            providerName={product.providerName || brandSeed}
            image={product.image}
            imageUrl={product.imageUrl}
            localImage={product.localImage}
            images={product.images}
            outOfStock={outOfStock}
          />

          <div className="min-w-0 flex-1 pt-0.5">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-[12px] font-medium text-[#64748B] dark:text-[#A1A1AA]">
                {eyebrowLabel}
              </p>

              {product.isPopular && !outOfStock ? (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
                  <Flame className="h-2.5 w-2.5" />
                  Popular
                </span>
              ) : product.isFeatured && !outOfStock ? (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#EEF2FF] px-2 py-0.5 text-[10px] font-semibold text-[#4F46E5] dark:bg-[#5B52F6]/20 dark:text-[#A5B4FC]">
                  <Sparkles className="h-2.5 w-2.5" />
                  Featured
                </span>
              ) : null}
            </div>

            <h3 className="mt-1 line-clamp-2 font-display text-[17px] font-bold leading-[1.22] tracking-tight text-[#0F172A] transition-colors group-hover:text-[#4F46E5] dark:text-white dark:group-hover:text-[#A5B4FC] sm:text-[18px]">
              {product.name}
            </h3>
          </div>
        </div>

        {/* Full-Width 2-Line Description Directly Below Header Row */}
        <p className="mt-3.5 line-clamp-2 min-h-[2.6rem] text-[13px] leading-[1.48] text-[#475569] dark:text-[#B4B4BC] sm:text-[13.5px]">
          {summaryText}
        </p>
      </Link>

      {/* Crisp Hairline Divider Matching Reference Bottom Separator */}
      <div className="mx-4 border-t border-[#E2E8F0] dark:border-white/[0.08] sm:mx-5" />

      {/* Lower Metadata, Price, Stock & Checkout Action Region */}
      <div className="bg-white px-4 pb-4 pt-3.5 dark:bg-[#19191C] sm:px-5 sm:pb-5 sm:pt-3.5">
        {/* Spec Meta & Stock Indicator Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
            <span>{delivery.label}</span>
            {durationLabel && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-white/20">
                  &middot;
                </span>
                <span>{durationLabel}</span>
              </>
            )}
            {!durationLabel && warrantyLabel && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-white/20">
                  &middot;
                </span>
                <span>{warrantyLabel}</span>
              </>
            )}
          </div>

          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${
              outOfStock
                ? 'border-[#E2E8F0] bg-[#F1F5F9] text-[#64748B] dark:border-white/10 dark:bg-white/[0.05] dark:text-[#9CA3AF]'
                : limited
                  ? 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/12 dark:text-amber-300'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/12 dark:text-emerald-300'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                outOfStock
                  ? 'bg-slate-400'
                  : limited
                    ? 'bg-amber-500'
                    : 'bg-emerald-500 dark:bg-emerald-400'
              }`}
            />
            <span>{stockLabel}</span>
          </span>
        </div>

        {/* Price + CompareAt + Discount Row */}
        <div className="mt-2.5 flex items-baseline justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-2 tabular-nums">
            <span className="font-display text-[19px] font-extrabold tracking-tight text-[#0F172A] dark:text-white sm:text-[20px]">
              {formatUsd(product.price, product.currency)}
            </span>
            {hasDiscount && (
              <span className="text-xs font-medium text-slate-400 line-through dark:text-white/40">
                {formatUsd(product.compareAtPrice as number, product.currency)}
              </span>
            )}
          </div>

          {hasDiscount && discountPercent > 0 && (
            <span className="inline-flex shrink-0 items-center rounded-md bg-emerald-500/12 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:bg-emerald-500/18 dark:text-emerald-300">
              Save {discountPercent}%
            </span>
          )}
        </div>

        {/* Action Buttons */}
        <div className="mt-3.5 flex items-center gap-2">
          {outOfStock ? (
            <Link
              href={`/products/${product.slug}`}
              className="flex h-10 flex-1 items-center justify-center rounded-[11px] border border-[#E2E8F0] bg-[#F8FAFC] text-[13px] font-semibold text-[#64748B] transition-colors hover:bg-[#F1F5F9] dark:border-white/10 dark:bg-white/[0.05] dark:text-[#9CA3AF] dark:hover:bg-white/[0.08]"
            >
              Sold Out
            </Link>
          ) : (
            <Link
              href={`/checkout?product=${encodeURIComponent(product.slug)}&qty=${encodeURIComponent(
                String(product.minQuantity || 1),
              )}`}
              className="group/btn flex h-10 flex-1 items-center justify-center gap-1.5 rounded-[11px] bg-[#4F46E5] px-4 text-[13px] font-semibold text-white shadow-xs transition-all duration-150 hover:bg-[#4338CA] hover:shadow-[0_6px_16px_-6px_rgba(79,70,229,0.5)] active:scale-[0.98] dark:bg-[#5B52F6] dark:hover:bg-[#4F46E5]"
            >
              <span>Buy Now</span>
              <ArrowRight className="h-3.5 w-3.5 transition-transform duration-150 group-hover/btn:translate-x-0.5" />
            </Link>
          )}

          {!outOfStock && (
            <button
              type="button"
              onClick={handleAddToCart}
              title={justAdded ? 'Added to cart' : 'Add to cart'}
              aria-label={`Add ${product.name} to cart`}
              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] border transition-all duration-150 active:scale-95 ${
                justAdded
                  ? 'border-[#16A34A] bg-[#16A34A] text-white'
                  : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:border-[#4F46E5]/45 hover:bg-[#EEF2FF] hover:text-[#4F46E5] dark:border-white/10 dark:bg-white/[0.05] dark:text-[#B4B4BC] dark:hover:border-white/25 dark:hover:bg-white/[0.1] dark:hover:text-white'
              }`}
            >
              {justAdded ? <Check className="h-4 w-4" /> : <ShoppingCart className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
