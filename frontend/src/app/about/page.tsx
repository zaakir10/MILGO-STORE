import React from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { Globe2, Lock, Send, ShieldCheck, Wallet } from 'lucide-react';
import { SitePageHeader } from '@/components/layout/SitePageHeader';

export const metadata: Metadata = {
  title: 'About SSoma',
  description:
    'Learn how SSoma delivers verified digital subscriptions, software licenses, and instant services with Sifalo Pay, EVC Plus, and Binance settlement.',
};

export default function AboutPage() {
  return (
    <div className="ssoma-container py-12 sm:py-16">
      <SitePageHeader
        breadcrumbs={[{ label: 'Home', href: '/' }, { label: 'About SSoma' }]}
        eyebrow="About SSoma"
        title="Independent Digital Commerce Built for Security, Speed, and Trust."
        subtitle="SSoma connects customers to essential international software, AI subscriptions, creative suites, and vouchers settled cleanly via Sifalo Pay, EVC Plus, and Binance USD."
      />

      <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="ssoma-card p-6">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
            <Globe2 className="h-5 w-5" />
          </span>
          <h2 className="mt-4 font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Bridging Global Digital Access
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
            Many international digital platforms restrict payment cards or require complex foreign
            billing setups. SSoma removes those barriers with verified partner liquidity and
            familiar regional &amp; global USD payment rails.
          </p>
        </div>

        <div className="ssoma-card p-6">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
            <Lock className="h-5 w-5" />
          </span>
          <h2 className="mt-4 font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Cryptographic Delivery Protection
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
            Every fulfilled voucher code, direct activation URL, and ready-account credential is
            encrypted at rest using AES-256-GCM. Only the verified purchasing account can unlock
            delivery details inside their private dashboard or linked 1-on-1 Telegram chat.
          </p>
        </div>

        <div className="ssoma-card p-6">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
            <Wallet className="h-5 w-5" />
          </span>
          <h2 className="mt-4 font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Audited Financial Precision
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
            Every order snapshots exact integer USD pricing at checkout, enforces anti-replay checks
            on gateway callbacks, transaction references, and blockchain hashes, and records an
            immutable financial ledger.
          </p>
        </div>

        <div className="ssoma-card p-6">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
            <Send className="h-5 w-5" />
          </span>
          <h2 className="mt-4 font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Omnichannel Web &amp; Telegram Experience
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
            Manage orders from our responsive web application or connect your Telegram account via a
            single-use 10-minute cryptographic token to browse, purchase, and receive instant order
            notifications on the go.
          </p>
        </div>
      </div>

      <div className="mt-10 flex flex-wrap items-center justify-between gap-6 rounded-2xl border border-[#E2E8F0] bg-[#F1F5F9] p-7 dark:border-[#273449] dark:bg-[#111827] sm:p-8">
        <div className="flex items-start gap-3.5">
          <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" />
          <div>
            <h3 className="text-base font-bold text-[#0F172A] dark:text-slate-100">
              Ready to explore the SSoma catalog?
            </h3>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Browse verified digital products or reach out to our support desk with commercial
              inquiries.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link href="/products" className="ssoma-btn-primary">
            View Products
          </Link>
          <Link href="/contact" className="ssoma-btn-outline">
            Contact Us
          </Link>
        </div>
      </div>
    </div>
  );
}
