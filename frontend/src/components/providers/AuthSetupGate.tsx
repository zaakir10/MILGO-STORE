import React from 'react';
import Link from 'next/link';
import { KeyRound, ShieldAlert } from 'lucide-react';

export function AuthSetupGate({ title = 'Authentication Required' }: { title?: string }) {
  return (
    <div className="ssoma-container py-20">
      <div className="mx-auto max-w-lg rounded-2xl border border-[#E2E8F0] bg-[#F1F5F9] p-8 text-center shadow-card dark:border-[#273449] dark:bg-[#111827]">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-[#4F46E5] dark:border-[#273449] dark:bg-[#1E293B] dark:text-[#818CF8]">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="mt-4 font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
          {title}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
          Clerk authentication keys (
          <code className="font-semibold text-[#4F46E5] dark:text-[#818CF8]">
            NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
          </code>{' '}
          and{' '}
          <code className="font-semibold text-[#4F46E5] dark:text-[#818CF8]">
            CLERK_SECRET_KEY
          </code>
          ) are not yet configured in{' '}
          <code className="font-semibold text-[#0F172A] dark:text-slate-200">
            frontend/.env.local
          </code>
          . Protected customer and admin routes fail closed until valid Clerk credentials are provided.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <Link href="/products" className="ssoma-btn-outline">
            Browse Public Catalog
          </Link>
          <Link href="/" className="ssoma-btn-primary">
            <KeyRound className="h-4 w-4" />
            Return Home
          </Link>
        </div>
      </div>
    </div>
  );
}
