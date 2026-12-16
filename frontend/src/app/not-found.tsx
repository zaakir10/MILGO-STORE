import React from 'react';
import Link from 'next/link';
import { ArrowLeft, Compass } from 'lucide-react';

export default function NotFoundPage() {
  return (
    <div className="ssoma-container flex min-h-[65vh] items-center justify-center py-16">
      <div className="ssoma-card max-w-md p-8 text-center">
        <Compass className="mx-auto h-10 w-10 text-[#4F46E5] dark:text-[#818CF8]" />
        <p className="mt-4 text-xs font-bold uppercase tracking-widest text-[#4F46E5] dark:text-[#818CF8]">
          404 &middot; Resource Not Found
        </p>
        <h1 className="mt-2 font-display text-2xl font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
          Page Not Available
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
          The requested page or product slug could not be located on the SSoma storefront.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link href="/" className="ssoma-btn-outline">
            <ArrowLeft className="h-4 w-4" />
            Home
          </Link>
          <Link href="/products" className="ssoma-btn-primary">
            Browse Catalog
          </Link>
        </div>
      </div>
    </div>
  );
}
