import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  FileText,
  Headphones,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { safeServerFetch, type PublicPlatformConfig } from '@/lib/api';

const TRUST_PILLARS = [
  {
    icon: Lock,
    title: 'Secure payment process',
    description:
      'Every transaction reference and blockchain hash is validated server-side against an immutable ledger with anti-replay checks.',
  },
  {
    icon: ShieldCheck,
    title: 'Reliable order processing',
    description:
      'Real-time inventory verification and idempotent order fulfillment guarantee zero duplicate charges and dependable delivery.',
  },
  {
    icon: Headphones,
    title: 'Customer support',
    description:
      'Dedicated human assistance via email and official Telegram support whenever you need help activating an order.',
  },
  {
    icon: FileText,
    title: 'Clear delivery information',
    description:
      'Every listing clearly labels whether fulfillment is a Direct Link, Voucher Code, or AES-256 encrypted Ready Account.',
  },
];

export async function TrustSupportSection() {
  const config = await safeServerFetch<PublicPlatformConfig>(
    '/config',
    {
      siteName: 'SSoma',
      supportEmail: 'support@ssoma.store',
      supportTelegram: '@SSomaSupport',
      maintenanceMode: false,
      maintenanceMessage: '',
      enabledPaymentMethods: ['EVC_PLUS', 'BINANCE'],
      paymentModes: { evc: 'MANUAL_REVIEW', binance: 'USDT_WALLET', usdtNetwork: 'TRC20' },
    },
    0,
  );

  return (
    <section
      aria-labelledby="trust-support-heading"
      className="bg-[#F8FAFC] py-16 transition-colors duration-150 dark:bg-[#0B1120]"
    >
      <div className="ssoma-container">
        <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12">
          {/* Left Summary */}
          <div className="lg:col-span-5">
            <span className="inline-flex items-center rounded-full border border-[#4F46E5]/20 bg-[#EEF2FF] px-3 py-1 text-xs font-semibold text-[#4F46E5] dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              Trust &amp; Support
            </span>
            <h2
              id="trust-support-heading"
              className="mt-3 font-display text-2xl font-extrabold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] sm:text-3xl"
            >
              Built Around Security, Clarity, and Responsive Support
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              SSoma combines commercial-grade backend security with approachable checkout and real
              support channels — so every purchase feels straightforward from cart to activation.
            </p>

            <div className="mt-6 space-y-2.5 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                <span>Support Email: {config.supportEmail}</span>
              </div>
              {config.supportTelegram && (
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                  <span>Telegram Desk: {config.supportTelegram}</span>
                </div>
              )}
            </div>

            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/contact" className="ssoma-btn-primary !text-xs">
                Contact Support
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link href="/faq" className="ssoma-btn-outline !text-xs">
                Read Help &amp; FAQ
              </Link>
            </div>
          </div>

          {/* Right 2x2 Pillar Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-7">
            {TRUST_PILLARS.map((pillar) => (
              <div
                key={pillar.title}
                className="ssoma-card p-5"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                  <pillar.icon className="h-5 w-5" />
                </div>
                <h3 className="mt-3.5 font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  {pillar.title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
                  {pillar.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
