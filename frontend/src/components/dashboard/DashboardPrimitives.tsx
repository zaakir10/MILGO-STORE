'use client';

import React from 'react';
import Link from 'next/link';

export type PulseAccent = 'sky' | 'emerald' | 'amber' | 'purple' | 'red' | 'slate';

const ACCENT_MAP: Record<PulseAccent, { border: string; icon: string; ring: string; bg: string }> = {
  sky: {
    border: 'border-l-[#0EA5E9]',
    icon: 'text-[#0284C7] dark:text-sky-400',
    ring: 'ring-[#0EA5E9]/30',
    bg: 'bg-[#F0F9FF]/60 dark:bg-sky-950/35',
  },
  emerald: {
    border: 'border-l-[#10B981]',
    icon: 'text-[#059669] dark:text-emerald-400',
    ring: 'ring-[#10B981]/30',
    bg: 'bg-[#ECFDF5]/60 dark:bg-emerald-950/35',
  },
  amber: {
    border: 'border-l-[#D97706]',
    icon: 'text-[#D97706] dark:text-amber-400',
    ring: 'ring-[#D97706]/30',
    bg: 'bg-[#FFFBEB]/60 dark:bg-amber-950/35',
  },
  purple: {
    border: 'border-l-[#4F46E5]',
    icon: 'text-[#4F46E5] dark:text-[#818CF8]',
    ring: 'ring-[#4F46E5]/30 dark:ring-[#818CF8]/30',
    bg: 'bg-[#EEF2FF]/70 dark:bg-[#4F46E5]/15',
  },
  red: {
    border: 'border-l-[#EF4444]',
    icon: 'text-[#DC2626] dark:text-red-400',
    ring: 'ring-[#EF4444]/30',
    bg: 'bg-[#FEF2F2]/60 dark:bg-red-950/35',
  },
  slate: {
    border: 'border-l-slate-400 dark:border-l-slate-500',
    icon: 'text-slate-600 dark:text-slate-400',
    ring: 'ring-slate-300 dark:ring-slate-600',
    bg: 'bg-slate-50/70 dark:bg-slate-800/40',
  },
};

export interface PulseStatCardProps {
  label: string;
  value: string | number;
  sublabel?: string;
  accent?: PulseAccent;
  tinted?: boolean;
  icon?: React.ElementType;
  active?: boolean;
  onClick?: () => void;
}

/**
 * Left-accented SaaS pulse KPI card supporting balanced Light & Dark modes.
 */
export function PulseStatCard({
  label,
  value,
  sublabel,
  accent = 'purple',
  tinted = false,
  icon: Icon,
  active = false,
  onClick,
}: PulseStatCardProps) {
  const styles = ACCENT_MAP[accent];
  const baseClass = `ssoma-dash-card group flex flex-col justify-between rounded-2xl border border-slate-200/90 border-l-[3px] ${styles.border} ${
    tinted ? styles.bg : 'bg-white dark:bg-[#111827]'
  } p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all duration-150 dark:border-[#273449] ${
    onClick ? 'cursor-pointer hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-sm dark:hover:border-slate-700' : ''
  } ${active ? `ring-2 ${styles.ring}` : ''}`;

  const content = (
    <>
      <div className="flex items-center gap-1.5">
        {Icon && <Icon className={`h-3.5 w-3.5 shrink-0 ${styles.icon}`} aria-hidden="true" />}
        <span className="truncate text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {label}
        </span>
      </div>
      <div className="mt-2.5">
        <p className="text-2xl font-bold tracking-tight tabular-nums text-[#0F172A] dark:text-white">
          {value}
        </p>
        {sublabel && (
          <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
            {sublabel}
          </p>
        )}
      </div>
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={baseClass}>
        {content}
      </button>
    );
  }

  return <div className={baseClass}>{content}</div>;
}

export interface PageHeaderProps {
  breadcrumbs?: Array<{ label: string; href?: string; onClick?: () => void }>;
  title: string;
  subtitle?: string;
  badge?: { label: string; tone?: 'green' | 'purple' | 'amber' | 'slate' | 'red' | 'sky' };
  actions?: React.ReactNode;
}

export function PageHeader({ breadcrumbs, title, subtitle, badge, actions }: PageHeaderProps) {
  const badgeStyle =
    badge?.tone === 'green'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70'
      : badge?.tone === 'amber'
        ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70'
        : badge?.tone === 'purple'
          ? 'bg-[#EEF2FF] text-[#4338CA] border-[#4F46E5]/20 dark:bg-[#4F46E5]/15 dark:text-[#818CF8] dark:border-[#818CF8]/30'
          : badge?.tone === 'red'
            ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800/70'
            : badge?.tone === 'sky'
              ? 'bg-[#F0F9FF] text-[#0369A1] border-[#BAE6FD] dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/70'
              : 'bg-[#F1F5F9] text-[#475569] border-[#E2E8F0] dark:bg-[#1E293B] dark:text-[#94A3B8] dark:border-[#273449]';

  return (
    <div className="mb-6">
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav
          aria-label="Breadcrumb"
          className="mb-2 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400"
        >
          {breadcrumbs.map((b, idx) => (
            <React.Fragment key={b.label}>
              {idx > 0 && <span className="text-slate-300 dark:text-slate-600">/</span>}
              {b.href ? (
                <Link href={b.href} className="hover:text-[#4F46E5] dark:hover:text-[#818CF8]">
                  {b.label}
                </Link>
              ) : b.onClick ? (
                <button
                  type="button"
                  onClick={b.onClick}
                  className="hover:text-[#4F46E5] dark:hover:text-[#818CF8]"
                >
                  {b.label}
                </button>
              ) : (
                <span className="font-medium text-slate-700 dark:text-slate-200">{b.label}</span>
              )}
            </React.Fragment>
          ))}
        </nav>
      )}

      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-[#0F172A] dark:text-white">
              {title}
            </h1>
            {badge && (
              <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badgeStyle}`}>
                {badge.label}
              </span>
            )}
          </div>
          {subtitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
        </div>

        {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
      </div>
    </div>
  );
}

export function UnderlineTabs({
  tabs,
  activeId,
  onChange,
}: {
  tabs: Array<{ id: string; label: string; count?: number }>;
  activeId: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="mb-5 flex gap-6 overflow-x-auto border-b border-[#E2E8F0] dark:border-[#273449]">
      {tabs.map((tab) => {
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`relative whitespace-nowrap pb-3 text-sm transition-colors ${
              active
                ? 'font-semibold text-[#0F172A] dark:text-white'
                : 'font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {tab.count}
              </span>
            )}
            {active && (
              <span className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-[#4F46E5] dark:bg-[#818CF8]" />
            )}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyStateCard({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ElementType;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="ssoma-dash-card flex flex-col items-center justify-center rounded-2xl border border-[#E2E8F0] bg-white px-6 py-12 text-center dark:border-[#273449] dark:bg-[#111827]">
      <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#EEF2FF] text-[#4F46E5] dark:border-[#273449] dark:bg-[#1E293B] dark:text-[#818CF8]">
        <Icon className="h-5 w-5" />
      </span>
      <p className="mt-3.5 text-sm font-bold text-[#0F172A] dark:text-slate-100">{title}</p>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        {description}
      </p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-7 w-48 rounded-lg bg-slate-200/80 dark:bg-slate-800" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-24 rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-[#273449] dark:bg-[#111827]"
          >
            <div className="h-3 w-20 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="mt-4 h-7 w-28 rounded bg-slate-200 dark:bg-slate-700" />
          </div>
        ))}
      </div>
      <div className="h-64 rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-[#273449] dark:bg-[#111827]" />
    </div>
  );
}

export function ActionModal({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'primary',
  inputLabel,
  inputValue,
  inputPlaceholder,
  onInputChange,
  busy = false,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  inputLabel?: string;
  inputValue?: string;
  inputPlaceholder?: string;
  onInputChange?: (val: string) => void;
  busy?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 text-[#0F172A] shadow-2xl dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC]">
        <h2 className="text-base font-bold dark:text-white">{title}</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
          {description}
        </p>

        {inputLabel && onInputChange && (
          <div className="mt-4">
            <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {inputLabel}
            </label>
            <input
              type="text"
              value={inputValue ?? ''}
              onChange={(e) => onInputChange(e.target.value)}
              placeholder={inputPlaceholder}
              className="ssoma-input"
            />
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="ssoma-btn-outline !py-2 !text-xs"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`inline-flex items-center justify-center rounded-xl px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-50 ${
              tone === 'danger'
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-[#4F46E5] hover:bg-[#4338CA]'
            }`}
          >
            {busy ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
