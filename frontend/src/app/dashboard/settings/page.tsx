'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  HelpCircle,
  KeyRound,
  Lock,
  MessageCircle,
  Moon,
  Smartphone,
  Sun,
  Unlink,
  User as UserIcon,
} from 'lucide-react';
import { usePwa } from '@/components/pwa/PwaProvider';
import {
  ActionModal,
  DashboardSkeleton,
  UnderlineTabs,
} from '@/components/dashboard/DashboardPrimitives';
import { useSsomaAuth } from '@/components/providers/AuthProvider';
import {
  LOCALE_LABELS,
  useLanguage,
  type SsomaLocale,
} from '@/components/providers/LanguageProvider';
import { useTheme } from '@/components/providers/ThemeProvider';
import { apiFetch } from '@/lib/api';
import { CUSTOMER_BOT_USERNAME } from '@/lib/env';
import { formatDateTime } from '@/lib/format';

type SettingsTabId = 'account' | 'telegram';

interface MeData {
  email: string | null;
  fullName: string | null;
  phone: string | null;
  createdAt?: string;
  telegram: {
    linked: boolean;
    account: {
      tgUsername: string | null;
      tgFirstName: string | null;
      linkedAt?: string;
    } | null;
  };
}

interface LinkTokenData {
  token: string;
  expiresAt: string;
  expiresInSeconds: number;
}

const LOCALES: SsomaLocale[] = ['en', 'so', 'ar'];

export default function CustomerSettingsPage() {
  const { isLoaded, isSignedIn, email, fullName, getToken } = useSsomaAuth();
  const { canShowInstall, isStandalone, openInstallGuide } = usePwa();
  const { locale, setLocale } = useLanguage();
  const { toggleTheme } = useTheme();

  const [tab, setTab] = useState<SettingsTabId>('account');
  const [me, setMe] = useState<MeData | null>(null);
  const [loading, setLoading] = useState(true);

  // Editable Account Information
  const [nameInput, setNameInput] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Optional Telegram Connection
  const [issuingToken, setIssuingToken] = useState(false);
  const [linkToken, setLinkToken] = useState<LinkTokenData | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [unlinkModalOpen, setUnlinkModalOpen] = useState(false);
  const [unlinking, setUnlinking] = useState(false);

  const [notice, setNotice] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    try {
      const param = new URLSearchParams(window.location.search).get('tab');
      if (param === 'telegram') {
        setTab('telegram');
      }
    } catch {
      // Ignore query parsing issues
    }
  }, []);

  const loadSettings = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    setLoading(true);
    try {
      const data = await apiFetch<MeData>('/customer/me', { token, cache: 'no-store' });
      setMe(data);
      setNameInput(data.fullName ?? '');
      setPhoneInput(data.phone ?? '');
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to load account settings.',
      });
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      setLoading(false);
      return;
    }
    void loadSettings();
  }, [isLoaded, isSignedIn, loadSettings]);

  async function handleSaveAccount(e: React.FormEvent) {
    e.preventDefault();
    const token = await getToken();
    if (!token) return;
    setSavingProfile(true);
    setNotice(null);
    try {
      const updated = await apiFetch<Partial<MeData>>('/customer/me', {
        method: 'PATCH',
        token,
        body: {
          fullName: nameInput.trim() || undefined,
          phone: phoneInput.trim(),
        },
      });
      setMe((prev) =>
        prev
          ? {
              ...prev,
              fullName: updated.fullName ?? prev.fullName,
              phone: updated.phone ?? prev.phone,
            }
          : prev,
      );
      setNotice({ tone: 'success', text: 'Account settings saved.' });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to save settings.',
      });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleIssueTelegramToken() {
    const token = await getToken();
    if (!token) return;
    setIssuingToken(true);
    setNotice(null);
    try {
      const issued = await apiFetch<LinkTokenData>('/customer/telegram/link-token', {
        method: 'POST',
        token,
        body: {},
      });
      setLinkToken(issued);
      setNotice({
        tone: 'success',
        text: 'Connection code generated. Open Telegram within 10 minutes to finish.',
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to generate Telegram connection code.',
      });
    } finally {
      setIssuingToken(false);
    }
  }

  async function handleConfirmUnlink() {
    const token = await getToken();
    if (!token) return;
    setUnlinking(true);
    try {
      await apiFetch('/customer/telegram', { method: 'DELETE', token });
      setUnlinkModalOpen(false);
      setLinkToken(null);
      await loadSettings();
      setNotice({
        tone: 'success',
        text: 'Telegram notifications disconnected.',
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to disconnect Telegram.',
      });
    } finally {
      setUnlinking(false);
    }
  }

  if (!isLoaded) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 lg:py-8">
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
            Sign in to manage settings
          </h1>
          <p className="mt-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
            Update your account information and shopping preferences.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Link
              href="/sign-in?redirect_url=/dashboard/settings"
              className="ssoma-btn-primary !py-2.5 !text-xs"
            >
              Sign In
            </Link>
            <Link href="/products" className="ssoma-btn-outline !py-2.5 !text-xs">
              Products
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const cleanBotUsername = CUSTOMER_BOT_USERNAME.replace(/^@/, '');

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-4 py-6 sm:px-6 lg:py-8">
      <div>
        <h1 className="font-display text-xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] sm:text-2xl">
          Settings
        </h1>
        <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8] sm:text-sm">
          Manage your account information, display preferences, and optional Telegram updates.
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

      {loading && !me ? (
        <DashboardSkeleton />
      ) : (
        <div className="space-y-6">
          <UnderlineTabs
            tabs={[
              { id: 'account', label: 'Account & Preferences' },
              { id: 'telegram', label: 'Telegram Notifications' },
            ]}
            activeId={tab}
            onChange={(id) => setTab(id as SettingsTabId)}
          />

          {/* ACCOUNT & PREFERENCES TAB */}
          {tab === 'account' && (
            <div className="space-y-5">
              <form
                onSubmit={handleSaveAccount}
                className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-[#273449] dark:bg-[#111827] sm:p-6"
              >
                <div className="flex items-start gap-3 border-b border-[#E2E8F0] pb-4 dark:border-[#273449]">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                    <UserIcon className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Account Information
                    </h2>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                      Used for your order receipts and delivery notifications.
                    </p>
                  </div>
                </div>

                <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="settings-name" className="ssoma-label">
                      Display Name
                    </label>
                    <input
                      id="settings-name"
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      placeholder={fullName || 'Your name'}
                      className="ssoma-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="settings-phone" className="ssoma-label">
                      Phone Number
                    </label>
                    <input
                      id="settings-phone"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      placeholder="e.g. +252 61..."
                      className="ssoma-input"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="settings-email" className="ssoma-label">
                      Email Address
                    </label>
                    <input
                      id="settings-email"
                      readOnly
                      value={me?.email ?? email ?? ''}
                      className="ssoma-input cursor-not-allowed bg-[#F8FAFC] text-[#64748B] dark:bg-[#0B1120] dark:text-[#94A3B8]"
                    />
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4 dark:border-[#273449]">
                  <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    {me?.createdAt ? `Member since ${formatDateTime(me.createdAt)}` : 'SSoma Account'}
                  </span>
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="ssoma-btn-primary !py-2.5 !text-xs"
                  >
                    {savingProfile ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </form>

              {/* Display & Language Preferences */}
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-[#273449] dark:bg-[#111827] sm:p-6">
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Preferences
                </h2>
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-[#273449] dark:bg-[#0B1120]">
                    <div>
                      <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                        Language
                      </p>
                      <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                        Interface display language
                      </p>
                    </div>
                    <select
                      aria-label="Interface language"
                      value={locale}
                      onChange={(e) => setLocale(e.target.value as SsomaLocale)}
                      className="h-9 rounded-[10px] border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-[#0F172A] outline-none dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC]"
                    >
                      {LOCALES.map((loc) => (
                        <option key={loc} value={loc}>
                          {LOCALE_LABELS[loc]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-[#273449] dark:bg-[#0B1120]">
                    <div>
                      <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                        Appearance
                      </p>
                      <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                        Switch between light and dark mode
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={toggleTheme}
                      className="ssoma-header-control !h-9 !px-3"
                    >
                      <Sun className="hidden h-4 w-4 text-[#818CF8] dark:block" />
                      <Moon className="block h-4 w-4 dark:hidden" />
                      <span className="text-xs">Toggle</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Install App & Help Row */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {(canShowInstall || isStandalone) && (
                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-[#273449] dark:bg-[#111827]">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                        <Smartphone className="h-4 w-4" />
                      </span>
                      <div>
                        <p className="text-xs font-bold text-[#0F172A] dark:text-white">
                          {isStandalone ? 'SSoma App Installed' : 'Install SSoma App'}
                        </p>
                        <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                          {isStandalone ? 'Running in app mode.' : 'Add SSoma to your home screen.'}
                        </p>
                      </div>
                    </div>
                    {!isStandalone && (
                      <button
                        type="button"
                        onClick={openInstallGuide}
                        className="ssoma-btn-primary shrink-0 !px-3 !py-2 !text-xs"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Install
                      </button>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-[#273449] dark:bg-[#111827]">
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#16A34A] dark:bg-emerald-950/60 dark:text-emerald-400">
                      <HelpCircle className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-xs font-bold text-[#0F172A] dark:text-white">Need Help?</p>
                      <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                        View common answers and delivery guides.
                      </p>
                    </div>
                  </div>
                  <Link href="/faq" className="ssoma-btn-outline shrink-0 !px-3 !py-2 !text-xs">
                    FAQ
                  </Link>
                </div>
              </div>
            </div>
          )}

          {/* OPTIONAL TELEGRAM NOTIFICATIONS TAB */}
          {tab === 'telegram' && (
            <div className="space-y-5 rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-[#273449] dark:bg-[#111827] sm:p-6">
              <div className="flex items-start gap-3 border-b border-[#E2E8F0] pb-4 dark:border-[#273449]">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                  <MessageCircle className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Telegram Order Updates
                  </h2>
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                    Optionally connect your Telegram account to receive instant private delivery alerts.
                  </p>
                </div>
              </div>

              {me?.telegram.linked && me.telegram.account ? (
                <div className="flex flex-col justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-800/70 dark:bg-emerald-950/40 sm:flex-row sm:items-center">
                  <div className="text-xs">
                    <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                      Telegram Connected
                    </p>
                    <p className="mt-0.5 text-emerald-800 dark:text-emerald-300">
                      {me.telegram.account.tgUsername
                        ? `@${me.telegram.account.tgUsername}`
                        : me.telegram.account.tgFirstName || 'Connected account'}
                      {me.telegram.account.linkedAt
                        ? ` · Connected ${formatDateTime(me.telegram.account.linkedAt)}`
                        : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUnlinkModalOpen(true)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-[10px] border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-800/70 dark:bg-[#111827] dark:text-red-400"
                  >
                    <Unlink className="h-3.5 w-3.5" />
                    Disconnect
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <button
                    type="button"
                    disabled={issuingToken}
                    onClick={() => void handleIssueTelegramToken()}
                    className="ssoma-btn-primary !py-2.5 !text-xs"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    {issuingToken ? 'Generating...' : 'Connect Telegram'}
                  </button>

                  {linkToken && (
                    <div className="space-y-3 rounded-xl border border-[#4F46E5]/20 bg-[#EEF2FF]/70 p-4 text-xs dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/10">
                      <p className="font-semibold text-[#4338CA] dark:text-[#818CF8]">
                        Send this code to @{cleanBotUsername} before{' '}
                        {formatDateTime(linkToken.expiresAt)}:
                      </p>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <code className="flex-1 break-all rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 font-mono font-semibold text-[#0F172A] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#F8FAFC]">
                          /link {linkToken.token}
                        </code>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(`/link ${linkToken.token}`);
                            setCopiedCmd(true);
                            setTimeout(() => setCopiedCmd(false), 1800);
                          }}
                          className="ssoma-btn-outline shrink-0 !py-2 !text-xs"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          {copiedCmd ? 'Copied!' : 'Copy'}
                        </button>
                        <a
                          href={`https://t.me/${cleanBotUsername}?start=link_${encodeURIComponent(
                            linkToken.token,
                          )}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ssoma-btn-primary shrink-0 !py-2 !text-xs"
                        >
                          Open Telegram <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <ActionModal
        open={unlinkModalOpen}
        title="Disconnect Telegram?"
        description="You will stop receiving Telegram order notifications until you reconnect."
        confirmLabel="Disconnect"
        tone="danger"
        busy={unlinking}
        onClose={() => !unlinking && setUnlinkModalOpen(false)}
        onConfirm={() => void handleConfirmUnlink()}
      />
    </div>
  );
}
