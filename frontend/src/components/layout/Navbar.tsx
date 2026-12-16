'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { UserButton } from '@clerk/nextjs';
import {
  ChevronDown,
  Download,
  Globe,
  Moon,
  ReceiptText,
  Search,
  ShieldCheck,
  ShoppingCart,
  Sun,
  User,
  X,
} from 'lucide-react';
import { BrandLogo } from '@/components/layout/BrandLogo';
import { useSsomaAuth } from '@/components/providers/AuthProvider';
import { useCart } from '@/components/providers/CartProvider';
import {
  LOCALE_LABELS,
  useLanguage,
  type SsomaLocale,
} from '@/components/providers/LanguageProvider';
import { useTheme } from '@/components/providers/ThemeProvider';
import { usePwa } from '@/components/pwa/PwaProvider';
import { apiFetch } from '@/lib/api';

const LOCALES: SsomaLocale[] = ['en', 'so', 'ar'];

const LOCALE_SHORT_LABELS: Record<SsomaLocale, string> = {
  en: 'EN',
  so: 'SO',
  ar: 'عربي',
};

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { isConfigured, isSignedIn, getToken } = useSsomaAuth();
  const { itemCount, openCart } = useCart();
  const { locale, setLocale, t } = useLanguage();
  const { toggleTheme } = useTheme();
  const { canShowInstall, openInstallGuide } = usePwa();

  const [langOpen, setLangOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [role, setRole] = useState<string>('CUSTOMER');
  const langMenuRef = useRef<HTMLDivElement>(null);

  // Store-focused navigation (Blog & Contact removed)
  const desktopNavItems = [
    { href: '/', label: 'Store', active: pathname === '/' || pathname === '/products' },
    {
      href: '/categories',
      label: 'Categories',
      active: pathname === '/categories' || Boolean(pathname?.startsWith('/categories/')),
    },
    {
      href: '/products?offers=true',
      label: 'Offers',
      active: false,
    },
  ];

  useEffect(() => {
    let active = true;
    async function checkRole() {
      if (!isSignedIn) {
        setRole('CUSTOMER');
        return;
      }
      try {
        const token = await getToken();
        if (!token) return;
        const me = await apiFetch<{ role: string }>('/customer/me', { token });
        if (active && me.role) setRole(me.role);
      } catch {
        // Ignore transient profile check failure in header
      }
    }
    void checkRole();
    return () => {
      active = false;
    };
  }, [isSignedIn, getToken]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangOpen(false);
      }
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setLangOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const isStaff = role === 'ADMIN' || role === 'SUPER_ADMIN';

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = searchTerm.trim();
    router.push(q ? `/search?q=${encodeURIComponent(q)}` : '/search');
  }

  return (
    <header className="sticky top-0 z-40 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-md transition-colors duration-150 dark:border-[#273449] dark:bg-[#111827]/95 pt-safe">
      <div className="ssoma-container flex h-14 items-center justify-between gap-2 md:h-16 md:gap-4">
        {/* Left: Brand Logo + Store Navigation */}
        <div className="flex min-w-0 shrink-0 items-center gap-3 lg:gap-5">
          <div className="shrink-0">
            <div className="md:hidden">
              <BrandLogo size="sm" />
            </div>
            <div className="hidden md:block">
              <BrandLogo size="sm" showTagline />
            </div>
          </div>

          <nav className="hidden items-center gap-1 lg:flex" aria-label="Store navigation">
            {desktopNavItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`inline-flex h-10 items-center whitespace-nowrap rounded-[10px] px-3 text-[13px] transition-colors ${
                  item.active
                    ? 'bg-[#EEF2FF] font-semibold text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]'
                    : 'font-medium text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]'
                }`}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>

        {/* Center: Desktop Store Search Bar (exact h-10 & rounded-[10px] matching header controls) */}
        <form
          onSubmit={handleSearchSubmit}
          role="search"
          className="relative hidden flex-1 md:block md:max-w-md lg:max-w-xl"
        >
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder={t.nav.searchPlaceholder}
            aria-label="Search digital products"
            className="h-10 w-full rounded-[10px] border border-[#E2E8F0] bg-white pl-10 pr-9 text-[13px] text-[#0F172A] placeholder-[#94A3B8] transition-colors hover:border-[#CBD5E1] focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/15 dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#F8FAFC] dark:placeholder-[#94A3B8]/65 dark:hover:border-[#334155] dark:focus:border-[#818CF8]"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#94A3B8] hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </form>

        {/* Right: Uniform, Vertically-Aligned Utility & Account Controls */}
        <div className="flex shrink-0 items-center gap-1.5 md:gap-2">
          {/* Mobile Search Icon */}
          <Link
            href="/search"
            aria-label="Search products"
            className="ssoma-header-control-icon md:hidden"
          >
            <Search className="h-4 w-4" />
          </Link>

          {/* Install PWA Button (hidden on very narrow mobile to prevent crowding; available in banner & Account) */}
          {canShowInstall && (
            <button
              type="button"
              onClick={openInstallGuide}
              aria-label="Install SSoma App"
              title="Install SSoma App"
              className="ssoma-header-control hidden sm:inline-flex"
            >
              <Download className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
              <span className="hidden xl:inline">Install App</span>
            </button>
          )}

          {/* Cart Control */}
          <button
            type="button"
            onClick={openCart}
            aria-label={`Open shopping cart (${itemCount} items)`}
            className="ssoma-header-control relative !w-9 !px-0 md:!w-auto md:min-w-[40px] md:!px-3"
          >
            <ShoppingCart className="h-4 w-4 text-[#475569] dark:text-[#94A3B8]" />
            <span className="hidden xl:inline">{t.nav.cart}</span>
            {itemCount > 0 && (
              <span className="absolute -right-1 -top-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#4F46E5] px-1 text-[10px] font-bold tabular-nums text-white md:static md:ml-0.5">
                {itemCount}
              </span>
            )}
          </button>

          {/* Authenticated Staff / Orders Controls (unified geometry & border) */}
          {isSignedIn && isStaff && (
            <Link
              href="/admin"
              aria-label="Admin Dashboard"
              className="ssoma-header-control !w-9 !px-0 md:!w-auto md:min-w-[40px] md:!px-3"
            >
              <ShieldCheck className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
              <span className="hidden md:inline">Admin</span>
            </Link>
          )}

          {isSignedIn && (
            <Link
              href="/dashboard"
              aria-label="My Orders"
              className="ssoma-header-control hidden md:inline-flex md:min-w-[40px] md:!px-3"
            >
              <ReceiptText className="h-4 w-4 text-[#475569] dark:text-[#94A3B8]" />
              <span className="hidden xl:inline">Orders</span>
            </Link>
          )}

          {/* Language Selector (Desktop / Tablet, exact same control geometry) */}
          <div ref={langMenuRef} className="relative hidden sm:block">
            <button
              type="button"
              onClick={() => setLangOpen((prev) => !prev)}
              aria-expanded={langOpen}
              aria-label="Select language"
              className="ssoma-header-control !px-2.5 md:!px-3"
            >
              <Globe className="h-4 w-4 text-[#475569] dark:text-[#94A3B8]" />
              <span>{LOCALE_SHORT_LABELS[locale]}</span>
              <ChevronDown className="h-3.5 w-3.5 text-[#94A3B8]" />
            </button>

            {langOpen && (
              <div className="absolute right-0 mt-2 w-36 rounded-[10px] border border-[#E2E8F0] bg-white p-1 shadow-lg dark:border-[#273449] dark:bg-[#111827]">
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
                        ? 'bg-[#EEF2FF] font-semibold text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]'
                        : 'text-[#475569] hover:bg-[#F8FAFC] dark:text-[#94A3B8] dark:hover:bg-[#1E293B]'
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

          {/* Dark Mode Toggle (exact same height, border, radius & visual weight as Sign In / Profile) */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
            title="Switch light / dark theme"
            className="ssoma-header-control-icon"
          >
            <Sun className="hidden h-4 w-4 text-[#818CF8] dark:block" />
            <Moon className="block h-4 w-4 dark:hidden" />
          </button>

          {/* Profile / Sign In Control (aligned in the header directly alongside Dark Mode) */}
          {isSignedIn ? (
            isConfigured ? (
              <div
                aria-label="Account profile"
                className="ssoma-header-control-icon p-0"
              >
                <UserButton
                  appearance={{
                    elements: {
                      rootBox: 'flex h-full w-full items-center justify-center',
                      userButtonBox: 'flex h-full w-full items-center justify-center',
                      userButtonTrigger:
                        'flex h-full w-full items-center justify-center rounded-[9px] focus:outline-none focus:shadow-none',
                      avatarBox: 'h-6 w-6 rounded-[6px] md:h-7 md:w-7 md:rounded-[7px]',
                    },
                  }}
                />
              </div>
            ) : (
              <Link
                href="/dashboard/settings"
                aria-label="Account profile"
                className="ssoma-header-control-icon"
              >
                <User className="h-4 w-4" />
              </Link>
            )
          ) : (
            <Link href="/sign-in" className="ssoma-header-control !px-2.5 md:!px-3.5">
              <User className="hidden h-4 w-4 text-[#475569] dark:text-[#94A3B8] sm:block" />
              <span>{t.nav.signIn}</span>
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
