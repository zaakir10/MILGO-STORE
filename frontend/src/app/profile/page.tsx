'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Lock,
  ReceiptText,
  Settings,
  ShoppingBag,
} from 'lucide-react';
import { DashboardSkeleton } from '@/components/dashboard/DashboardPrimitives';
import { useSsomaAuth } from '@/components/providers/AuthProvider';
import { apiFetch } from '@/lib/api';

interface ProfileSummary {
  fullName: string | null;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase() || 'U';
}

export default function UserProfilePage() {
  const { isLoaded, isSignedIn, fullName, imageUrl, getToken } = useSsomaAuth();
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const loadProfile = useCallback(async () => {
    const token = await getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch<ProfileSummary>('/customer/me', { token, cache: 'no-store' });
      setDisplayName(data.fullName ?? fullName ?? '');
    } catch {
      setDisplayName(fullName ?? '');
    } finally {
      setLoading(false);
    }
  }, [getToken, fullName]);

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      setLoading(false);
      return;
    }
    void loadProfile();
  }, [isLoaded, isSignedIn, loadProfile]);

  async function handleSaveName(e: React.FormEvent) {
    e.preventDefault();
    const token = await getToken();
    if (!token) return;
    const trimmed = displayName.trim();
    if (!trimmed) {
      setNotice({ tone: 'error', text: 'Please enter a display name.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const updated = await apiFetch<ProfileSummary>('/customer/me', {
        method: 'PATCH',
        token,
        body: { fullName: trimmed },
      });
      setDisplayName(updated.fullName ?? trimmed);
      setNotice({ tone: 'success', text: 'Display name updated.' });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to save profile.',
      });
    } finally {
      setSaving(false);
    }
  }

  if (!isLoaded || (loading && isSignedIn)) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 lg:py-8">
        <DashboardSkeleton />
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="mx-auto flex min-h-[65vh] w-full max-w-md items-center justify-center px-4 py-12">
        <div className="w-full rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center dark:border-[#273449] dark:bg-[#111827]">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
            <Lock className="h-5 w-5" />
          </span>
          <h1 className="mt-4 font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Sign in to view your profile
          </h1>
          <p className="mt-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
            Access your profile, orders, and preferences.
          </p>
          <div className="mt-6 flex justify-center">
            <Link
              href="/sign-in?redirect_url=/profile"
              className="ssoma-btn-primary !py-2.5 !text-xs"
            >
              Sign In
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const shownName = displayName.trim() || fullName?.trim() || 'SSoma Member';

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 sm:px-6 lg:py-8">
      <div>
        <h1 className="font-display text-xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] sm:text-2xl">
          My Profile
        </h1>
        <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8] sm:text-sm">
          Manage your public display name and quick shortcuts.
        </p>
      </div>

      {notice && (
        <div
          role="status"
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            notice.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
              : 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300'
          }`}
        >
          {notice.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Minimal Profile Identity Card */}
      <form
        onSubmit={handleSaveName}
        className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-[#273449] dark:bg-[#111827] sm:p-6"
      >
        <div className="flex items-center gap-4 border-b border-[#E2E8F0] pb-5 dark:border-[#273449]">
          {imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imageUrl}
              alt={shownName}
              className="h-16 w-16 shrink-0 rounded-2xl object-cover ring-1 ring-[#E2E8F0] dark:ring-[#273449]"
            />
          ) : (
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-[#EEF2FF] font-display text-xl font-bold text-[#4F46E5] dark:bg-[#4F46E5]/20 dark:text-[#818CF8]">
              {getInitials(shownName)}
            </span>
          )}
          <div className="min-w-0">
            <h2 className="truncate font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {shownName}
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
              SSoma Store Member
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-4">
          <div>
            <label htmlFor="profile-display-name" className="ssoma-label">
              Display Name
            </label>
            <input
              id="profile-display-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Enter your display name"
              className="ssoma-input max-w-md"
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              Need email, phone, or app settings? Visit Settings.
            </p>
            <button
              type="submit"
              disabled={saving}
              className="ssoma-btn-primary shrink-0 !py-2.5 !text-xs"
            >
              {saving ? 'Saving...' : 'Save Name'}
            </button>
          </div>
        </div>
      </form>

      {/* Clean Quick Links */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Link
          href="/products"
          className="group flex items-center justify-between rounded-2xl border border-[#E2E8F0] bg-white p-4 transition-colors hover:border-[#4F46E5]/45 dark:border-[#273449] dark:bg-[#111827]"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              <ShoppingBag className="h-4 w-4" />
            </span>
            <span className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Products
            </span>
          </div>
          <ChevronRight className="h-4 w-4 text-[#94A3B8] transition-transform group-hover:translate-x-0.5" />
        </Link>

        <Link
          href="/dashboard"
          className="group flex items-center justify-between rounded-2xl border border-[#E2E8F0] bg-white p-4 transition-colors hover:border-[#4F46E5]/45 dark:border-[#273449] dark:bg-[#111827]"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              <ReceiptText className="h-4 w-4" />
            </span>
            <span className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              My Orders
            </span>
          </div>
          <ChevronRight className="h-4 w-4 text-[#94A3B8] transition-transform group-hover:translate-x-0.5" />
        </Link>

        <Link
          href="/dashboard/settings"
          className="group flex items-center justify-between rounded-2xl border border-[#E2E8F0] bg-white p-4 transition-colors hover:border-[#4F46E5]/45 dark:border-[#273449] dark:bg-[#111827]"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              <Settings className="h-4 w-4" />
            </span>
            <span className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Settings
            </span>
          </div>
          <ChevronRight className="h-4 w-4 text-[#94A3B8] transition-transform group-hover:translate-x-0.5" />
        </Link>
      </div>
    </div>
  );
}
