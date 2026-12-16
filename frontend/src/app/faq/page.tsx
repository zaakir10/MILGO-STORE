import React from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { SitePageHeader } from '@/components/layout/SitePageHeader';

export const metadata: Metadata = {
  title: 'Frequently Asked Questions',
  description:
    'Answers regarding SSoma digital product delivery formats, Sifalo Pay, EVC Plus & Binance payments, Telegram account linking, and buyer protections.',
};

const FAQ_SECTIONS = [
  {
    category: 'Digital Fulfillment & Delivery Formats',
    items: [
      {
        q: 'What is the difference between Direct Link, Voucher / Code, and Ready Account?',
        a: 'Direct Link (LINK) provides an official activation or team-invite URL so you activate features without sharing passwords. Voucher / Code (COUPON) delivers an authentic redeemable license key or gift card code. Ready Account (READY_ACCOUNT) delivers encrypted sign-in credentials for a pre-activated subscription seat.',
      },
      {
        q: 'Where do I access my digital delivery once my order is completed?',
        a: 'Open your SSoma Dashboard, click your Order Code, and click Reveal Delivery Vault. If you linked your Telegram account, you can also run /delivery <ORDER_CODE> inside a private 1-on-1 chat with the SSoma Customer Bot.',
      },
      {
        q: 'Why does the Telegram bot refuse to display deliveries inside group chats?',
        a: 'To protect your confidential voucher codes and READY_ACCOUNT credentials from accidental exposure to third parties, both our Telegram bot and backend API enforce a strict private-chat-only security rule.',
      },
    ],
  },
  {
    category: 'Payments — Sifalo Pay, EVC Plus & Binance',
    items: [
      {
        q: 'How does Sifalo Pay and EVC Plus verification work?',
        a: 'With Sifalo Pay, cards and mobile money prompts (Waafi/EVC, eDahab, Premier) verify server-to-server directly with Sifalo Pay before release. For manual EVC fallback, you submit your official EVC transaction reference and an administrator verifies the receipt before releasing your digital product.',
      },
      {
        q: 'Does SSoma distinguish between Binance Pay and On-Chain USDT transfers?',
        a: 'Yes. SSoma explicitly separates Binance Pay Merchant Checkout from On-Chain USDT Wallet transfers. When paying via On-Chain USDT, always send strictly on the displayed network (e.g., TRC20, BEP20, or ERC20) to the displayed treasury address and submit the confirmed blockchain TxID.',
      },
      {
        q: 'Can a transaction reference or blockchain TxHash be submitted twice?',
        a: 'No. SSoma enforces a cryptographic unique constraint across all payment references and blockchain hashes to prevent replay and double-spend attempts.',
      },
    ],
  },
  {
    category: 'Accounts, Security & Refunds',
    items: [
      {
        q: 'How do I link my Telegram account safely?',
        a: 'Sign in on the SSoma website, visit Dashboard > Settings, and generate a single-use Telegram Link Token. Each token is hashed with SHA-256, expires in 10 minutes, and can only be consumed once via /link in private chat.',
      },
      {
        q: 'What happens if fulfillment fails after my payment was verified?',
        a: 'SSoma never dispatches a supplier order before payment verification and never double-orders. If a product becomes unavailable upstream after your payment is captured, your order moves to Attention Required (FAILED) while preserving your immutable payment ledger record so our operations team can retry fulfillment or issue a refund.',
      },
    ],
  },
];

export default function FaqPage() {
  return (
    <div className="ssoma-container max-w-4xl py-12 sm:py-16">
      <SitePageHeader
        breadcrumbs={[{ label: 'Home', href: '/' }, { label: 'Help & FAQ' }]}
        eyebrow="Knowledge Base"
        title="Frequently Asked Questions"
        subtitle="Detailed operational answers covering payments, security, delivery types, and account management."
      />

      <div className="mt-10 space-y-10">
        {FAQ_SECTIONS.map((sec) => (
          <div key={sec.category}>
            <h2 className="border-b border-[#E2E8F0] pb-3 text-sm font-bold uppercase tracking-wider text-[#4F46E5] dark:border-[#273449] dark:text-[#818CF8]">
              {sec.category}
            </h2>
            <div className="mt-4 space-y-3">
              {sec.items.map((item) => (
                <details
                  key={item.q}
                  className="ssoma-card group p-5 open:border-[#4F46E5]/45 dark:open:border-[#818CF8]/45"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    <span>{item.q}</span>
                    <span className="text-lg font-bold text-[#4F46E5] transition-transform group-open:rotate-45 dark:text-[#818CF8]">
                      +
                    </span>
                  </summary>
                  <p className="mt-3 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
                    {item.a}
                  </p>
                </details>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-12 rounded-2xl border border-[#E2E8F0] bg-[#F1F5F9] p-6 text-center dark:border-[#273449] dark:bg-[#111827]">
        <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
          Still have a question?
        </p>
        <p className="mt-1 text-xs text-[#475569] dark:text-[#94A3B8]">
          Reach our support desk anytime for order or payment assistance.
        </p>
        <Link href="/contact" className="ssoma-btn-primary mt-4">
          Contact Support
        </Link>
      </div>
    </div>
  );
}
