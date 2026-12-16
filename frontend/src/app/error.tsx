'use client';

import React from 'react';
import Link from 'next/link';
import { AlertOctagon, RefreshCw } from 'lucide-react';

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="ssoma-container flex min-h-[65vh] items-center justify-center py-16">
      <div className="ssoma-card max-w-md border-red-200 p-8 text-center dark:border-red-900/60">
        <AlertOctagon className="mx-auto h-10 w-10 text-red-600 dark:text-red-400" />
        <h1 className="mt-4 font-display text-xl font-bold text-[#0F172A] dark:text-slate-100">
          Something Went Wrong
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
          An unexpected view error occurred while loading this page. Your account and orders remain
          unaffected.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <button type="button" onClick={() => reset()} className="ssoma-btn-primary">
            <RefreshCw className="h-4 w-4" />
            Try Again
          </button>
          <Link href="/" className="ssoma-btn-outline">
            Return Home
          </Link>
        </div>
      </div>
    </div>
  );
}
