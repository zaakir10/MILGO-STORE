'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ChevronDown,
  Globe,
  Grid2X2,
  Headphones,
  Loader2,
  Menu,
  Moon,
  ReceiptText,
  Search,
  ShoppingBag,
  ShoppingCart,
  Sun,
  Wallet,
  X,
} from 'lucide-react';
import { BrandLogo } from '@/components/layout/BrandLogo';
import { UserProfileMenu } from '@/components/layout/UserProfileMenu';
import {
  MobileBottomNav,
  shouldShowMobileBottomNav,
} from '@/components/layout/MobileBottomNav';
import { useCart } from '@/components/providers/CartProvider';
import {
  LOCALE_LABELS,
  useLanguage,
  type SsomaLocale,
} from '@/components/providers/LanguageProvider';
import { useTheme } from '@/components/providers/ThemeProvider';
import { useStoreSearch } from '@/components/providers/StoreSearchProvider';

const LOCALES: SsomaLocale[] = ['en', 'so', 'ar'];

const LOCALE_SHORT: Record<SsomaLocale, string> = {
  en: 'EN',
  so: 'SO',
  ar: 'AR',
};

interface SidebarNavItem {
  id: string;
  href: string;
  label: string;
  icon: React.ElementType;
  match: (pathname: string) => boolean;
}

const SIDEBAR_ITEMS: SidebarNavItem[] = [
  {
    id: 'products',
    href: '/products',
    label: 'Store / Products',
    icon: ShoppingBag,
    match: (p) => p === '/' || p === '/products' || p.startsWith('/products/'),
  },
  {
    id: 'categories',
    href: '/categories',
    label: 'Categories',
    icon: Grid2X2,
    match: (p) => p === '/categories' || p.startsWith('/categories/'),
  },
  {
    id: 'orders',
    href: '/dashboard',
    label: 'My Orders',
    icon: ReceiptText,
    match: (p) => p === '/dashboard' || p.startsWith('/dashboard/orders'),
  },
  {
    id: 'wallet',
    href: '/dashboard/wallet',
    label: 'Wallet',
    icon: Wallet,
    match: (p) => p === '/dashboard/wallet' || p.startsWith('/dashboard/wallet/'),
  },
  {
    id: 'support',
    href: '/faq',
    label: 'Support',
    icon: Headphones,
    match: (p) => p === '/faq' || p.startsWith('/faq/'),
  },
];

export function UserAppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const { itemCount, openCart } = useCart();
  const { locale, setLocale, t } = useLanguage();
  const { toggleTheme } = useTheme();

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const { searchQuery, setSearchQuery, isSearching, triggerImmediateSearch } = useStoreSearch();

  const langMenuRef = useRef<HTMLDivElement>(null);

  // Automatically close mobile drawer when route changes
  useEffect(() => {
    setMobileDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    function onOutsideClick(e: MouseEvent) {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangOpen(false);
      }
    }
    function onEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setLangOpen(false);
        setMobileDrawerOpen(false);
      }
    }
    document.addEventListener('mousedown', onOutsideClick);
    window.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onOutsideClick);
      window.removeEventListener('keydown', onEscape);
    };
  }, []);

  const isStorefrontCatalogRoute = pathname === '/' || pathname === '/products';
  const isDedicatedSearchRoute = pathname === '/search';

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (isStorefrontCatalogRoute) {
      triggerImmediateSearch();
      return;
    }
    router.push(q ? `/products?search=${encodeURIComponent(q)}` : '/products');
  }

  const showBottomNav = shouldShowMobileBottomNav(pathname);
  const showDesktopHeaderSearch = !isDedicatedSearchRoute;
  const showMobileHeaderSearch =
    pathname === '/' || pathname === '/products' || pathname === '/categories';

  const renderSidebarNavLinks = (onNavigate?: () => void) => (
    <nav aria-label="Primary navigation" className="flex-1 space-y-1 px-2.5 py-4">
      {SIDEBAR_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = item.match(pathname);
        return (
          <Link
            key={item.id}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            onClick={onNavigate}
            className={`group relative flex h-10 items-center gap-3 rounded-[10px] px-3 text-[13.5px] transition-colors ${
              active
                ? 'bg-[#EEF2FF] font-semibold text-[#4F46E5] dark:bg-[#5B52F6]/15 dark:text-[#F8FAFC]'
                : 'font-medium text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1A243D] dark:hover:text-[#F8FAFC]'
            }`}
          >
            {active && (
              <span
                aria-hidden="true"
                className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#4F46E5] dark:bg-[#818CF8]"
              />
            )}
            <Icon
              className={`h-[18px] w-[18px] shrink-0 ${
                active
                  ? 'text-[#4F46E5] dark:text-[#818CF8]'
                  : 'text-[#64748B] group-hover:text-[#0F172A] dark:text-[#94A3B8] dark:group-hover:text-[#F8FAFC]'
              }`}
            />
            <span className="truncate">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen w-full bg-[#F8FAFC] text-[#0F172A] transition-colors duration-150 dark:bg-[#0B1120] dark:text-[#F8FAFC]">
      {/* Desktop Fixed Persistent Sidebar (100vh, stays stationary while products scroll) */}
      <aside
        aria-label="User sidebar"
        className="hidden border-r border-[#E2E8F0] bg-white dark:border-[#24324D] dark:bg-[#131C31] lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:h-screen lg:w-[228px] lg:flex-col"
      >
        <div className="flex h-full flex-col overflow-y-auto">
          {/* Sidebar Brand Header */}
          <div className="flex h-16 shrink-0 items-center border-b border-[#E2E8F0] px-4 dark:border-[#24324D]">
            <BrandLogo size="sm" />
          </div>

          {renderSidebarNavLinks()}
        </div>
      </aside>

      {/* Mobile Slide-Over Drawer (Auto-closes on selection) */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-slate-950/55 backdrop-blur-[2px]"
            onClick={() => setMobileDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex h-full w-[272px] max-w-[85vw] flex-col border-r border-[#E2E8F0] bg-white shadow-2xl dark:border-[#24324D] dark:bg-[#131C31] pt-safe pb-safe">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#E2E8F0] px-4 dark:border-[#24324D]">
              <BrandLogo size="sm" />
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] text-[#64748B] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1A243D] dark:hover:text-[#F8FAFC]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {renderSidebarNavLinks(() => setMobileDrawerOpen(false))}

            {itemCount > 0 && (
              <div className="shrink-0 border-t border-[#E2E8F0] p-3 dark:border-[#24324D]">
                <button
                  type="button"
                  onClick={() => {
                    setMobileDrawerOpen(false);
                    openCart();
                  }}
                  className="flex h-10 w-full items-center justify-between rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-[13px] font-medium text-[#0F172A] dark:border-[#24324D] dark:bg-[#0B1120] dark:text-[#F8FAFC]"
                >
                  <span className="flex items-center gap-2">
                    <ShoppingCart className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                    Cart
                  </span>
                  <span className="rounded-full bg-[#4F46E5] px-2 py-0.5 text-[10px] font-bold text-white">
                    {itemCount}
                  </span>
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {/* Right Workspace Column (Offset for fixed 228px desktop sidebar) */}
      <div className="flex min-h-screen min-w-0 flex-1 flex-col lg:pl-[228px]">
        {/* Clean Minimal Header */}
        <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-md transition-colors duration-150 dark:border-[#24324D] dark:bg-[#0B1120]/95 pt-safe">
          <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-2 px-3 sm:px-5 md:h-16 md:gap-4 lg:px-7">
            {/* Mobile Left: Drawer Trigger + SSoma Crest (matches mobile reference) */}
            <div className="flex shrink-0 items-center gap-2 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Open navigation menu"
                className="ssoma-header-control-icon"
              >
                <Menu className="h-4 w-4" />
              </button>
              <Link
                href="/products"
                aria-label="SSoma"
                className="inline-flex items-center gap-2 focus:outline-none"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-[#5B52F6] text-white">
                  <svg viewBox="0 0 36 36" fill="none" aria-hidden="true" className="h-5 w-5">
                    <path
                      d="M12.5 11.5V9.5C12.5 6.74 14.74 4.5 17.5 4.5H18.5C21.26 4.5 23.5 6.74 23.5 9.5V11.5"
                      stroke="#C7D2FE"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                    <path
                      d="M21.9 15.6C21.9 14.3 20.5 13.5 18.2 13.5C15.9 13.5 14.4 14.5 14.4 16C14.4 17.6 15.9 18.2 18.4 18.7C21.1 19.2 22.6 20.1 22.6 22.2C22.6 24.3 20.7 25.6 18 25.6C15.2 25.6 13.4 24.4 13.3 22.5"
                      stroke="#FFFFFF"
                      strokeWidth="2.7"
                      strokeLinecap="round"
                    />
                  </svg>
                </span>
                <span className="font-display text-base font-extrabold tracking-tight text-[#0F172A] dark:text-white">
                  SS<span className="text-[#4F46E5] dark:text-[#818CF8]">oma</span>
                </span>
              </Link>
            </div>

            {/* Desktop Product Search Bar (single search bar; omitted on /search to avoid duplicates) */}
            {showDesktopHeaderSearch && (
              <form
                onSubmit={handleSearchSubmit}
                role="search"
                className="relative hidden flex-1 md:block md:max-w-md lg:max-w-lg"
              >
                {isSearching ? (
                  <Loader2
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#4F46E5] dark:text-[#818CF8]"
                    aria-label="Searching products"
                  />
                ) : (
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]"
                    aria-hidden="true"
                  />
                )}
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.nav.searchPlaceholder}
                  aria-label="Search digital products"
                  className="h-10 w-full rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] pl-10 pr-9 text-[13px] text-[#0F172A] placeholder-[#94A3B8] transition-colors hover:border-[#CBD5E1] focus:border-[#4F46E5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/15 dark:border-[#24324D] dark:bg-[#131C31] dark:text-[#F8FAFC] dark:placeholder-[#94A3B8]/65 dark:hover:border-[#334466] dark:focus:border-[#818CF8]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      triggerImmediateSearch();
                    }}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#94A3B8] hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:hover:bg-[#1A243D] dark:hover:text-[#F8FAFC]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </form>
            )}

            {/* Right Controls: Language Selector, Dark/Light Toggle, Profile Icon, plus Cart Utility */}
            <div className="flex shrink-0 items-center gap-1.5 md:gap-2">
              {!showMobileHeaderSearch && !isDedicatedSearchRoute && (
                <Link
                  href="/products"
                  aria-label="Search products"
                  className="ssoma-header-control-icon md:hidden"
                >
                  <Search className="h-4 w-4" />
                </Link>
              )}

              {/* Language Selector */}
              <div ref={langMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setLangOpen((prev) => !prev)}
                  aria-expanded={langOpen}
                  aria-label="Select language"
                  className="ssoma-header-control !px-2 sm:!px-3"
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

              {/* Dark / Light Mode Toggle */}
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

              {/* Profile Icon / Minimal Dropdown */}
              <UserProfileMenu />

              {/* Cart Utility (Matches desktop reference top-right Cart pill) */}
              <button
                type="button"
                onClick={openCart}
                aria-label={`Open shopping cart (${itemCount} items)`}
                className="ssoma-header-control relative !w-9 !px-0 sm:!w-auto sm:!px-3"
              >
                <ShoppingCart className="h-4 w-4 text-[#475569] dark:text-[#94A3B8]" />
                <span className="hidden md:inline">{t.nav.cart}</span>
                {itemCount > 0 && (
                  <span className="absolute -right-1 -top-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#5B52F6] px-1 text-[10px] font-bold tabular-nums text-white sm:static sm:ml-0.5">
                    {itemCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Mobile App Inline Search Row (directly matches mobile reference layout) */}
          {showMobileHeaderSearch && (
            <div className="px-3 pb-2.5 md:hidden">
              <form onSubmit={handleSearchSubmit} role="search" className="relative">
                {isSearching ? (
                  <Loader2
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#4F46E5] dark:text-[#818CF8]"
                    aria-label="Searching products"
                  />
                ) : (
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]"
                    aria-hidden="true"
                  />
                )}
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search digital products..."
                  aria-label="Search digital products"
                  className="h-10 w-full rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] pl-10 pr-9 text-sm text-[#0F172A] placeholder-[#94A3B8] focus:border-[#4F46E5] focus:bg-white focus:outline-none dark:border-[#24324D] dark:bg-[#131C31] dark:text-[#F8FAFC] dark:placeholder-[#94A3B8]/65"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      triggerImmediateSearch();
                    }}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#94A3B8]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </form>
            </div>
          )}
        </header>

        {/* Main Workspace Canvas */}
        <main
          className={`min-w-0 flex-1 overflow-x-clip bg-[#F8FAFC] transition-colors duration-150 dark:bg-[#0B1120] ${
            showBottomNav ? 'pb-20 lg:pb-0' : ''
          }`}
        >
          {children}
        </main>
      </div>

      {/* Mobile App Fixed Bottom Navigation */}
      <MobileBottomNav />
    </div>
  );
}
