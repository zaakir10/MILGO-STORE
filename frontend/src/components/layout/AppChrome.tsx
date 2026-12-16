'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { UserAppShell } from '@/components/layout/UserAppShell';
import { CartDrawer } from '@/components/layout/CartDrawer';
import { StoreSearchProvider } from '@/components/providers/StoreSearchProvider';

/**
 * Coordinates application shells cleanly:
 *  1. Admin Console (`/admin*`): Independent role-protected SaaS console.
 *  2. Auth & Offline pages (`/sign-in*`, `/sign-up*`, `/offline`): Distraction-free canvas.
 *  3. All Customer Pages (`/`, `/products*`, `/categories*`, `/search*`, `/dashboard*`, `/profile*`, `/checkout*`):
 *     Unified UserAppShell with minimal header, collapsible desktop sidebar, and mobile drawer.
 */
export function AppChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');
  const isBareRoute =
    pathname.startsWith('/sign-in') ||
    pathname.startsWith('/sign-up') ||
    pathname.startsWith('/forgot-password') ||
    pathname === '/offline';

  if (isAdminRoute || isBareRoute) {
    return (
      <>
        <main className="flex min-h-screen flex-1 flex-col">{children}</main>
        {!isBareRoute && <CartDrawer />}
      </>
    );
  }

  return (
    <StoreSearchProvider>
      <UserAppShell>{children}</UserAppShell>
      <CartDrawer />
    </StoreSearchProvider>
  );
}
