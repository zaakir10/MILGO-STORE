import React from 'react';
import Link from 'next/link';

interface SitePageHeaderProps {
  breadcrumbs?: Array<{ label: string; href?: string }>;
  eyebrow?: string;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

/**
 * Shared public-page header establishing identical spacing, breadcrumbs,
 * typography hierarchy, and dark-mode fidelity with the SaaS dashboards.
 */
export function SitePageHeader({
  breadcrumbs,
  eyebrow,
  title,
  subtitle,
  actions,
}: SitePageHeaderProps) {
  return (
    <div className="border-b border-[#E2E8F0] pb-8 dark:border-[#273449]">
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav
          aria-label="Breadcrumb"
          className="mb-3 flex flex-wrap items-center gap-1.5 text-xs text-[#475569] dark:text-[#94A3B8]"
        >
          {breadcrumbs.map((b, idx) => (
            <React.Fragment key={`${b.label}-${idx}`}>
              {idx > 0 && <span className="text-slate-300 dark:text-[#273449]">/</span>}
              {b.href ? (
                <Link
                  href={b.href}
                  className="transition-colors hover:text-[#4F46E5] dark:hover:text-[#818CF8]"
                >
                  {b.label}
                </Link>
              ) : (
                <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">{b.label}</span>
              )}
            </React.Fragment>
          ))}
        </nav>
      )}

      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="max-w-3xl">
          {eyebrow && (
            <span className="inline-flex items-center rounded-full border border-[#4F46E5]/20 bg-[#EEF2FF] px-3 py-1 text-xs font-semibold text-[#4F46E5] dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              {eyebrow}
            </span>
          )}
          <h1 className="mt-2.5 font-display text-3xl font-extrabold tracking-tight text-[#0F172A] dark:text-slate-50 sm:text-4xl">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400 sm:text-base">
              {subtitle}
            </p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
      </div>
    </div>
  );
}
