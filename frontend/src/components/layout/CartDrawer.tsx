'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { ArrowRight, Minus, Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import { useCart } from '@/components/providers/CartProvider';
import { deliveryTypeLabel, formatUsd } from '@/lib/format';
import { resolveMediaUrl } from '@/lib/sanitizeHtml';

export function CartDrawer() {
  const {
    items,
    itemCount,
    subtotalMinor,
    isOpen,
    closeCart,
    updateQuantity,
    removeItem,
    clearCart,
  } = useCart();

  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') closeCart();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, closeCart]);

  if (!isOpen) return null;

  const firstItem = items[0];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Shopping Cart"
    >
      <div
        className="fixed inset-0 bg-slate-950/55 backdrop-blur-[2px] transition-opacity"
        onClick={closeCart}
        aria-hidden="true"
      />

      <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-[#E2E8F0] bg-white text-[#0F172A] shadow-2xl dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-4 dark:border-[#273449]">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              <ShoppingBag className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Your Shopping Cart
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                {itemCount} {itemCount === 1 ? 'item' : 'items'} selected
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeCart}
            aria-label="Close shopping cart"
            className="rounded-lg p-1.5 text-[#475569] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Cart Items */}
        <div className="flex-1 overflow-y-auto px-5 py-5">
          {items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                <ShoppingBag className="h-7 w-7" />
              </div>
              <p className="mt-4 text-base font-semibold text-[#0F172A] dark:text-slate-100">
                Your cart is empty
              </p>
              <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Browse our digital subscriptions, vouchers, and ready accounts to add items to your
                cart.
              </p>
              <Link
                href="/products"
                onClick={closeCart}
                className="ssoma-btn-primary mt-5 !text-xs"
              >
                Browse Products
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              {items.map((item) => {
                const delivery = deliveryTypeLabel(item.deliveryType);
                return (
                  <div
                    key={item.productId}
                    className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm dark:border-[#273449] dark:bg-[#0B1120]/70"
                  >
                    <div className="flex gap-3.5">
                      <div className="flex h-16 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-1 dark:border-[#273449] dark:bg-[#131C31]">
                        {item.image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={resolveMediaUrl(item.image)}
                            alt={item.name}
                            className="h-full w-full object-contain"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[10px] font-bold uppercase text-[#4F46E5] dark:text-[#818CF8]">
                            {item.providerName || 'SSoma'}
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/products/${item.slug}`}
                          onClick={closeCart}
                          className="line-clamp-1 text-sm font-semibold text-[#0F172A] hover:text-[#4F46E5] dark:text-[#F8FAFC] dark:hover:text-[#818CF8]"
                        >
                          {item.name}
                        </Link>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {delivery.label}
                        </p>
                        <div className="mt-2 flex items-center justify-between">
                          <span className="text-sm font-bold tabular-nums text-[#0F172A] dark:text-white">
                            {formatUsd(item.price * item.quantity, item.currency)}
                          </span>

                          <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1 py-0.5 dark:border-slate-700 dark:bg-slate-800">
                            <button
                              type="button"
                              onClick={() => updateQuantity(item.productId, item.quantity - 1)}
                              disabled={item.quantity <= item.minQuantity}
                              aria-label={`Decrease quantity for ${item.name}`}
                              className="rounded p-1 text-slate-600 hover:bg-white disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-700"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="min-w-[1.5rem] text-center text-xs font-semibold tabular-nums text-[#0F172A] dark:text-slate-100">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateQuantity(item.productId, item.quantity + 1)}
                              disabled={item.quantity >= item.maxQuantity}
                              aria-label={`Increase quantity for ${item.name}`}
                              className="rounded p-1 text-slate-600 hover:bg-white disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-700"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-[#E2E8F0] pt-2.5 dark:border-[#273449]">
                      <button
                        type="button"
                        onClick={() => removeItem(item.productId)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3 w-3" />
                        Remove
                      </button>
                      <Link
                        href={`/checkout?product=${encodeURIComponent(item.slug)}&qty=${encodeURIComponent(String(item.quantity))}`}
                        onClick={closeCart}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5] hover:text-[#4338CA] dark:text-[#818CF8] dark:hover:text-[#A5B4FC]"
                      >
                        Checkout this item
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        {items.length > 0 && (
          <div className="border-t border-[#E2E8F0] bg-[#F1F5F9]/70 px-5 py-4 dark:border-[#273449] dark:bg-[#0B1120] pb-safe">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-slate-600 dark:text-slate-400">Cart Subtotal</span>
              <span className="text-lg font-extrabold tabular-nums text-[#0F172A] dark:text-white">
                {formatUsd(subtotalMinor)}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Verified USD pricing &middot; Sifalo Pay, EVC Plus &amp; Binance supported.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              {firstItem && (
                <Link
                  href={
                    items.length === 1
                      ? `/checkout?product=${encodeURIComponent(firstItem.slug)}&qty=${encodeURIComponent(String(firstItem.quantity))}`
                      : '/checkout'
                  }
                  onClick={closeCart}
                  className="ssoma-btn-primary w-full"
                >
                  Proceed to Checkout
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}
              <button
                type="button"
                onClick={clearCart}
                className="text-center text-xs font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
              >
                Clear Cart
              </button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
