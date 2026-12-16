'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { RefreshCw, WifiOff } from 'lucide-react';

export default function OfflinePage() {
  const [retrying, setRetrying] = useState(false);

  async function handleRetry() {
    setRetrying(true);
    try {
      if (process.env.NODE_ENV !== 'production' && 'serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
        await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
        if ('caches' in window) {
          const keys = await window.caches.keys().catch(() => []);
          await Promise.all(
            keys
              .filter((k) => k.startsWith('ssoma-pwa-'))
              .map((k) => window.caches.delete(k).catch(() => false)),
          );
        }
      }
    } finally {
      if (window.location.pathname === '/offline') {
        window.location.assign('/');
      } else {
        window.location.reload();
      }
    }
  }

  useEffect(() => {
    const onOnline = () => {
      void handleRetry();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  return (
    <div className="ssoma-container flex min-h-[70vh] flex-col items-center justify-center py-12 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
        <WifiOff className="h-8 w-8" />
      </div>
      <h1 className="mt-5 font-display text-2xl font-extrabold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
        You&apos;re Offline
      </h1>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
        SSOM requires an active connection to load live digital product stock, pricing, and secure
        checkout. Reconnect and tap retry below.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          disabled={retrying}
          onClick={() => void handleRetry()}
          className="ssoma-btn-primary"
        >
          <RefreshCw className={`h-4 w-4 ${retrying ? 'animate-spin' : ''}`} />
          {retrying ? 'Reconnecting...' : 'Retry Connection'}
        </button>
        <Link href="/" className="ssoma-btn-outline">
          Return to Store
        </Link>
      </div>
    </div>
  );
}
