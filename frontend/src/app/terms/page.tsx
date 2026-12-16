import React from 'react';
import type { Metadata } from 'next';
import { SitePageHeader } from '@/components/layout/SitePageHeader';

export const metadata: Metadata = {
  title: 'Terms and Conditions',
  description: 'Commercial terms of service governing purchases and digital deliveries on SSoma.',
};

export default function TermsPage() {
  return (
    <div className="ssoma-container max-w-4xl py-12 sm:py-16">
      <SitePageHeader
        breadcrumbs={[{ label: 'Home', href: '/' }, { label: 'Terms & Conditions' }]}
        eyebrow="Legal"
        title="Terms and Conditions"
        subtitle="Effective Date: December 2026"
      />

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
        <section className="ssoma-card p-6">
          <h2 className="text-base font-bold text-[#0F172A] dark:text-slate-100">
            1. Scope of Platform Services
          </h2>
          <p className="mt-2">
            SSoma operates an independent digital products and services reseller platform accessible
            through the SSoma web storefront and official SSoma Telegram bots. By creating an
            account or placing an order, you agree to be bound by these Terms and Conditions.
          </p>
        </section>

        <section className="ssoma-card p-6">
          <h2 className="text-base font-bold text-[#0F172A] dark:text-slate-100">
            2. Account Identity &amp; Access Security
          </h2>
          <p className="mt-2">
            Authentication is managed through Clerk. You are responsible for safeguarding access to
            your authenticated email, social login, and any linked Telegram account. You must not
            share single-use Telegram linking tokens or delivered account credentials with
            unauthorized parties.
          </p>
        </section>

        <section className="ssoma-card p-6">
          <h2 className="text-base font-bold text-[#0F172A] dark:text-slate-100">
            3. Pricing &amp; Payment Verification
          </h2>
          <p className="mt-2">
            All prices are denominated in USD unless explicitly noted otherwise and are snapshotted
            at order creation. An order is considered paid strictly after server-side provider
            verification or explicit administrative verification of your payment reference.
            Submitting falsified, altered, or previously redeemed transaction references or
            blockchain hashes is grounds for immediate order cancellation and account suspension.
          </p>
        </section>

        <section className="ssoma-card p-6">
          <h2 className="text-base font-bold text-[#0F172A] dark:text-slate-100">
            4. Digital Deliveries &amp; Refund Policy
          </h2>
          <p className="mt-2">
            Due to the irrevocable nature of digital license keys, gift card vouchers (COUPON),
            activation URLs (LINK), and pre-provisioned credentials (READY_ACCOUNT), completed
            deliveries that match the product specification are non-refundable once revealed or
            redeemed. If SSoma is unable to fulfill a verified paid order due to upstream stock
            depletion or technical failure, SSoma will either complete fulfillment promptly or issue
            a full refund to the customer.
          </p>
        </section>

        <section className="ssoma-card p-6">
          <h2 className="text-base font-bold text-[#0F172A] dark:text-slate-100">
            5. Acceptable Use of Third-Party Brands
          </h2>
          <p className="mt-2">
            Customers must comply with the end-user terms of the underlying digital service
            provider. For READY_ACCOUNT products, modifying recovery settings or violating provider
            usage limits where prohibited in delivery instructions may void replacement eligibility.
          </p>
        </section>
      </div>
    </div>
  );
}
