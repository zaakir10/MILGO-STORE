'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Lock, Send, ShieldCheck } from 'lucide-react';
import { useLanguage } from '@/components/providers/LanguageProvider';

export function HeroSection({ botUsername }: { botUsername: string }) {
  const { t } = useLanguage();

  return (
    <section className="relative overflow-hidden border-b border-[#E2E8F0] bg-[#F1F5F9] pt-12 pb-14 transition-colors duration-150 dark:border-[#273449] dark:bg-[#111827] sm:pt-16 sm:pb-20">
      <div className="ssoma-container relative z-10">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
          {/* Left Copy Column */}
          <div className="lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#4F46E5]/20 bg-[#EEF2FF] px-3.5 py-1.5 text-xs font-semibold text-[#4338CA] dark:border-[#818CF8]/30 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#818CF8]" />
              <span>{t.hero.badge}</span>
            </div>

            <h1 className="mt-5 font-display text-4xl font-extrabold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] sm:text-5xl lg:text-[3.35rem] lg:leading-[1.08]">
              {t.hero.headline}
            </h1>

            <p className="mt-4 max-w-xl text-base leading-relaxed text-[#475569] dark:text-[#94A3B8] sm:text-lg">
              {t.hero.subtitle}
            </p>

            {/* Primary & Secondary CTAs */}
            <div className="mt-7 flex flex-wrap items-center gap-3.5">
              <Link href="/products" className="ssoma-btn-primary !px-6 !py-3.5 !text-sm">
                {t.hero.primaryCta}
                <ArrowRight className="h-4 w-4" />
              </Link>
              <a href="#how-it-works" className="ssoma-btn-outline !px-6 !py-3.5 !text-sm">
                {t.hero.secondaryCta}
              </a>
            </div>

            {/* Clean Checkmark Highlights */}
            <ul className="mt-8 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {t.hero.highlights.map((label) => (
                <li
                  key={label}
                  className="flex items-center gap-2 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#4F46E5] text-white">
                    <Check className="h-3 w-3" strokeWidth={3} />
                  </span>
                  <span>{label}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Right Visual Studio Card */}
          <div className="lg:col-span-6">
            <div className="relative overflow-hidden rounded-3xl border border-[#E2E8F0] bg-white p-3 shadow-elevated dark:border-[#273449] dark:bg-[#0B1120] sm:p-4">
              <div className="relative overflow-hidden rounded-2xl bg-[#F8FAFC] dark:bg-[#1E293B]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/hero-commerce.jpg"
                  alt="SSoma Digital Commerce Shopping Experience"
                  className="aspect-[4/3] w-full object-cover"
                />

                <div className="border-t border-[#E2E8F0] bg-white px-4 py-3.5 dark:border-[#273449] dark:bg-[#111827] sm:px-5">
                  <div className="grid grid-cols-3 gap-3 text-center sm:text-left">
                    <div>
                      <p className="flex items-center justify-center gap-1 text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] sm:justify-start">
                        <Lock className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#818CF8]" />
                        Encrypted Vault
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        AES-256 protected
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        Sifalo, EVC &amp; Binance
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        Verified USD checkout
                      </p>
                    </div>
                    <div>
                      <a
                        href={`https://t.me/${encodeURIComponent(botUsername)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1 text-xs font-bold text-[#4F46E5] hover:text-[#4338CA] dark:text-[#818CF8] dark:hover:text-[#A5B4FC] sm:justify-start"
                      >
                        <Send className="h-3 w-3" />
                        Telegram Ready
                      </a>
                      <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        Instant bot alerts
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
