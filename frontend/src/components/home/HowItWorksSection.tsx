import React from 'react';
import { CreditCard, PackageCheck, Search } from 'lucide-react';

const STEPS = [
  {
    number: '01',
    icon: Search,
    title: 'Browse digital products.',
    description:
      'Explore subscriptions, license keys, and gift vouchers filtered by category, brand, and delivery type with clear upfront USD pricing.',
  },
  {
    number: '02',
    icon: CreditCard,
    title: 'Complete your payment.',
    description:
      'Add items to your cart and settle securely using Sifalo Pay (Cards, Waafi, eDahab, Premier), EVC Plus, or Binance with server-side verification.',
  },
  {
    number: '03',
    icon: PackageCheck,
    title: 'Receive your product or delivery instructions.',
    description:
      'Access encrypted credentials, voucher codes, or direct activation instructions inside your Customer Dashboard and linked Telegram chat.',
  },
];

export function HowItWorksSection() {
  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-heading"
      className="border-y border-[#E2E8F0] bg-[#F1F5F9] py-16 transition-colors duration-150 dark:border-[#273449] dark:bg-[#111827]"
    >
      <div className="ssoma-container">
        <div className="mx-auto max-w-2xl text-center">
          <span className="inline-flex items-center rounded-full border border-[#4F46E5]/20 bg-[#EEF2FF] px-3 py-1 text-xs font-semibold text-[#4F46E5] dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
            Simple 3-Step Flow
          </span>
          <h2
            id="how-it-works-heading"
            className="mt-3 font-display text-2xl font-extrabold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] sm:text-3xl"
          >
            How It Works
          </h2>
          <p className="mt-2 text-sm text-[#475569] dark:text-[#94A3B8]">
            From product selection to verified digital delivery in three transparent steps.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
          {STEPS.map((step) => (
            <div
              key={step.number}
              className="relative flex flex-col rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-card dark:border-[#273449] dark:bg-[#0B1120]"
            >
              <div className="flex items-center justify-between">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                  <step.icon className="h-5 w-5" />
                </div>
                <span className="rounded-lg bg-[#F1F5F9] px-2.5 py-1 text-xs font-bold tabular-nums text-[#475569] dark:bg-[#1E293B] dark:text-[#94A3B8]">
                  Step {step.number}
                </span>
              </div>

              <h3 className="mt-5 font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {step.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
                {step.description}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
