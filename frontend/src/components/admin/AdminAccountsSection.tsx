'use client';

import React, { useMemo, useState } from 'react';
import {
  Ban,
  Bot,
  CheckCircle2,
  Crown,
  DollarSign,
  Lock,
  RefreshCw,
  Shield,
  ShieldCheck,
  ShoppingCart,
  User as UserIcon,
  Users,
} from 'lucide-react';
import {
  ActionModal,
  EmptyStateCard,
  PageHeader,
  PulseStatCard,
  UnderlineTabs,
  type PulseAccent,
} from '@/components/dashboard/DashboardPrimitives';
import { FilterToolbar } from '@/components/dashboard/FilterToolbar';
import { formatDateTime, formatUsd } from '@/lib/format';
import type {
  AccountRole,
  AdminAccountCounts,
  AdminOverviewData,
  AdminUserItem,
} from './types';

export type AccountSectionKey = 'customers' | 'users' | 'admins' | 'super_admins';

interface CategoryConfig {
  section: AccountSectionKey;
  role: AccountRole;
  title: string;
  singular: string;
  subtitle: string;
  badgeTone: 'sky' | 'slate' | 'purple' | 'amber';
  accent: PulseAccent;
  icon: React.ElementType;
  emptyTitle: string;
  emptyDescription: string;
}

const CATEGORY_CONFIGS: Record<AccountSectionKey, CategoryConfig> = {
  customers: {
    section: 'customers',
    role: 'CUSTOMER',
    title: 'Customers',
    singular: 'Customer',
    subtitle:
      'Accounts registered to purchase digital products via storefront checkout or the Telegram shopping bot.',
    badgeTone: 'sky',
    accent: 'sky',
    icon: ShoppingCart,
    emptyTitle: 'No customers match this filter',
    emptyDescription:
      'Registered shopping accounts and Telegram buyers will appear here once signed up.',
  },
  users: {
    section: 'users',
    role: 'USER',
    title: 'Users',
    singular: 'User',
    subtitle:
      'Regular registered accounts without customer shopping or staff administrative privileges.',
    badgeTone: 'slate',
    accent: 'slate',
    icon: UserIcon,
    emptyTitle: 'No regular users in this category',
    emptyDescription:
      'Accounts assigned the regular USER role appear here independently from shopping customers and admins.',
  },
  admins: {
    section: 'admins',
    role: 'ADMIN',
    title: 'Admin Management',
    singular: 'Admin',
    subtitle:
      'Authorized staff operators managing products, categories, suppliers, orders, and customer support.',
    badgeTone: 'purple',
    accent: 'purple',
    icon: Shield,
    emptyTitle: 'No Admin accounts found',
    emptyDescription:
      'Only a Super Admin can promote a verified website Clerk account to the Admin role.',
  },
  super_admins: {
    section: 'super_admins',
    role: 'SUPER_ADMIN',
    title: 'Super Admin Management',
    singular: 'Super Admin',
    subtitle:
      'Highest system-level owners controlling platform settings, security configuration, and role privileges.',
    badgeTone: 'amber',
    accent: 'amber',
    icon: Crown,
    emptyTitle: 'No Super Admin accounts match this filter',
    emptyDescription:
      'Super Admin privileges are provisioned securely via INITIAL_SUPER_ADMIN_CLERK_ID or existing Super Admins.',
  },
};

const SECTION_ORDER: AccountSectionKey[] = ['customers', 'users', 'admins', 'super_admins'];

function resolveCanonicalRole(u: AdminUserItem): AccountRole {
  const raw = u.accountCategory ?? u.role;
  if (raw === 'SUPER_ADMIN' || raw === 'ADMIN' || raw === 'CUSTOMER' || raw === 'USER') {
    return raw;
  }
  return 'USER';
}

function getChannelLabel(u: AdminUserItem): {
  label: string;
  classes: string;
  isTelegramOnly: boolean;
} {
  const isTelegramOnly = u.authSource === 'TELEGRAM' || u.clerkUserId.startsWith('tg:');
  if (isTelegramOnly) {
    return {
      label: 'Telegram',
      classes: 'bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300',
      isTelegramOnly: true,
    };
  }
  if (u.telegramId) {
    return {
      label: 'Web + TG',
      classes: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300',
      isTelegramOnly: false,
    };
  }
  return {
    label: 'Web',
    classes: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
    isTelegramOnly: false,
  };
}

function getRoleBadgeClass(role: AccountRole): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300';
    case 'ADMIN':
      return 'border-[#4F46E5]/25 bg-[#EEF2FF] text-[#4338CA] dark:border-[#818CF8]/30 dark:bg-[#4F46E5]/15 dark:text-[#A5B4FC]';
    case 'CUSTOMER':
      return 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300';
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
}

type PendingAccountAction =
  | {
      kind: 'role';
      user: AdminUserItem;
      nextRole: AccountRole;
    }
  | {
      kind: 'status';
      user: AdminUserItem;
      nextActive: boolean;
    }
  | {
      kind: 'admin_bot';
      user: AdminUserItem;
      nextAllowed: boolean;
    }
  | null;

export function AdminAccountsSection({
  activeSection,
  accounts,
  accountCounts,
  overview,
  myRole,
  myClerkUserId,
  page = 1,
  total,
  limit = 20,
  hasMore = false,
  loadingList,
  onSelectSection,
  onQueryServer,
  onRoleChange,
  onToggleStatus,
  onToggleAdminBot,
  onNavigateHome,
}: {
  activeSection: AccountSectionKey;
  accounts: AdminUserItem[];
  accountCounts: AdminAccountCounts | null;
  overview: AdminOverviewData | null;
  myRole: AccountRole | null;
  myClerkUserId: string | null;
  page?: number;
  total?: number;
  limit?: number;
  hasMore?: boolean;
  loadingList?: boolean;
  onSelectSection: (section: AccountSectionKey) => void;
  onQueryServer: (params: {
    category: AccountRole;
    page?: number;
    search: string;
    status: string;
    channel: string;
  }) => Promise<void> | void;
  onRoleChange: (clerkId: string, role: AccountRole) => Promise<void> | void;
  onToggleStatus: (clerkId: string, isActive: boolean) => Promise<void> | void;
  onToggleAdminBot: (clerkId: string, allowAdminBot: boolean) => Promise<void> | void;
  onNavigateHome: () => void;
}) {
  const cfg = CATEGORY_CONFIGS[activeSection];
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [channelFilter, setChannelFilter] = useState('');
  const [pendingAction, setPendingAction] = useState<PendingAccountAction>(null);
  const [busyAction, setBusyAction] = useState(false);

  const pulse = overview?.customerPulse;

  const counts = useMemo<AdminAccountCounts>(() => {
    if (accountCounts) return accountCounts;
    const customers =
      pulse?.allCustomers ??
      accounts.filter((a) => resolveCanonicalRole(a) === 'CUSTOMER').length;
    const users =
      pulse?.users ?? accounts.filter((a) => resolveCanonicalRole(a) === 'USER').length;
    const admins =
      pulse?.admins ?? accounts.filter((a) => resolveCanonicalRole(a) === 'ADMIN').length;
    const superAdmins =
      pulse?.superAdmins ??
      accounts.filter((a) => resolveCanonicalRole(a) === 'SUPER_ADMIN').length;
    return {
      all: pulse?.total ?? customers + users + admins + superAdmins,
      customers,
      users,
      admins,
      superAdmins,
      active: pulse?.active ?? accounts.filter((a) => a.isActive).length,
      suspended: pulse?.inactive ?? accounts.filter((a) => !a.isActive).length,
    };
  }, [accountCounts, accounts, pulse]);

  // Enforce strict role separation client-side as well so no account ever duplicates across tabs
  const categoryRecords = useMemo(
    () => accounts.filter((u) => resolveCanonicalRole(u) === cfg.role),
    [accounts, cfg.role],
  );

  const filtered = useMemo(() => {
    return categoryRecords.filter((u) => {
      if (statusFilter === 'ACTIVE' && !u.isActive) return false;
      if (statusFilter === 'SUSPENDED' && u.isActive) return false;
      const isTelegramOnly = u.authSource === 'TELEGRAM' || u.clerkUserId.startsWith('tg:');
      if (channelFilter === 'TELEGRAM' && !isTelegramOnly) return false;
      if (channelFilter === 'CLERK' && isTelegramOnly) return false;

      const q = search.trim().toLowerCase();
      if (!q) return true;
      const qHandle = q.replace(/^@+/, '');
      return (
        (u.fullName || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        u.clerkUserId.toLowerCase().includes(q) ||
        (u.telegramId || '').toLowerCase().includes(qHandle) ||
        (u.telegramUsername || '').toLowerCase().includes(qHandle)
      );
    });
  }, [categoryRecords, statusFilter, channelFilter, search]);

  const categoryTotalCount =
    activeSection === 'customers'
      ? counts.customers
      : activeSection === 'users'
        ? counts.users
        : activeSection === 'admins'
          ? counts.admins
          : counts.superAdmins;

  const activeInList = categoryRecords.filter((u) => u.isActive).length;
  const suspendedInList = categoryRecords.filter((u) => !u.isActive).length;
  const pageSpendMinor = categoryRecords.reduce((sum, u) => sum + (u.totalSpendMinor ?? 0), 0);
  const pagePurchases = categoryRecords.reduce((sum, u) => sum + (u.purchaseCount ?? 0), 0);
  const webAccountCount = categoryRecords.filter(
    (u) => !(u.authSource === 'TELEGRAM' || u.clerkUserId.startsWith('tg:')),
  ).length;
  const adminBotCount = categoryRecords.filter((u) => Boolean(u.telegramAdminAllowed)).length;

  function triggerServerSearch(
    nextSearch = search,
    nextStatus = statusFilter,
    nextChannel = channelFilter,
    nextPage = 1,
  ) {
    void onQueryServer({
      category: cfg.role,
      page: nextPage,
      search: nextSearch,
      status: nextStatus,
      channel: nextChannel,
    });
  }

  function handleTabChange(nextId: string) {
    if (!SECTION_ORDER.includes(nextId as AccountSectionKey)) return;
    const nextSec = nextId as AccountSectionKey;
    setSearch('');
    setStatusFilter('');
    setChannelFilter('');
    onSelectSection(nextSec);
  }

  async function confirmPendingAction() {
    if (!pendingAction) return;
    setBusyAction(true);
    try {
      if (pendingAction.kind === 'role') {
        await onRoleChange(pendingAction.user.clerkUserId, pendingAction.nextRole);
      } else if (pendingAction.kind === 'status') {
        await onToggleStatus(pendingAction.user.clerkUserId, pendingAction.nextActive);
      } else if (pendingAction.kind === 'admin_bot') {
        await onToggleAdminBot(pendingAction.user.clerkUserId, pendingAction.nextAllowed);
      }
      setPendingAction(null);
    } finally {
      setBusyAction(false);
    }
  }

  function buildModalProps(): {
    title: string;
    description: string;
    confirmLabel: string;
    tone: 'primary' | 'danger';
  } | null {
    if (!pendingAction) return null;
    const targetName =
      pendingAction.user.fullName ||
      pendingAction.user.email ||
      pendingAction.user.clerkUserId;

    if (pendingAction.kind === 'role') {
      const fromRole = resolveCanonicalRole(pendingAction.user);
      const isEscalation =
        pendingAction.nextRole === 'SUPER_ADMIN' || pendingAction.nextRole === 'ADMIN';
      return {
        title: `Change Role for ${targetName}`,
        description: `Reassign this account from ${fromRole} to ${pendingAction.nextRole}? ${
          pendingAction.nextRole === 'SUPER_ADMIN'
            ? 'Super Admins receive full system-level authority, security settings access, and role management privileges.'
            : pendingAction.nextRole === 'ADMIN'
              ? 'Admins receive operational dashboard permissions without Super Admin role or security override rights.'
              : 'Removing staff roles immediately revokes dashboard and Admin Bot access.'
        }`,
        confirmLabel: `Assign ${pendingAction.nextRole}`,
        tone: isEscalation ? 'primary' : 'danger',
      };
    }

    if (pendingAction.kind === 'status') {
      return {
        title: pendingAction.nextActive
          ? `Reactivate ${targetName}`
          : `Suspend ${targetName}`,
        description: pendingAction.nextActive
          ? 'Restoring active status allows this account to sign in and use SSoma according to its assigned role.'
          : 'Suspending immediately blocks login sessions, orders, and Telegram Admin Bot commands until reactivated.',
        confirmLabel: pendingAction.nextActive ? 'Reactivate Account' : 'Suspend Account',
        tone: pendingAction.nextActive ? 'primary' : 'danger',
      };
    }

    return {
      title: pendingAction.nextAllowed
        ? `Enable Telegram Admin Bot for ${targetName}`
        : `Revoke Telegram Admin Bot for ${targetName}`,
      description: pendingAction.nextAllowed
        ? 'Allows the linked Telegram identity to execute staff commands authorized for their SSoma role.'
        : 'Immediately revokes Telegram Admin Bot command access while keeping their dashboard role intact.',
      confirmLabel: pendingAction.nextAllowed ? 'Authorize Admin Bot' : 'Revoke Bot Access',
      tone: pendingAction.nextAllowed ? 'primary' : 'danger',
    };
  }

  const modalProps = buildModalProps();
  const isSuperAdmin = myRole === 'SUPER_ADMIN';

  if (!isSuperAdmin && (activeSection === 'admins' || activeSection === 'super_admins')) {
    return (
      <div className="space-y-5">
        <PageHeader
          breadcrumbs={[
            { label: 'Dashboard', onClick: onNavigateHome },
            { label: 'Accounts' },
            { label: cfg.title },
          ]}
          title={cfg.title}
          subtitle="Restricted privilege management console."
          badge={{ label: 'Super Admin Only', tone: 'amber' }}
        />
        <EmptyStateCard
          icon={Lock}
          title="Super Admin Authorization Required"
          description="Only authenticated SUPER_ADMIN accounts can access Admin Management or Super Admin Management."
          action={
            <button type="button" onClick={onNavigateHome} className="ssoma-btn-primary !py-2 !text-xs">
              Return to Overview
            </button>
          }
        />
      </div>
    );
  }

  const effectiveTotal = total ?? categoryTotalCount;
  const totalPages = Math.max(1, Math.ceil(effectiveTotal / Math.max(1, limit)));

  const visibleTabs = isSuperAdmin
    ? [
        { id: 'customers', label: 'Customers', count: counts.customers },
        { id: 'users', label: 'Users', count: counts.users },
        { id: 'admins', label: 'Admin Management', count: counts.admins },
        { id: 'super_admins', label: 'Super Admin Management', count: counts.superAdmins },
      ]
    : [
        { id: 'customers', label: 'Customers', count: counts.customers },
        { id: 'users', label: 'Users', count: counts.users },
      ];

  function canEditRoleForUser(u: AdminUserItem): boolean {
    const isSelf = Boolean(u.isSelf || (myClerkUserId && u.clerkUserId === myClerkUserId));
    return isSuperAdmin && !isSelf;
  }

  function canToggleStatusForUser(u: AdminUserItem): boolean {
    const isSelf = Boolean(u.isSelf || (myClerkUserId && u.clerkUserId === myClerkUserId));
    if (isSelf) return false;
    const role = resolveCanonicalRole(u);
    if (role === 'ADMIN' || role === 'SUPER_ADMIN') {
      return isSuperAdmin;
    }
    return myRole === 'ADMIN' || myRole === 'SUPER_ADMIN';
  }

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Accounts' },
          { label: cfg.title },
        ]}
        title={cfg.title}
        subtitle={cfg.subtitle}
        badge={{ label: `${categoryTotalCount} ${cfg.title.toLowerCase()}`, tone: cfg.badgeTone }}
        actions={
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-semibold ${
                isSuperAdmin
                  ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300'
                  : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]'
              }`}
            >
              {isSuperAdmin ? (
                <>
                  <Crown className="h-3.5 w-3.5" />
                  Super Admin Role Control Active
                </>
              ) : (
                <>
                  <Lock className="h-3.5 w-3.5" />
                  Admin View · Role Escalation Locked
                </>
              )}
            </span>
          </div>
        }
      />

      {/* Authorized Account Category Navigation Tabs with Live Counts */}
      <UnderlineTabs
        tabs={visibleTabs}
        activeId={activeSection}
        onChange={handleTabChange}
      />

      {/* Category Pulse KPI Cards */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <PulseStatCard
          label={`Total ${cfg.title}`}
          value={categoryTotalCount}
          sublabel={`${counts.all} total accounts platform-wide`}
          accent={cfg.accent}
          tinted
          icon={cfg.icon}
        />
        <PulseStatCard
          label="Active Accounts"
          value={activeInList}
          sublabel={`In ${cfg.title.toLowerCase()} directory`}
          accent="emerald"
          tinted
          icon={CheckCircle2}
        />
        <PulseStatCard
          label="Suspended"
          value={suspendedInList}
          sublabel={suspendedInList > 0 ? 'Requires staff review' : 'None suspended'}
          accent={suspendedInList > 0 ? 'red' : 'slate'}
          tinted={suspendedInList > 0}
          icon={Ban}
        />
        {activeSection === 'customers' ? (
          <PulseStatCard
            label="Customer Spend"
            value={formatUsd(pageSpendMinor, 'USD')}
            sublabel={`${pagePurchases} paid purchase(s)`}
            accent="amber"
            tinted
            icon={DollarSign}
          />
        ) : activeSection === 'users' ? (
          <PulseStatCard
            label="Website Linked"
            value={webAccountCount}
            sublabel={`${categoryRecords.length - webAccountCount} Telegram-only`}
            accent="purple"
            tinted
            icon={Users}
          />
        ) : activeSection === 'admins' ? (
          <PulseStatCard
            label="Admin Bot Enabled"
            value={adminBotCount}
            sublabel={`Of ${categoryRecords.length} admin account(s)`}
            accent="purple"
            tinted
            icon={Bot}
          />
        ) : (
          <PulseStatCard
            label="Privilege Guard"
            value="Enforced"
            sublabel="Self-edit & escalation locked"
            accent="amber"
            tinted
            icon={ShieldCheck}
          />
        )}
      </div>

      {/* Category Search & Filter Controls */}
      <FilterToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={`Search ${cfg.title.toLowerCase()} by name, email, ID, or @username...`}
        onSubmitSearch={() => triggerServerSearch()}
        selects={[
          {
            id: `status-filter-${activeSection}`,
            label: 'Status',
            value: statusFilter,
            onChange: (val) => {
              setStatusFilter(val);
              triggerServerSearch(search, val, channelFilter);
            },
            options: [
              { value: '', label: 'All statuses' },
              { value: 'ACTIVE', label: 'Active' },
              { value: 'SUSPENDED', label: 'Suspended' },
            ],
          },
          {
            id: `channel-filter-${activeSection}`,
            label: 'Channel',
            value: channelFilter,
            onChange: (val) => {
              setChannelFilter(val);
              triggerServerSearch(search, statusFilter, val);
            },
            options: [
              { value: '', label: 'All channels' },
              { value: 'CLERK', label: 'Website (Clerk)' },
              { value: 'TELEGRAM', label: 'Telegram Only' },
            ],
          },
        ]}
        actions={
          <button
            type="button"
            disabled={loadingList}
            onClick={() => triggerServerSearch()}
            className="ssoma-btn-primary !py-2 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            {loadingList ? 'Loading...' : 'Refresh'}
          </button>
        }
        resultSummary={`${filtered.length} shown of ${categoryTotalCount}`}
      />

      {filtered.length === 0 ? (
        <EmptyStateCard
          icon={cfg.icon}
          title={cfg.emptyTitle}
          description={cfg.emptyDescription}
        />
      ) : (
        <div className="ssoma-dash-card overflow-hidden">
          {/* Mobile Responsive Cards */}
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#273449] md:hidden">
            {filtered.map((u) => {
              const canonicalRole = resolveCanonicalRole(u);
              const channel = getChannelLabel(u);
              const isSelf = Boolean(
                u.isSelf || (myClerkUserId && u.clerkUserId === myClerkUserId),
              );
              const allowRoleEdit = canEditRoleForUser(u);
              const allowStatusEdit = canToggleStatusForUser(u);

              return (
                <div key={u._id} className="space-y-3 p-4 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-semibold text-[#0F172A] dark:text-slate-100">
                          {u.fullName || `SSoma ${cfg.singular}`}
                        </p>
                        <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${channel.classes}`}>
                          {channel.label}
                        </span>
                        {isSelf && (
                          <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                            You
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {u.email || (u.telegramUsername ? `@${u.telegramUsername}` : u.clerkUserId)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        u.isActive
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300'
                      }`}
                    >
                      {u.isActive ? 'Active' : 'Suspended'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-[#273449] dark:bg-[#0B1120]">
                    <div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        {activeSection === 'admins' || activeSection === 'super_admins'
                          ? 'Admin Bot'
                          : 'Activity & Spend'}
                      </p>
                      {activeSection === 'admins' || activeSection === 'super_admins' ? (
                        <p className="font-semibold text-[#0F172A] dark:text-white">
                          {u.telegramAdminAllowed
                            ? 'Authorized'
                            : u.telegramId
                              ? 'Linked (Disabled)'
                              : 'Not Enrolled'}
                        </p>
                      ) : (
                        <>
                          <p className="font-bold tabular-nums text-[#0F172A] dark:text-white">
                            {formatUsd(u.totalSpendMinor ?? 0, 'USD')}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            {u.purchaseCount ?? 0} paid · {u.orderCount ?? 0} total orders
                          </p>
                        </>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Registered
                      </p>
                      <p className="truncate text-[11px] font-medium text-slate-700 dark:text-slate-300">
                        {formatDateTime(u.createdAt)}
                      </p>
                      <p className="truncate font-mono text-[10px] text-slate-400 dark:text-slate-500">
                        {u.telegramId ? `TG ${u.telegramId}` : u.clerkUserId}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    {allowRoleEdit ? (
                      <select
                        aria-label={`Role for ${u.fullName || u.email || u.clerkUserId}`}
                        value={canonicalRole}
                        onChange={(e) => {
                          const nextRole = e.target.value as AccountRole;
                          if (nextRole !== canonicalRole) {
                            setPendingAction({ kind: 'role', user: u, nextRole });
                          }
                        }}
                        className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-[#0F172A] dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-100"
                      >
                        <option value="CUSTOMER">CUSTOMER</option>
                        <option value="USER">USER</option>
                        <option value="ADMIN" disabled={channel.isTelegramOnly}>
                          ADMIN{channel.isTelegramOnly ? ' (Web req.)' : ''}
                        </option>
                        <option value="SUPER_ADMIN" disabled={channel.isTelegramOnly}>
                          SUPER_ADMIN{channel.isTelegramOnly ? ' (Web req.)' : ''}
                        </option>
                      </select>
                    ) : (
                      <span
                        className={`rounded-md border px-2 py-1 text-[10.5px] font-semibold ${getRoleBadgeClass(canonicalRole)}`}
                      >
                        {canonicalRole}
                      </span>
                    )}

                    {isSelf ? (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[10.5px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300">
                        <Lock className="h-3 w-3" /> Self Protected
                      </span>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        {isSuperAdmin &&
                          (canonicalRole === 'ADMIN' || canonicalRole === 'SUPER_ADMIN') &&
                          u.telegramId && (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingAction({
                                  kind: 'admin_bot',
                                  user: u,
                                  nextAllowed: !u.telegramAdminAllowed,
                                })
                              }
                              className="h-9 rounded-lg border border-[#E2E8F0] px-2.5 text-[11px] font-semibold text-[#475569] hover:border-[#4F46E5]/40 hover:text-[#4F46E5] dark:border-[#273449] dark:text-slate-300"
                            >
                              {u.telegramAdminAllowed ? 'Revoke Bot' : 'Allow Bot'}
                            </button>
                          )}
                        {allowStatusEdit ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPendingAction({
                                kind: 'status',
                                user: u,
                                nextActive: !u.isActive,
                              })
                            }
                            className={`h-9 rounded-lg border px-2.5 text-[11px] font-semibold ${
                              u.isActive
                                ? 'border-red-200 text-red-600 hover:bg-red-50 dark:border-red-800/70 dark:text-red-400 dark:hover:bg-red-950/40'
                                : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800/70 dark:text-emerald-300 dark:hover:bg-emerald-950/40'
                            }`}
                          >
                            {u.isActive ? 'Suspend' : 'Activate'}
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-slate-400 dark:text-slate-500">
                            <Lock className="h-3 w-3" /> Super Admin Only
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Directory Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9]/80 text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                <tr>
                  <th className="px-5 py-3">Account</th>
                  <th className="px-4 py-3">Channel &amp; Telegram</th>
                  <th className="px-4 py-3">
                    {activeSection === 'admins' || activeSection === 'super_admins'
                      ? 'Privilege & Bot'
                      : 'Orders & Spend'}
                  </th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Registered</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                {filtered.map((u) => {
                  const canonicalRole = resolveCanonicalRole(u);
                  const channel = getChannelLabel(u);
                  const isSelf = Boolean(
                    u.isSelf || (myClerkUserId && u.clerkUserId === myClerkUserId),
                  );
                  const allowRoleEdit = canEditRoleForUser(u);
                  const allowStatusEdit = canToggleStatusForUser(u);

                  return (
                    <tr
                      key={u._id}
                      className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/50"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2">
                          <p className="font-semibold text-[#0F172A] dark:text-slate-100">
                            {u.fullName || `SSoma ${cfg.singular}`}
                          </p>
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${channel.classes}`}
                          >
                            {channel.label}
                          </span>
                          {isSelf && (
                            <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                              You
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {u.email ||
                            (u.telegramUsername ? `@${u.telegramUsername}` : u.clerkUserId)}
                        </p>
                      </td>

                      <td className="px-4 py-3.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {u.telegramId ? (
                          <span>
                            {u.telegramId}
                            {u.telegramUsername ? ` (@${u.telegramUsername})` : ''}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">Not linked</span>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        {activeSection === 'admins' || activeSection === 'super_admins' ? (
                          <div className="space-y-0.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                u.telegramAdminAllowed
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                              }`}
                            >
                              <Bot className="h-3 w-3" />
                              {u.telegramAdminAllowed
                                ? 'Admin Bot Active'
                                : u.telegramId
                                  ? 'Bot Disabled'
                                  : 'No Bot Link'}
                            </span>
                            {u.roleAssignedAt && (
                              <p className="text-[10px] text-slate-400 dark:text-slate-500">
                                Role set {formatDateTime(u.roleAssignedAt)}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="tabular-nums">
                            <p className="font-bold text-[#0F172A] dark:text-white">
                              {formatUsd(u.totalSpendMinor ?? 0, 'USD')}
                            </p>
                            <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                              {u.purchaseCount ?? 0} paid / {u.orderCount ?? 0} orders
                            </p>
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        {allowRoleEdit ? (
                          <select
                            aria-label={`Role for ${u.fullName || u.email || u.clerkUserId}`}
                            value={canonicalRole}
                            onChange={(e) => {
                              const nextRole = e.target.value as AccountRole;
                              if (nextRole !== canonicalRole) {
                                setPendingAction({ kind: 'role', user: u, nextRole });
                              }
                            }}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-[#0F172A] focus:border-[#4F46E5] focus:outline-none dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-100"
                          >
                            <option value="CUSTOMER">CUSTOMER</option>
                            <option value="USER">USER</option>
                            <option value="ADMIN" disabled={channel.isTelegramOnly}>
                              ADMIN{channel.isTelegramOnly ? ' (Web req.)' : ''}
                            </option>
                            <option value="SUPER_ADMIN" disabled={channel.isTelegramOnly}>
                              SUPER_ADMIN{channel.isTelegramOnly ? ' (Web req.)' : ''}
                            </option>
                          </select>
                        ) : (
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getRoleBadgeClass(canonicalRole)}`}
                          >
                            {canonicalRole}
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                            u.isActive
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300'
                          }`}
                        >
                          {u.isActive ? 'Active' : 'Suspended'}
                        </span>
                      </td>

                      <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400">
                        {formatDateTime(u.createdAt)}
                      </td>

                      <td className="px-5 py-3.5 text-right">
                        {isSelf ? (
                          <span
                            title="Self-privilege changes are disabled for security"
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10.5px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300"
                          >
                            <Lock className="h-3 w-3" /> Protected (You)
                          </span>
                        ) : (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {isSuperAdmin &&
                              (canonicalRole === 'ADMIN' || canonicalRole === 'SUPER_ADMIN') &&
                              u.telegramId && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingAction({
                                      kind: 'admin_bot',
                                      user: u,
                                      nextAllowed: !u.telegramAdminAllowed,
                                    })
                                  }
                                  className="rounded-lg border border-[#E2E8F0] px-2.5 py-1 text-[11px] font-semibold text-[#475569] transition-colors hover:border-[#4F46E5]/40 hover:text-[#4F46E5] dark:border-[#273449] dark:text-slate-300 dark:hover:text-[#818CF8]"
                                >
                                  {u.telegramAdminAllowed ? 'Revoke Bot' : 'Allow Bot'}
                                </button>
                              )}

                            {allowStatusEdit ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingAction({
                                    kind: 'status',
                                    user: u,
                                    nextActive: !u.isActive,
                                  })
                                }
                                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                  u.isActive
                                    ? 'border-red-200 text-red-600 hover:bg-red-50 dark:border-red-800/70 dark:text-red-400 dark:hover:bg-red-950/40'
                                    : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800/70 dark:text-emerald-300 dark:hover:bg-emerald-950/40'
                                }`}
                              >
                                {u.isActive ? 'Suspend' : 'Activate'}
                              </button>
                            ) : (
                              <span
                                title="Only Super Admins can modify privileged accounts or roles"
                                className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-[10.5px] font-medium text-slate-400 dark:border-[#273449] dark:bg-[#0B1120] dark:text-slate-500"
                              >
                                <Lock className="h-3 w-3" /> Super Admin Only
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {(page > 1 || hasMore || totalPages > 1) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white px-4 py-3 text-xs dark:border-[#273449] dark:bg-[#111827]">
          <p className="text-slate-500 dark:text-slate-400">
            Page{' '}
            <span className="font-bold text-[#0F172A] dark:text-white">{page}</span> of{' '}
            <span className="font-semibold text-[#0F172A] dark:text-white">{totalPages}</span>{' '}
            &middot; {effectiveTotal} account(s)
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1 || loadingList}
              onClick={() => triggerServerSearch(search, statusFilter, channelFilter, page - 1)}
              className="ssoma-btn-outline !px-3.5 !py-1.5 !text-xs disabled:opacity-45"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={(!hasMore && page >= totalPages) || loadingList}
              onClick={() => triggerServerSearch(search, statusFilter, channelFilter, page + 1)}
              className="ssoma-btn-primary !px-3.5 !py-1.5 !text-xs disabled:opacity-45"
            >
              Next Page
            </button>
          </div>
        </div>
      )}

      {modalProps && (
        <ActionModal
          open={Boolean(pendingAction)}
          title={modalProps.title}
          description={modalProps.description}
          confirmLabel={modalProps.confirmLabel}
          tone={modalProps.tone}
          busy={busyAction}
          onClose={() => !busyAction && setPendingAction(null)}
          onConfirm={() => void confirmPendingAction()}
        />
      )}
    </div>
  );
}
