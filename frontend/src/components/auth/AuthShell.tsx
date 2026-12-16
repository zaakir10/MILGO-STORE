'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown, Globe, Moon, ShieldCheck, Sun } from 'lucide-react';
import { BrandLogo } from '@/components/layout/BrandLogo';
import {
  LOCALE_LABELS,
  useLanguage,
  type SsomaLocale,
} from '@/components/providers/LanguageProvider';
import { useTheme } from '@/components/providers/ThemeProvider';

const LOCALES: SsomaLocale[] = ['en', 'so', 'ar'];

const LOCALE_SHORT: Record<SsomaLocale, string> = {
  en: 'EN',
  so: 'SO',
  ar: 'AR',
};

interface AuthShellProps {
  headline: string;
  subtitle: string;
  highlights?: string[];
  children: React.ReactNode;
}

export function AuthShell({
  headline,
  subtitle,
  highlights = ['Secure & Fast Access', 'Verified Digital Products', 'Instant Delivery'],
  children,
}: AuthShellProps) {
  const { locale, setLocale } = useLanguage();
  const { toggleTheme } = useTheme();
  const [langOpen, setLangOpen] = useState(false);
  const langRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onOutside(e: MouseEvent) {
      if (langRef.current && !langRef.current.contains(e.target as Node)) {
        setLangOpen(false);
      }
    }
    function onEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setLangOpen(false);
    }
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onEsc);
    };
  }, []);

  return (
    <div className="relative flex min-h-screen w-full flex-col overflow-x-clip bg-[#F8FAFC] text-[#0F172A] transition-colors duration-150 dark:bg-[#0B1120] dark:text-[#F8FAFC]">
      {/* Subtle Atmospheric Backdrop Blobs (Minimalist Light & Dark Safe) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-24 -top-24 h-80 w-80 rounded-full bg-[#4F46E5]/[0.07] blur-3xl dark:bg-[#5B52F6]/[0.14]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 right-0 h-80 w-80 rounded-full bg-[#6366F1]/[0.06] blur-3xl dark:bg-[#4F46E5]/[0.1]"
      />

      {/* Minimal Top Bar */}
      <header className="relative z-20 pt-safe">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <BrandLogo size="sm" showTagline />

          <div className="flex items-center gap-2">
            {/* Language Switcher */}
            <div ref={langRef} className="relative">
              <button
                type="button"
                onClick={() => setLangOpen((prev) => !prev)}
                aria-expanded={langOpen}
                aria-label="Select language"
                className="ssoma-header-control !h-9 !px-2.5 sm:!h-10 sm:!px-3"
              >
                <Globe className="h-4 w-4 text-[#475569] dark:text-[#94A3B8]" />
                <span>{LOCALE_SHORT[locale]}</span>
                <ChevronDown className="hidden h-3.5 w-3.5 text-[#94A3B8] sm:block" />
              </button>

              {langOpen && (
                <div className="absolute right-0 mt-2 w-36 rounded-xl border border-[#E2E8F0] bg-white p-1 shadow-lg dark:border-[#24324D] dark:bg-[#131C31]">
                  {LOCALES.map((loc) => (
                    <button
                      key={loc}
                      type="button"
                      onClick={() => {
                        setLocale(loc);
                        setLangOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors ${
                        locale === loc
                          ? 'bg-[#EEF2FF] font-semibold text-[#4F46E5] dark:bg-[#5B52F6]/15 dark:text-[#818CF8]'
                          : 'text-[#475569] hover:bg-[#F8FAFC] dark:text-[#94A3B8] dark:hover:bg-[#1A243D]'
                      }`}
                    >
                      <span>{LOCALE_LABELS[loc]}</span>
                      {locale === loc && (
                        <span className="h-1.5 w-1.5 rounded-full bg-[#4F46E5] dark:bg-[#818CF8]" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Light / Dark Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              title="Switch light / dark theme"
              className="ssoma-header-control-icon !h-9 !w-9 sm:!h-10 sm:!w-10"
            >
              <Sun className="hidden h-4 w-4 text-[#818CF8] dark:block" />
              <Moon className="block h-4 w-4 dark:hidden" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Centered Auth Grid (Compact on Mobile, Balanced Two-Column on Desktop) */}
      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-6 sm:px-6 sm:py-10">
        <div className="mx-auto grid w-full max-w-5xl grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-12">
          {/* Desktop Brand Narrative Side */}
          <div className="hidden lg:col-span-5 lg:block">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#4F46E5]/20 bg-[#EEF2FF] px-3 py-1 text-xs font-semibold text-[#4F46E5] dark:border-[#818CF8]/25 dark:bg-[#5B52F6]/15 dark:text-[#A5B4FC]">
              <ShieldCheck className="h-3.5 w-3.5" />
              SSoma Digital Marketplace
            </span>

            <h1 className="mt-5 font-display text-4xl font-extrabold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              {headline}
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              {subtitle}
            </p>

            <ul className="mt-7 space-y-3">
              {highlights.map((item) => (
                <li
                  key={item}
                  className="flex items-center gap-3 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#4F46E5] text-white dark:bg-[#5B52F6]">
                    <Check className="h-3 w-3" strokeWidth={3} />
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>

            <p className="mt-8 text-xs text-[#64748B] dark:text-[#94A3B8]">
              Looking for support?{' '}
              <Link href="/faq" className="font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]">
                Visit Help &amp; FAQ
              </Link>
            </p>
          </div>

          {/* Centered Form Card Column */}
          <div className="mx-auto w-full max-w-[440px] lg:col-span-7 lg:ml-auto lg:mr-0">
            <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-[0_14px_34px_-16px_rgba(15,23,42,0.12)] transition-colors dark:border-[#24324D] dark:bg-[#131C31] dark:shadow-[0_20px_40px_-20px_rgba(0,0,0,0.65)] sm:p-7">
              {children}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

export function GoogleLogoIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[18px] w-[18px] shrink-0">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}
