import React from 'react';
import type { Metadata } from 'next';
import { SitePageHeader } from '@/components/layout/SitePageHeader';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'How SSoma collects, encrypts, and safeguards customer and transaction data.',
};

export default function PrivacyPage() {
  return (
    <div className="ssoma-container max-w-4xl py-12 sm:py-16">
      <SitePageHeader
        breadcrumbs={[{ label: 'Home', href: '/' }, { label: 'Privacy Policy' }]}
        eyebrow="Data Protection"
        title="Privacy Policy"
        subtitle="Effective Date: December 2026"
      />

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
        <section className="ssoma-card p-6">
          <h2 className="text-base font-bold text-[#0F172A] dark:text-slate-100">
            1. Data Minimization &amp; Zero Password Storage
          </h2>
          <p className="mt-2">
            SSoma uses Clerk exclusively for user authentication and session management. SSoma
            never receives or stores your account password in our MongoDB database. We store only
            essential profile attributes (`clerkUserId`, email address, optional display name and
            phone number) required to associate orders and customer support inquiries with your
            account.
          </p>
        </section>

        <section className="ssoma-card p-6">
          <h2 className="text-base font-bold text-[#0F172A] dark:text-slate-100">
            2. Encryption of Digital Deliveries
          </h2>
          <p className="mt-2">
            Delivered vouchers, links, and account credentials are encrypted at rest using
            authenticated AES-256-GCM encryption. Sensitive delivery values are excluded from
            application logs, analytics, and email/push notification bodies, and can only be
            decrypted on-demand by the verified owning customer.
          </p>
        </section>

        <section className="ssoma-card p-6">
          <h2 className="text-base font-bold text-[#0F172A] dark:text-slate-100">
            3. Financial &amp; Security Audit Retention
          </h2>
          <p className="mt-2">
            To prevent fraud, replay attacks, and unauthorized access, SSoma retains transaction
            references, blockchain hashes, order status histories, and administrative audit logs in
            accordance with commercial accounting and cybersecurity requirements. We never store
            private wallet keys or mobile money PINs.
          </p>
        </section>

        <section className="ssoma-card p-6">
          <h2 className="text-base font-bold text-[#0F172A] dark:text-slate-100">
            4. Telegram Account Linking
          </h2>
          <p className="mt-2">
            Linking a Telegram account is optional. When you link Telegram using a single-use token,
            SSoma stores your numeric Telegram user ID (`tgUserId`) and public Telegram handle
            solely to authenticate bot commands and deliver order status updates. You may unlink
            your Telegram account at any time from your Customer Dashboard.
          </p>
        </section>
      </div>
    </div>
  );
}
