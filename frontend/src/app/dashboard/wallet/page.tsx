'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Lock, Sparkles, Wallet } from 'lucide-react';
import { useSsomaAuth } from '@/components/providers/AuthProvider';
import { AuthSetupGate } from '@/components/providers/AuthSetupGate';
import { CustomerWalletPanel } from '@/components/wallet/CustomerWalletPanel';

function WalletPageInner() {
  const searchParams = useSearchParams();
  const { isConfigured, isLoaded, isSignedIn } = useSsomaAuth();
  const [openTopUp, setOpenTopUp] = useState(false);

  useEffect(() => {
    setOpenTopUp(searchParams.get('topup') === '1');
  }, [searchParams]);

  if (!isConfigured) {
    return <AuthSetupGate title="Wallet — Clerk Authentication Required" />;
  }

  if (!isLoaded) {
    return (
      <div className="mx-auto w-full max-w-[1280px] space-y-4 px-4 py-8 animate-pulse">
        <div className="h-32 rounded-2xl bg-slate-200 dark:bg-slate-800" />
        <div className="h-64 rounded-2xl bg-slate-200 dark:bg-slate-800" />
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="mx-auto flex min-h-[65vh] w-full max-w-md items-center justify-center px-4 py-12">
        <div className="w-full rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center shadow-sm dark:border-[#273449] dark:bg-[#111827]">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
            <Lock className="h-6 w-6" />
          </span>
          <h1 className="mt-4 text-lg font-bold text-[#0F172A] dark:text-white">
            Sign in to access your Wallet
          </h1>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Deposit USD balance, track ledger history, and pay instantly at checkout.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link
              href="/sign-in?redirect_url=/dashboard/wallet"
              className="ssoma-btn-primary !py-2.5 !text-xs"
            >
              Sign In
            </Link>
            <Link href="/products" className="ssoma-btn-outline !py-2.5 !text-xs">
              Browse Products
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-6 px-3 py-5 sm:px-5 md:py-7 lg:px-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 font-display text-xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] sm:text-2xl">
            <Wallet className="h-5 w-5 text-[#4F46E5] dark:text-[#818CF8]" />
            My Wallet
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8] sm:text-sm">
            Manage your USD balance, top-up deposits, and instant wallet purchase history.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/dashboard" className="ssoma-btn-outline w-fit !py-2 !text-xs">
            My Orders
          </Link>
          <Link href="/products" className="ssoma-btn-primary w-fit !py-2 !text-xs">
            <Sparkles className="h-3.5 w-3.5" />
            Browse Store
          </Link>
        </div>
      </div>

      <CustomerWalletPanel initialTopUpOpen={openTopUp} />
    </div>
  );
}

export default function CustomerWalletPage() {
  return (
    <Suspense fallback={<div className="ssoma-container py-12 text-xs text-slate-500">Loading wallet...</div>}>
      <WalletPageInner />
    </Suspense>
  );
}
