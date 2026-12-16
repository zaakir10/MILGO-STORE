import React from 'react';
import { Award, BadgeDollarSign, Headphones, ShieldCheck, Zap } from 'lucide-react';

const BENEFITS = [
  {
    icon: ShieldCheck,
    title: 'Secure Shopping',
    description: 'Clerk authentication and verified server-side payment checks protect every order.',
  },
  {
    icon: Zap,
    title: 'Instant Delivery',
    description: 'Verified orders dispatch immediately to your dashboard vault and Telegram.',
  },
  {
    icon: Headphones,
    title: '24/7 Support',
    description: 'Responsive support via web helpdesk and our official Telegram desk.',
  },
  {
    icon: BadgeDollarSign,
    title: 'Best Prices',
    description: 'Transparent USD catalog pricing with zero hidden card surcharges.',
  },
  {
    icon: Award,
    title: 'Trusted Platform',
    description: 'Backed by an auditable transaction ledger and anti-duplicate protection.',
  },
];

export function BenefitsSection() {
  return (
    <section
      aria-label="Platform benefits"
      className="border-b border-[#E2E8F0] bg-[#F8FAFC] py-12 transition-colors duration-150 dark:border-[#273449] dark:bg-[#0B1120]"
    >
      <div className="ssoma-container">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {BENEFITS.map((item) => (
            <div
              key={item.title}
              className="flex flex-col rounded-2xl border border-[#E2E8F0] bg-white p-5 transition-colors hover:border-[#4F46E5]/40 dark:border-[#273449] dark:bg-[#111827] dark:hover:border-[#818CF8]/45"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                <item.icon className="h-5 w-5" />
              </div>
              <h2 className="mt-3.5 text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {item.title}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
                {item.description}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
