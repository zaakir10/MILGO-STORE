'use client';

import React from 'react';
import { Search } from 'lucide-react';

export interface FilterSelectOption {
  value: string;
  label: string;
}

export interface FilterSelectConfig {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: FilterSelectOption[];
}

export function FilterToolbar({
  searchValue,
  onSearchChange,
  searchPlaceholder = 'Search...',
  onSubmitSearch,
  selects = [],
  actions,
  resultSummary,
}: {
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  onSubmitSearch?: () => void;
  selects?: FilterSelectConfig[];
  actions?: React.ReactNode;
  resultSummary?: string;
}) {
  return (
    <div className="ssoma-dash-card mb-5 rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-[#273449] dark:bg-[#111827]">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
        {onSearchChange !== undefined && (
          <div className="min-w-0 flex-1">
            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Search
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchValue ?? ''}
                onChange={(e) => onSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && onSubmitSearch) {
                    e.preventDefault();
                    onSubmitSearch();
                  }
                }}
                placeholder={searchPlaceholder}
                className="ssoma-input !rounded-xl !py-2 !pl-9 !text-xs"
              />
            </div>
          </div>
        )}

        {selects.length > 0 && (
          <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap">
            {selects.map((sel) => (
              <div key={sel.id} className="min-w-[130px]">
                <label
                  htmlFor={sel.id}
                  className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                >
                  {sel.label}
                </label>
                <select
                  id={sel.id}
                  value={sel.value}
                  onChange={(e) => sel.onChange(e.target.value)}
                  className="ssoma-input !rounded-xl !py-2 !text-xs"
                >
                  {sel.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        )}

        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>

      {resultSummary && (
        <p className="mt-2.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
          {resultSummary}
        </p>
      )}
    </div>
  );
}
