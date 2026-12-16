'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Grid2X2, Home, ReceiptText, User } from 'lucide-react';

interface BottomTab {
  href: string;
  label: string;
  icon: React.ElementType;
  match: (pathname: string) => boolean;
}

const MOBILE_TABS: BottomTab[] = [
  {
    href: '/products',
    label: 'Home',
    icon: Home,
    match: (p) => p === '/' || p === '/products' || p === '/search',
  },
  {
    href: '/categories',
    label: 'Categories',
    icon: Grid2X2,
    match: (p) => p === '/categories' || p.startsWith('/categories/'),
  },
  {
    href: '/dashboard',
    label: 'My Orders',
    icon: ReceiptText,
    match: (p) => p === '/dashboard' || p.startsWith('/dashboard/orders'),
  },
  {
    href: '/profile',
    label: 'Account',
    icon: User,
    match: (p) => p.startsWith('/profile') || p.startsWith('/dashboard/settings'),
  },
];

export function shouldShowMobileBottomNav(pathname: string | null): boolean {
  if (!pathname) return false;
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return false;
  if (pathname.startsWith('/sign-in') || pathname.startsWith('/sign-up')) return false;
  if (pathname === '/checkout' || pathname.startsWith('/checkout/')) return false;
  if (pathname.startsWith('/products/') && pathname !== '/products') return false;
  if (pathname === '/offline') return false;
  return true;
}

export function MobileBottomNav() {
  const pathname = usePathname() || '/';
  if (!shouldShowMobileBottomNav(pathname)) return null;

  return (
    <nav
      aria-label="Mobile app navigation"
      className="fixed bottom-0 left-0 right-0 z-40 rounded-t-2xl border-t border-[#E2E8F0] bg-white/95 backdrop-blur-md dark:border-[#24324D] dark:bg-[#131C31]/95 lg:hidden pb-safe"
    >
      <div className="mx-auto grid max-w-lg grid-cols-4 px-2 pt-1.5">
        {MOBILE_TABS.map((item) => {
          const Icon = item.icon;
          const active = item.match(pathname);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={`group flex min-h-[50px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 transition-all active:scale-95 ${
                active
                  ? 'text-[#4F46E5] dark:text-[#818CF8]'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
              }`}
            >
              <span
                className={`flex h-7 w-11 items-center justify-center rounded-xl transition-colors ${
                  active
                    ? 'bg-[#EEF2FF] dark:bg-[#5B52F6]/20'
                    : 'bg-transparent group-hover:bg-[#F1F5F9] dark:group-hover:bg-[#1A243D]'
                }`}
              >
                <Icon className="h-[18px] w-[18px]" strokeWidth={active ? 2.25 : 1.85} />
              </span>
              <span className={`text-[10.5px] leading-tight ${active ? 'font-semibold' : 'font-medium'}`}>
                {item.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
