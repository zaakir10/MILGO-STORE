'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Bell,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Globe,
  LogOut,
  Menu,
  Moon,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sun,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  LOCALE_LABELS,
  useLanguage,
  type SsomaLocale,
} from '@/components/providers/LanguageProvider';
import { useSsomaAuth } from '@/components/providers/AuthProvider';
import { useTheme } from '@/components/providers/ThemeProvider';
import { formatDateTime } from '@/lib/format';

export interface DashboardNavItem {
  id: string;
  label: string;
  icon: React.ElementType;
  href?: string;
  badge?: string | number;
  children?: Array<{
    id: string;
    label: string;
    href?: string;
    badge?: string | number;
  }>;
}

export interface DashboardNavSection {
  title: string;
  items: DashboardNavItem[];
}

export interface DashboardNotification {
  _id: string;
  title: string;
  body?: string;
  type?: string;
  isRead?: boolean;
  createdAt?: string;
}

interface DashboardShellProps {
  workspaceName: string;
  workspaceSubtitle: string;
  navSections: DashboardNavSection[];
  activeId: string;
  onSelectNav?: (id: string) => void;
  userEmail?: string | null;
  userName?: string | null;
  userRole?: string | null;
  notifications?: DashboardNotification[];
  unreadCount?: number;
  onMarkAllRead?: () => void;
  onOpenNotifications?: () => void;
  portalSwitch?: {
    href: string;
    label: string;
  };
  children: React.ReactNode;
}

const LOCALES: SsomaLocale[] = ['en', 'so', 'ar'];

export function DashboardShell({
  workspaceName,
  workspaceSubtitle,
  navSections,
  activeId,
  onSelectNav,
  userEmail,
  userName,
  userRole,
  notifications = [],
  unreadCount = 0,
  onMarkAllRead,
  onOpenNotifications,
  portalSwitch,
  children,
}: DashboardShellProps) {
  const { locale, setLocale } = useLanguage();
  const { signOut } = useSsomaAuth();
  const { toggleTheme } = useTheme();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    accounts: true,
    commerce: true,
    catalog: true,
    orders: true,
    settings: false,
  });
  const [langOpen, setLangOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [navSearch, setNavSearch] = useState('');
  const [navSearchOpen, setNavSearchOpen] = useState(false);
  const navSearchRef = useRef<HTMLInputElement>(null);

  const flatSearchEntries = useMemo(() => {
    const list: Array<{
      id: string;
      label: string;
      group: string;
      href?: string;
    }> = [];
    for (const sec of navSections) {
      for (const item of sec.items) {
        if (item.children && item.children.length > 0) {
          for (const sub of item.children) {
            list.push({
              id: sub.id,
              label: sub.label,
              group: `${sec.title} · ${item.label}`,
              href: sub.href,
            });
          }
        } else {
          list.push({
            id: item.id,
            label: item.label,
            group: sec.title,
            href: item.href,
          });
        }
      }
    }
    return list;
  }, [navSections]);

  const navSearchMatches = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    const pool = q
      ? flatSearchEntries.filter(
          (entry) =>
            entry.label.toLowerCase().includes(q) || entry.group.toLowerCase().includes(q),
        )
      : flatSearchEntries;
    return pool.slice(0, 8);
  }, [flatSearchEntries, navSearch]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        navSearchRef.current?.focus();
        setNavSearchOpen(true);
        return;
      }
      if (e.key === 'Escape') {
        setMobileNavOpen(false);
        setLangOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
        setNavSearchOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  function handleNavActivate(id: string, href?: string) {
    setMobileNavOpen(false);
    if (!href && onSelectNav) {
      onSelectNav(id);
    }
  }

  const displayInitials =
    (userName || userEmail || 'SS')
      .split(/\s+|@/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('')
      .slice(0, 2) || 'SS';

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col">
      {/* Workspace Brand Crest */}
      <div className="flex h-14 shrink-0 items-center justify-between px-4">
        <Link
          href="/"
          className="group flex items-center gap-2.5 focus:outline-none"
          title="Visit SSoma Storefront"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#4F46E5] text-white shadow-sm ring-1 ring-black/5 dark:ring-white/10">
            <svg viewBox="0 0 36 36" fill="none" aria-hidden="true" className="h-5 w-5">
              <path
                d="M12.5 11.5V9.5C12.5 6.74 14.74 4.5 17.5 4.5H18.5C21.26 4.5 23.5 6.74 23.5 9.5V11.5"
                stroke="#C7D2FE"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              <path
                d="M21.9 15.6C21.9 14.3 20.5 13.5 18.2 13.5C15.9 13.5 14.4 14.5 14.4 16C14.4 17.6 15.9 18.2 18.4 18.7C21.1 19.2 22.6 20.1 22.6 22.2C22.6 24.3 20.7 25.6 18 25.6C15.2 25.6 13.4 24.4 13.3 22.5"
                stroke="#FFFFFF"
                strokeWidth="2.8"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-bold tracking-tight text-[#0F172A] dark:text-white">
              {workspaceName}
            </p>
            <p className="truncate text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {workspaceSubtitle}
            </p>
          </div>
        </Link>

        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close navigation drawer"
          className="rounded-lg p-1.5 text-slate-500 hover:bg-black/5 dark:text-slate-400 dark:hover:bg-white/10 lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Grouped Navigation Sections */}
      <nav aria-label="Dashboard navigation" className="flex-1 space-y-5 overflow-y-auto px-3 py-3">
        {navSections.map((section) => (
          <div key={section.title}>
            <p className="mb-1.5 px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-500/80 dark:text-slate-500">
              {section.title}
            </p>
            <div className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                const hasChildren = Boolean(item.children?.length);
                const childActive = hasChildren && item.children!.some((c) => c.id === activeId);
                const isActive = activeId === item.id;
                const expanded = expandedGroups[item.id] ?? childActive;

                if (hasChildren) {
                  return (
                    <div key={item.id}>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedGroups((prev) => ({
                            ...prev,
                            [item.id]: !expanded,
                          }))
                        }
                        className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[13px] font-medium transition-colors ${
                          childActive
                            ? 'font-semibold text-[#4F46E5] dark:text-[#818CF8]'
                            : 'text-[#475569] hover:bg-[#E2E8F0]/70 hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon className="h-4 w-4 shrink-0 opacity-85" />
                          <span>{item.label}</span>
                        </span>
                        {expanded ? (
                          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 opacity-60" />
                        )}
                      </button>

                      {expanded && (
                        <div className="mt-0.5 space-y-0.5 pl-6">
                          {item.children!.map((sub) => {
                            const subActive = activeId === sub.id;
                            const classes = `flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-[13px] transition-all ${
                              subActive
                                ? 'bg-[#4F46E5] font-semibold text-white shadow-sm'
                                : 'font-medium text-[#475569] hover:bg-[#E2E8F0]/70 hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]'
                            }`;
                            return sub.href ? (
                              <Link
                                key={sub.id}
                                href={sub.href}
                                onClick={() => setMobileNavOpen(false)}
                                className={classes}
                              >
                                <span>{sub.label}</span>
                                {sub.badge !== undefined && (
                                  <span
                                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                                      subActive
                                        ? 'bg-white/20 text-white'
                                        : 'bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                    }`}
                                  >
                                    {sub.badge}
                                  </span>
                                )}
                              </Link>
                            ) : (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() => handleNavActivate(sub.id)}
                                className={classes}
                              >
                                <span>{sub.label}</span>
                                {sub.badge !== undefined && (
                                  <span
                                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                                      subActive
                                        ? 'bg-white/20 text-white'
                                        : 'bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                    }`}
                                  >
                                    {sub.badge}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                }

                const baseClasses = `flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-[13px] transition-all ${
                  isActive
                    ? 'bg-[#4F46E5] font-semibold text-white shadow-sm'
                    : 'font-medium text-[#475569] hover:bg-[#E2E8F0]/70 hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]'
                }`;

                return item.href ? (
                  <Link
                    key={item.id}
                    href={item.href}
                    onClick={() => setMobileNavOpen(false)}
                    className={baseClasses}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge !== undefined && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </Link>
                ) : (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavActivate(item.id)}
                    className={baseClasses}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge !== undefined && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom Storefront Link */}
      <div className="pb-safe shrink-0 border-t border-[#E2E8F0] p-3 dark:border-[#273449]">
        <Link
          href="/"
          onClick={() => setMobileNavOpen(false)}
          className="flex min-h-[40px] items-center justify-between rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:border-[#4F46E5]/40 hover:text-[#4F46E5] dark:border-[#273449] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:hover:border-[#818CF8]/50 dark:hover:text-[#818CF8]"
        >
          <span>Open SSoma Store</span>
          <ExternalLink className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#818CF8]" />
        </Link>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full bg-[#F8FAFC] text-[#0F172A] transition-colors duration-150 dark:bg-[#0B1120] dark:text-[#F8FAFC]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-[248px] shrink-0 border-r border-[#E2E8F0] bg-[#F1F5F9] dark:border-[#273449] dark:bg-[#111827] lg:block">
        <div className="sticky top-0 h-screen">{renderSidebarContent()}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-[#E2E8F0] bg-[#F1F5F9] shadow-xl dark:border-[#273449] dark:bg-[#111827]">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Right Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Minimal SaaS Topbar */}
        <header className="pt-safe sticky top-0 z-30 flex min-h-[56px] shrink-0 items-center justify-between border-b border-[#E2E8F0] bg-white px-3.5 dark:border-[#273449] dark:bg-[#111827] sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open dashboard menu"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 truncate">
              <span className="truncate text-sm font-semibold text-[#0F172A] dark:text-white">
                {userName || workspaceName}
              </span>
              {userRole && userRole !== 'CUSTOMER' && userRole !== 'USER' && (
                <span className="hidden rounded-md bg-[#EEF2FF] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8] sm:inline-block">
                  {userRole}
                </span>
              )}
            </div>

            {/* Quick Section Jump Search */}
            <div className="relative hidden md:block">
              <div className="flex h-9 w-56 items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs focus-within:border-[#4F46E5] dark:border-[#273449] dark:bg-[#0B1120] dark:focus-within:border-[#818CF8] xl:w-64">
                <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <input
                  ref={navSearchRef}
                  type="text"
                  value={navSearch}
                  onFocus={() => setNavSearchOpen(true)}
                  onBlur={() => setTimeout(() => setNavSearchOpen(false), 160)}
                  onChange={(e) => {
                    setNavSearch(e.target.value);
                    setNavSearchOpen(true);
                  }}
                  placeholder="Jump to module..."
                  aria-label="Jump to dashboard module"
                  className="w-full bg-transparent text-xs text-[#0F172A] placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
                />
                <kbd className="hidden rounded border border-slate-200 bg-white px-1 py-0.5 font-mono text-[9.5px] text-slate-400 dark:border-slate-700 dark:bg-slate-800 xl:inline-block">
                  Ctrl K
                </kbd>
              </div>

              {navSearchOpen && navSearchMatches.length > 0 && (
                <div className="absolute left-0 top-full z-50 mt-1.5 w-72 rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-xl dark:border-[#273449] dark:bg-[#111827]">
                  <p className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Quick Navigation
                  </p>
                  {navSearchMatches.map((m) =>
                    m.href ? (
                      <Link
                        key={m.id}
                        href={m.href}
                        onMouseDown={() => {
                          setNavSearch('');
                          setNavSearchOpen(false);
                        }}
                        className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs text-slate-700 hover:bg-[#EEF2FF] hover:text-[#4F46E5] dark:text-slate-200 dark:hover:bg-[#4F46E5]/15 dark:hover:text-[#818CF8]"
                      >
                        <span className="font-medium">{m.label}</span>
                        <span className="text-[10px] text-slate-400">{m.group}</span>
                      </Link>
                    ) : (
                      <button
                        key={m.id}
                        type="button"
                        onMouseDown={() => {
                          handleNavActivate(m.id);
                          setNavSearch('');
                          setNavSearchOpen(false);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-700 hover:bg-[#EEF2FF] hover:text-[#4F46E5] dark:text-slate-200 dark:hover:bg-[#4F46E5]/15 dark:hover:text-[#818CF8]"
                      >
                        <span className="font-medium">{m.label}</span>
                        <span className="text-[10px] text-slate-400">{m.group}</span>
                      </button>
                    ),
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {portalSwitch && (
              <Link
                href={portalSwitch.href}
                className="hidden items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] transition-colors hover:border-[#4F46E5]/40 hover:text-[#4F46E5] dark:border-[#273449] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:hover:border-[#818CF8]/50 dark:hover:text-[#818CF8] sm:inline-flex"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#818CF8]" />
                {portalSwitch.label}
              </Link>
            )}

            {/* Language Selector */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setLangOpen((v) => !v);
                  setNotifOpen(false);
                  setProfileOpen(false);
                }}
                aria-label="Change dashboard language"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 dark:border-slate-700 dark:bg-[#111827] dark:text-slate-200 dark:hover:border-slate-600"
              >
                <Globe className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                <span className="hidden sm:inline">{LOCALE_LABELS[locale]}</span>
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              </button>

              {langOpen && (
                <div className="absolute right-0 mt-1.5 w-36 rounded-xl border border-slate-200 bg-white p-1 text-slate-800 shadow-lg dark:border-slate-700 dark:bg-[#111827] dark:text-slate-200">
                  {LOCALES.map((loc) => (
                    <button
                      key={loc}
                      type="button"
                      onClick={() => {
                        setLocale(loc);
                        setLangOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium ${
                        locale === loc
                          ? 'bg-[#EEF2FF] font-semibold text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{LOCALE_LABELS[loc]}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Notification Bell Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setLangOpen(false);
                  setProfileOpen(false);
                }}
                aria-label="Toggle notifications"
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-[#475569] transition-colors hover:border-[#4F46E5]/40 hover:text-[#4F46E5] dark:border-[#273449] dark:bg-[#1E293B] dark:text-[#94A3B8] dark:hover:border-[#818CF8]/50 dark:hover:text-[#818CF8]"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#4F46E5] ring-2 ring-white dark:bg-[#818CF8] dark:ring-[#1E293B]" />
                )}
              </button>

              {notifOpen && (
                <div className="fixed right-3 top-14 z-50 w-[calc(100vw-24px)] rounded-2xl border border-slate-200 bg-white text-slate-800 shadow-xl dark:border-slate-700 dark:bg-[#111827] dark:text-slate-200 sm:absolute sm:right-0 sm:top-full sm:mt-1.5 sm:w-80">
                  <div className="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-3 dark:border-[#273449]">
                    <span className="text-xs font-bold text-[#0F172A] dark:text-white">
                      Notifications {unreadCount > 0 ? `(${unreadCount})` : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      {unreadCount > 0 && onMarkAllRead && (
                        <button
                          type="button"
                          onClick={onMarkAllRead}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
                        >
                          <CheckCheck className="h-3 w-3" />
                          Mark read
                        </button>
                      )}
                      {onOpenNotifications && (
                        <button
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            onOpenNotifications();
                          }}
                          className="text-[11px] font-medium text-slate-500 hover:text-[#0F172A] dark:text-slate-400 dark:hover:text-white"
                        >
                          View all
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <p className="p-5 text-center text-xs text-slate-500 dark:text-slate-400">
                        You are all caught up.
                      </p>
                    ) : (
                      notifications.slice(0, 6).map((n) => (
                        <div
                          key={n._id}
                          className={`px-4 py-3 text-xs ${
                            n.isRead ? 'opacity-70' : 'bg-[#EEF2FF]/60 dark:bg-[#4F46E5]/10'
                          }`}
                        >
                          <p className="font-semibold text-[#0F172A] dark:text-slate-100">
                            {n.title}
                          </p>
                          {n.body && (
                            <p className="mt-0.5 line-clamp-2 text-slate-600 dark:text-slate-400">
                              {n.body}
                            </p>
                          )}
                          <p className="mt-1 text-[10px] text-slate-400 dark:text-slate-500">
                            {formatDateTime(n.createdAt)}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Global Theme Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              title="Switch light / dark theme"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-[#475569] transition-colors hover:border-[#4F46E5]/40 hover:text-[#4F46E5] dark:border-[#273449] dark:bg-[#1E293B] dark:text-[#94A3B8] dark:hover:border-[#818CF8]/50 dark:hover:text-[#818CF8]"
            >
              <Sun className="hidden h-4 w-4 text-amber-400 dark:block" />
              <Moon className="block h-4 w-4 dark:hidden" />
            </button>

            {/* User Avatar & Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((v) => !v);
                  setLangOpen(false);
                  setNotifOpen(false);
                }}
                aria-label="Open account menu"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#4F46E5]/25 bg-[#EEF2FF] text-xs font-bold text-[#4F46E5] transition-colors hover:bg-[#4F46E5]/15 dark:border-[#818CF8]/30 dark:bg-[#1E293B] dark:text-[#818CF8] dark:hover:bg-[#4F46E5]/20"
              >
                {displayInitials}
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-1.5 w-60 rounded-2xl border border-slate-200 bg-white p-1.5 text-slate-800 shadow-xl dark:border-slate-700 dark:bg-[#111827] dark:text-slate-200">
                  <div className="border-b border-[#E2E8F0] px-3 py-2.5 dark:border-[#273449]">
                    <p className="truncate text-xs font-bold text-[#0F172A] dark:text-white">
                      {userName || 'SSoma Account'}
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {userEmail || 'Signed in'}
                    </p>
                  </div>

                  <div className="py-1">
                    <Link
                      href="/dashboard"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <UserIcon className="h-3.5 w-3.5 text-slate-400" />
                      Customer Dashboard
                    </Link>
                    <Link
                      href="/dashboard/settings"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <SettingsIcon className="h-3.5 w-3.5 text-slate-400" />
                      Account &amp; Telegram Settings
                    </Link>
                    {portalSwitch && (
                      <Link
                        href={portalSwitch.href}
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <ShieldCheck className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#818CF8]" />
                        {portalSwitch.label}
                      </Link>
                    )}
                  </div>

                  <div className="border-t border-[#E2E8F0] pt-1 dark:border-[#273449]">
                    <button
                      type="button"
                      onClick={() => void signOut()}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Sign Out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <main className="mx-auto w-full max-w-[1360px] flex-1 overflow-x-hidden px-3.5 py-5 sm:px-6 sm:py-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
