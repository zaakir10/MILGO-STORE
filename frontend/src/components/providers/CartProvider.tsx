'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { PublicProduct } from '@/lib/api';

export interface CartItem {
  productId: string;
  slug: string;
  name: string;
  image: string;
  providerName?: string | null;
  price: number;
  compareAtPrice?: number | null;
  currency: string;
  deliveryType: PublicProduct['deliveryType'];
  minQuantity: number;
  maxQuantity: number;
  quantity: number;
}

interface CartContextValue {
  items: CartItem[];
  itemCount: number;
  subtotalMinor: number;
  isOpen: boolean;
  openCart: () => void;
  closeCart: () => void;
  addItem: (product: PublicProduct, qty?: number) => boolean;
  updateQuantity: (productId: string, qty: number) => void;
  removeItem: (productId: string) => void;
  clearCart: () => void;
}

const STORAGE_KEY = 'ssoma_cart_v1';

const CartContext = createContext<CartContextValue>({
  items: [],
  itemCount: 0,
  subtotalMinor: 0,
  isOpen: false,
  openCart: () => undefined,
  closeCart: () => undefined,
  addItem: () => false,
  updateQuantity: () => undefined,
  removeItem: () => undefined,
  clearCart: () => undefined,
});

function sanitizeStoredItems(raw: unknown): CartItem[] {
  if (!Array.isArray(raw)) return [];
  const valid: CartItem[] = [];
  for (const entry of raw) {
    if (
      typeof entry === 'object' &&
      entry !== null &&
      typeof (entry as CartItem).productId === 'string' &&
      typeof (entry as CartItem).slug === 'string' &&
      typeof (entry as CartItem).name === 'string' &&
      typeof (entry as CartItem).price === 'number' &&
      typeof (entry as CartItem).quantity === 'number' &&
      (entry as CartItem).quantity >= 1
    ) {
      valid.push(entry as CartItem);
    }
  }
  return valid;
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored) {
        setItems(sanitizeStoredItems(JSON.parse(stored)));
      }
    } catch {
      // Ignore malformed cart JSON
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Ignore storage quota failure
    }
  }, [items, hydrated]);

  const openCart = useCallback(() => setIsOpen(true), []);
  const closeCart = useCallback(() => setIsOpen(false), []);

  const addItem = useCallback((product: PublicProduct, qty = 1): boolean => {
    if (product.availability === 'OUT_OF_STOCK') {
      return false;
    }
    const minQ = Math.max(1, product.minQuantity || 1);
    const maxQ = Math.max(minQ, product.maxQuantity || 5);
    const addQty = Math.max(minQ, qty);

    setItems((prev) => {
      const idx = prev.findIndex((i) => i.productId === product.id);
      if (idx >= 0) {
        const current = prev[idx]!;
        const nextQty = Math.min(maxQ, current.quantity + addQty);
        const clone = [...prev];
        clone[idx] = { ...current, quantity: nextQty, price: product.price };
        return clone;
      }
      return [
        ...prev,
        {
          productId: product.id,
          slug: product.slug,
          name: product.name,
          image: product.image,
          providerName: product.providerName,
          price: product.price,
          compareAtPrice: product.compareAtPrice,
          currency: product.currency || 'USD',
          deliveryType: product.deliveryType,
          minQuantity: minQ,
          maxQuantity: maxQ,
          quantity: Math.min(maxQ, addQty),
        },
      ];
    });
    return true;
  }, []);

  const updateQuantity = useCallback((productId: string, qty: number) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.productId !== productId) return item;
        const clamped = Math.min(item.maxQuantity, Math.max(item.minQuantity, qty));
        return { ...item, quantity: clamped };
      }),
    );
  }, []);

  const removeItem = useCallback((productId: string) => {
    setItems((prev) => prev.filter((item) => item.productId !== productId));
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
  }, []);

  const itemCount = useMemo(
    () => items.reduce((sum, item) => sum + item.quantity, 0),
    [items],
  );

  const subtotalMinor = useMemo(
    () => items.reduce((sum, item) => sum + item.price * item.quantity, 0),
    [items],
  );

  const value = useMemo<CartContextValue>(
    () => ({
      items,
      itemCount,
      subtotalMinor,
      isOpen,
      openCart,
      closeCart,
      addItem,
      updateQuantity,
      removeItem,
      clearCart,
    }),
    [
      items,
      itemCount,
      subtotalMinor,
      isOpen,
      openCart,
      closeCart,
      addItem,
      updateQuantity,
      removeItem,
      clearCart,
    ],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  return useContext(CartContext);
}
