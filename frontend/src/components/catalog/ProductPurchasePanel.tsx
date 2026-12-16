'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  Clock,
  Lock,
  Minus,
  Plus,
  Shield,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
} from 'lucide-react';
import type { PublicProduct } from '@/lib/api';
import { useCart } from '@/components/providers/CartProvider';
import { deliveryTypeLabel, formatUsd } from '@/lib/format';
import { formatDurationDays } from '@/lib/sanitizeHtml';

export function ProductPurchasePanel({ product }: { product: PublicProduct }) {
  const router = useRouter();
  const { addItem, openCart } = useCart();
  const minQ = Math.max(1, product.minQuantity || 1);
  const maxQ = Math.max(minQ, product.maxQuantity || 5);
  const [quantity, setQuantity] = useState<number>(minQ);
  const [addedToCart, setAddedToCart] = useState(false);

  const outOfStock = product.availability === 'OUT_OF_STOCK';
  const durationLabel = formatDurationDays(product.durationDays);
  const warrantyLabel = product.warrantyEnabled
    ? product.warrantyDays
      ? `${product.warrantyDays} Days Warranty`
      : 'Warranty Covered'
    : '';
  const hasDiscount = Boolean(product.compareAtPrice && product.compareAtPrice > product.price);
  const discountPercent = hasDiscount
    ? Math.round(
        (((product.compareAtPrice as number) - product.price) /
          (product.compareAtPrice as number)) *
          100,
      )
    : 0;

  const activeTier =
    product.bulkDiscountEnabled && product.bulkPricingTiers && product.bulkPricingTiers.length > 0
      ? [...product.bulkPricingTiers]
          .filter((t) => quantity >= t.minQuantity)
          .sort((a, b) => b.minQuantity - a.minQuantity)[0]
      : undefined;

  const effectiveUnitPrice = activeTier ? activeTier.unitPrice : product.price;
  const totalMinor = effectiveUnitPrice * quantity;
  const delivery = deliveryTypeLabel(product.deliveryType);

  function handleProceedToCheckout() {
    router.push(
      `/checkout?product=${encodeURIComponent(product.slug)}&qty=${encodeURIComponent(String(quantity))}`,
    );
  }

  function handleAddToCart() {
    if (outOfStock) return;
    const ok = addItem(product, quantity);
    if (ok) {
      setAddedToCart(true);
      setTimeout(() => setAddedToCart(false), 1600);
      openCart();
    }
  }

  return (
    <div className="ssoma-card p-6 shadow-elevated">
      <div className="flex items-baseline justify-between border-b border-[#E2E8F0] pb-5 dark:border-[#273449]">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
            Unit Price
          </span>
          <div className="mt-1 flex items-baseline gap-2.5 tabular-nums">
            <span className="text-3xl font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
              {formatUsd(effectiveUnitPrice, product.currency)}
            </span>
            {activeTier ? (
              <span className="text-sm text-slate-400 line-through dark:text-slate-500">
                {formatUsd(product.price, product.currency)}
              </span>
            ) : hasDiscount ? (
              <>
                <span className="text-sm text-slate-400 line-through dark:text-slate-500">
                  {formatUsd(product.compareAtPrice as number, product.currency)}
                </span>
                {discountPercent > 0 && (
                  <span className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:bg-emerald-500/18 dark:text-emerald-300">
                    -{discountPercent}%
                  </span>
                )}
              </>
            ) : null}
          </div>
        </div>

        <span
          className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
            outOfStock
              ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300'
              : product.availability === 'LIMITED'
                ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
          }`}
        >
          {outOfStock
            ? 'Sold Out'
            : typeof product.stockCount === 'number' && product.stockCount > 0
              ? `${product.stockCount} Available`
              : 'Available'}
        </span>
      </div>

      {/* Key Specs: Duration & Warranty (only rendered when present in API) */}
      {(durationLabel || warrantyLabel) && (
        <div
          className={`mt-4 grid gap-2.5 text-xs ${
            durationLabel && warrantyLabel ? 'grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {durationLabel && (
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 dark:border-[#273449] dark:bg-[#0B1120]">
              <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                <Clock className="h-3 w-3 text-[#4F46E5] dark:text-[#818CF8]" />
                Duration
              </span>
              <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                {durationLabel}
              </p>
            </div>
          )}
          {warrantyLabel && (
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 dark:border-[#273449] dark:bg-[#0B1120]">
              <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                <Shield className="h-3 w-3 text-[#16A34A]" />
                Warranty
              </span>
              <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                {warrantyLabel}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Bulk Pricing Tiers */}
      {product.bulkDiscountEnabled &&
        product.bulkPricingTiers &&
        product.bulkPricingTiers.length > 0 && (
          <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs dark:border-[#273449] dark:bg-[#0B1120]">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
              Bulk Quantity Pricing
            </p>
            <div className="space-y-1.5">
              {product.bulkPricingTiers.map((tier) => (
                <button
                  key={tier.minQuantity}
                  type="button"
                  disabled={outOfStock || tier.minQuantity > maxQ}
                  onClick={() => setQuantity(Math.min(maxQ, Math.max(minQ, tier.minQuantity)))}
                  className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 transition-colors ${
                    quantity >= tier.minQuantity
                      ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA] dark:border-[#818CF8] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]'
                      : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#4F46E5]/40 dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC]'
                  }`}
                >
                  <span className="font-semibold">{tier.minQuantity}+ units</span>
                  <span className="font-bold tabular-nums">
                    {formatUsd(tier.unitPrice, product.currency)} / unit
                    {tier.discountPercent ? ` (-${tier.discountPercent}%)` : ''}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

      {/* Quantity Selector */}
      {maxQ > 1 && !outOfStock && (
        <div className="mt-5">
          <span className="ssoma-label">Quantity</span>
          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-1.5 dark:border-slate-700 dark:bg-[#0B1120]">
            <button
              type="button"
              disabled={quantity <= minQ}
              onClick={() => setQuantity((q) => Math.max(minQ, q - 1))}
              className="rounded-lg p-2 text-[#0F172A] hover:bg-white disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
              aria-label="Decrease quantity"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span className="text-sm font-bold tabular-nums text-[#0F172A] dark:text-slate-100">
              {quantity}
            </span>
            <button
              type="button"
              disabled={quantity >= maxQ}
              onClick={() => setQuantity((q) => Math.min(maxQ, q + 1))}
              className="rounded-lg p-2 text-[#0F172A] hover:bg-white disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
              aria-label="Increase quantity"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Total Summary */}
      <div className="mt-5 flex items-center justify-between rounded-xl border border-[#4F46E5]/20 bg-[#EEF2FF] px-4 py-3 dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/15">
        <span className="text-xs font-semibold text-[#4338CA] dark:text-[#818CF8]">
          Total Settlement
        </span>
        <span className="text-lg font-extrabold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
          {formatUsd(totalMinor, product.currency)}
        </span>
      </div>

      {/* CTAs */}
      <div className="mt-5 grid grid-cols-1 gap-2.5">
        <button
          type="button"
          disabled={outOfStock}
          onClick={handleProceedToCheckout}
          className="ssoma-btn-primary w-full !py-3.5 !text-sm"
        >
          <ShoppingBag className="h-4 w-4" />
          {outOfStock ? 'Currently Sold Out' : 'Buy Now'}
        </button>

        <button
          type="button"
          disabled={outOfStock}
          onClick={handleAddToCart}
          className="ssoma-btn-outline w-full !py-3 !text-sm"
        >
          {addedToCart ? (
            <>
              <Check className="h-4 w-4 text-[#16A34A]" />
              Added to Cart
            </>
          ) : (
            <>
              <ShoppingCart className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
              {outOfStock ? 'Unavailable' : 'Add to Cart'}
            </>
          )}
        </button>
      </div>

      {/* Delivery & Payment Information */}
      <div className="mt-6 space-y-3 border-t border-[#E2E8F0] pt-5 text-xs text-[#475569] dark:border-[#273449] dark:text-[#94A3B8]">
        <div className="flex items-start gap-2.5">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" />
          <div>
            <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Delivery Format: {delivery.label}
            </p>
            <p className="mt-0.5 leading-relaxed">
              {product.deliveryInstructions || delivery.shortDesc}
            </p>
          </div>
        </div>

        <div className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#16A34A]" />
          <div>
            <p className="font-semibold text-[#0F172A] dark:text-slate-100">
              Sifalo Pay, EVC Plus &amp; Binance Accepted
            </p>
            <p className="mt-0.5 leading-relaxed">
              Fulfillment runs automatically upon verified server-side settlement.
            </p>
          </div>
        </div>
      </div>

      {/* Mobile Sticky Bottom Purchase Panel (Safe-Area Aware, Hidden on Desktop lg+) */}
      <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-[#E2E8F0] bg-white/95 px-4 pt-3 shadow-[0_-6px_24px_rgba(15,23,42,0.08)] backdrop-blur-md dark:border-[#273449] dark:bg-[#111827]/95 lg:hidden pb-safe">
        <div className="mx-auto flex max-w-lg items-center gap-2.5 pb-1">
          <div className="min-w-0 shrink-0">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              {quantity > 1 ? `Total (${quantity})` : 'Price'}
            </span>
            <span className="block text-lg font-extrabold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
              {formatUsd(totalMinor, product.currency)}
            </span>
          </div>

          <button
            type="button"
            disabled={outOfStock}
            onClick={handleAddToCart}
            aria-label="Add to cart"
            className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] transition-colors active:scale-95 disabled:opacity-40 dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#F8FAFC]"
          >
            {addedToCart ? (
              <Check className="h-5 w-5 text-[#16A34A]" />
            ) : (
              <ShoppingCart className="h-5 w-5 text-[#4F46E5] dark:text-[#818CF8]" />
            )}
          </button>

          <button
            type="button"
            disabled={outOfStock}
            onClick={handleProceedToCheckout}
            className="ssoma-btn-primary h-12 flex-1 !rounded-xl !text-sm active:scale-[0.98]"
          >
            <ShoppingBag className="h-4 w-4" />
            {outOfStock ? 'Currently Sold Out' : 'Buy Now'}
          </button>
        </div>
      </div>
    </div>
  );
}
