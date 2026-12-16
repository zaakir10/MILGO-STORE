import React from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { ArrowRight, Lock, Send, ShieldCheck, Wallet } from 'lucide-react';
import { SitePageHeader } from '@/components/layout/SitePageHeader';

export const metadata: Metadata = {
  title: 'Blog & Buyer Guides',
  description:
    'Read SSoma guides on digital subscriptions, Sifalo Pay, EVC Plus & Binance USD checkout security, and instant delivery fulfillment.',
};

const ARTICLES = [
  {
    category: 'Security & Privacy',
    readTime: '3 min read',
    icon: Lock,
    title: 'How SSoma Encrypts Digital Credentials Inside Your Customer Vault',
    excerpt:
      'Every Ready Account, license voucher, and direct activation URL fulfilled on SSoma is protected with AES-256-GCM encryption at rest and unlocked exclusively for the verified purchasing Clerk identity.',
    href: '/faq',
    cta: 'Read Security FAQ',
  },
  {
    category: 'Settlement Guide',
    readTime: '4 min read',
    icon: Wallet,
    title: 'Paying With Sifalo Pay, EVC Plus, and Binance USDT Cleanly',
    excerpt:
      'Complete card or e-wallet prompts directly through Sifalo Pay, or copy the exact unique SSoma order code and USD amount for EVC Plus and on-chain USDT transfers so settlement settles fast.',
    href: '/products',
    cta: 'Browse Digital Products',
  },
  {
    category: 'Delivery Formats',
    readTime: '3 min read',
    icon: ShieldCheck,
    title: 'Direct Activation Links vs. Redeem Codes vs. Ready Accounts',
    excerpt:
      'Learn how each SSoma delivery label works so you know before checkout whether your purchase activates your own account directly or issues an encrypted standalone sign-in or coupon code.',
    href: '/categories',
    cta: 'Explore Categories',
  },
  {
    category: 'Telegram Commerce',
    readTime: '2 min read',
    icon: Send,
    title: 'Linking Your Telegram Account Safely Using Single-Use Cryptographic Tokens',
    excerpt:
      'Connect your verified SSoma Dashboard account to our Telegram Customer Bot using a 10-minute SHA-256 hashed one-time code to receive order updates directly in private 1-on-1 chat.',
    href: '/dashboard/settings?tab=telegram',
    cta: 'Open Account Settings',
  },
];

export default function BlogPage() {
  return (
    <div className="ssoma-container py-12 sm:py-16">
      <SitePageHeader
        breadcrumbs={[{ label: 'Home', href: '/' }, { label: 'Blog' }]}
        eyebrow="SSoma Guides & Documentation"
        title="Digital Commerce Guides & Platform Insights"
        subtitle="Practical operational guides on verified digital subscriptions, checkout security, and managing your SSoma deliveries across web and Telegram."
      />

      <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
        {ARTICLES.map((post) => (
          <article
            key={post.title}
            className="ssoma-card-interactive flex flex-col justify-between p-6"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#4F46E5]/20 bg-[#EEF2FF] px-3 py-1 text-xs font-semibold text-[#4F46E5] dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                  <post.icon className="h-3.5 w-3.5" />
                  {post.category}
                </span>
                <span className="text-xs font-medium text-[#475569] dark:text-[#94A3B8]">
                  {post.readTime}
                </span>
              </div>

              <h2 className="mt-4 font-display text-xl font-bold leading-snug text-[#0F172A] dark:text-[#F8FAFC]">
                {post.title}
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
                {post.excerpt}
              </p>
            </div>

            <div className="mt-6 border-t border-[#E2E8F0] pt-4 dark:border-[#273449]">
              <Link
                href={post.href}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#4F46E5] hover:text-[#4338CA] dark:text-[#818CF8] dark:hover:text-[#A5B4FC]"
              >
                {post.cta}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
