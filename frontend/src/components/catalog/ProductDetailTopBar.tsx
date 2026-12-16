'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Check, Share2 } from 'lucide-react';
import { recordRecentlyViewedProduct } from '@/components/store/StorefrontView';

interface ProductDetailTopBarProps {
  slug: string;
  name: string;
  price: number;
  currency: string;
  image?: string;
  providerName?: string | null;
}

export function ProductDetailTopBar({
  slug,
  name,
  price,
  currency,
  image,
  providerName,
}: ProductDetailTopBarProps) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    recordRecentlyViewedProduct({ slug, name, price, currency, image, providerName });
  }, [slug, name, price, currency, image, providerName]);

  async function handleShare() {
    const url = typeof window !== 'undefined' ? window.location.href : '';
    try {
      if (navigator.share) {
        await navigator.share({ title: `${name} — SSoma`, url });
        return;
      }
      if (navigator.clipboard && url) {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }
    } catch {
      // User cancelled share dialog
    }
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <button
        type="button"
        onClick={() => {
          if (typeof window !== 'undefined' && window.history.length > 1) {
            router.back();
          } else {
            router.push('/');
          }
        }}
        className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] transition-colors active:scale-95 hover:border-[#4F46E5]/40 hover:text-[#4F46E5] dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC] dark:hover:text-[#818CF8]"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back
      </button>

      <button
        type="button"
        onClick={() => void handleShare()}
        aria-label="Share product"
        className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#475569] transition-colors active:scale-95 hover:border-[#4F46E5]/40 hover:text-[#4F46E5] dark:border-[#273449] dark:bg-[#111827] dark:text-[#94A3B8] dark:hover:text-[#818CF8]"
      >
        {copied ? (
          <>
            <Check className="h-3.5 w-3.5 text-[#16A34A]" />
            Link Copied
          </>
        ) : (
          <>
            <Share2 className="h-3.5 w-3.5" />
            Share
          </>
        )}
      </button>
    </div>
  );
}
