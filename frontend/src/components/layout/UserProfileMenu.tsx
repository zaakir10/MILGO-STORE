'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { LogOut, Settings, ShieldCheck, User } from 'lucide-react';
import { useSsomaAuth } from '@/components/providers/AuthProvider';
import { apiFetch } from '@/lib/api';

function getInitials(name: string | null): string {
  const clean = (name || '').trim();
  if (!clean) return 'U';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

/**
 * Minimal user profile control & dropdown.
 * Shows: Avatar, Display Name, My Profile, Settings, Admin Console (authorized ADMIN / SUPER_ADMIN only), and Logout.
 */
export function UserProfileMenu() {
  const { isLoaded, isSignedIn, fullName, imageUrl, getToken, signOut } = useSsomaAuth();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [role, setRole] = useState<string>('CUSTOMER');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    async function loadRole() {
      if (!isSignedIn) {
        if (active) setRole('CUSTOMER');
        return;
      }
      try {
        const token = await getToken();
        if (!token) return;
        const me = await apiFetch<{ role?: string }>('/customer/me', { token });
        if (active && me.role) {
          setRole(me.role);
        }
      } catch {
        // Ignore transient role lookup error
      }
    }
    void loadRole();
    return () => {
      active = false;
    };
  }, [isSignedIn, getToken]);

  useEffect(() => {
    if (!open) return;
    function onOutsideClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onOutsideClick);
    window.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onOutsideClick);
      window.removeEventListener('keydown', onEscape);
    };
  }, [open]);

  if (!isLoaded) {
    return (
      <Link
        href="/sign-in"
        aria-label="Account"
        className="ssoma-header-control-icon"
      >
        <User className="h-4 w-4 opacity-60" />
      </Link>
    );
  }

  if (!isSignedIn) {
    return (
      <Link
        href="/sign-in"
        aria-label="Sign in"
        className="ssoma-header-control !px-2.5 md:!px-3.5"
      >
        <User className="h-4 w-4 text-[#475569] dark:text-[#94A3B8]" />
        <span className="hidden sm:inline">Sign In</span>
      </Link>
    );
  }

  const displayName = fullName?.trim() || 'SSoma Member';
  const initials = getInitials(displayName);
  const isStaff = role === 'ADMIN' || role === 'SUPER_ADMIN';

  async function handleLogout() {
    setSigningOut(true);
    setOpen(false);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Open profile menu"
        className="ssoma-header-control-icon overflow-hidden p-0"
      >
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl}
            alt={displayName}
            className="h-6 w-6 rounded-[6px] object-cover md:h-7 md:w-7 md:rounded-[7px]"
          />
        ) : (
          <span className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-[#EEF2FF] text-[11px] font-bold text-[#4F46E5] dark:bg-[#4F46E5]/20 dark:text-[#818CF8] md:h-7 md:w-7 md:rounded-[7px]">
            {initials}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Account menu"
          className="absolute right-0 mt-2 w-56 rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-lg dark:border-[#24324D] dark:bg-[#131C31]"
        >
          {/* User Avatar + Display Name Only */}
          <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] px-2.5 py-2.5 dark:border-[#24324D]">
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={imageUrl}
                alt={displayName}
                className="h-9 w-9 shrink-0 rounded-lg object-cover ring-1 ring-[#E2E8F0] dark:ring-[#24324D]"
              />
            ) : (
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#EEF2FF] text-xs font-bold text-[#4F46E5] dark:bg-[#4F46E5]/20 dark:text-[#818CF8]">
                {initials}
              </span>
            )}
            <p className="min-w-0 truncate text-[13px] font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              {displayName}
            </p>
          </div>

          <div className="py-1">
            <Link
              href="/profile"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] dark:text-[#CBD5E1] dark:hover:bg-[#1A243D] dark:hover:text-[#F8FAFC]"
            >
              <User className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
              My Profile
            </Link>

            <Link
              href="/dashboard/settings"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] dark:text-[#CBD5E1] dark:hover:bg-[#1A243D] dark:hover:text-[#F8FAFC]"
            >
              <Settings className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
              Settings
            </Link>

            {isStaff && (
              <Link
                href="/admin"
                role="menuitem"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-semibold text-[#4F46E5] transition-colors hover:bg-[#EEF2FF] dark:text-[#818CF8] dark:hover:bg-[#5B52F6]/15"
              >
                <ShieldCheck className="h-4 w-4 shrink-0" />
                Admin Console
              </Link>
            )}
          </div>

          <div className="border-t border-[#E2E8F0] pt-1 dark:border-[#24324D]">
            <button
              type="button"
              role="menuitem"
              disabled={signingOut}
              onClick={() => void handleLogout()}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-950/40"
            >
              <LogOut className="h-4 w-4" />
              {signingOut ? 'Logging out...' : 'Logout'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
