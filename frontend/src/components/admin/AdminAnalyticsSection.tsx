'use client';

import React from 'react';
import { BarChart3, CheckCircle2, DollarSign, TrendingUp } from 'lucide-react';
import { PageHeader, PulseStatCard } from '@/components/dashboard/DashboardPrimitives';
import { InteractiveMetricChart } from '@/components/dashboard/InteractiveMetricChart';
import { formatUsd } from '@/lib/format';
import type { AdminAnalyticsData } from './types';

export function AdminAnalyticsSection({
  analytics,
  range,
  fromDate,
  toDate,
  onSelectRange,
  onFromDateChange,
  onToDateChange,
  onApplyCustomRange,
  loadingRange,
  onNavigateHome,
}: {
  analytics: AdminAnalyticsData | null;
  range: 'today' | '7d' | '30d' | 'custom';
  fromDate: string;
  toDate: string;
  onSelectRange: (r: 'today' | '7d' | '30d') => void;
  onFromDateChange: (val: string) => void;
  onToDateChange: (val: string) => void;
  onApplyCustomRange: () => void;
  loadingRange: boolean;
  onNavigateHome: () => void;
}) {
  const s = analytics?.summary;

  const salesPoints = (analytics?.series ?? []).map((pt) => ({
    key: pt.key,
    label: pt.label,
    value: pt.salesMinor / 100,
    formattedValue: formatUsd(pt.salesMinor, 'USD'),
    secondary: `${pt.captureCount} settled`,
  }));

  const orderPoints = (analytics?.series ?? []).map((pt) => ({
    key: pt.key,
    label: pt.label,
    value: pt.orderCount,
    formattedValue: `${pt.orderCount} orders`,
    secondary: `${pt.deliveredCount} delivered`,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Analytics' },
        ]}
        title="Analytics"
        subtitle="Live store inflows from verified settlements and digital order fulfillment — pick a preset or custom date window."
        actions={
          <div className="flex flex-col items-end gap-2 sm:flex-row sm:items-center">
            <div className="inline-flex rounded-xl border border-[#E2E8F0] bg-white p-1 shadow-sm dark:border-[#273449] dark:bg-[#111827]">
              {[
                { id: 'today', label: 'Today' },
                { id: '7d', label: '7 days' },
                { id: '30d', label: '30 days' },
              ].map((preset) => {
                const active = range === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onSelectRange(preset.id as 'today' | '7d' | '30d')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[#4F46E5] text-white shadow-sm'
                        : 'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        }
      />

      {/* Custom Date Range Strip */}
      <div className="ssoma-dash-card flex flex-wrap items-end justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white px-4 py-3 dark:border-[#273449] dark:bg-[#111827]">
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
          Window:{' '}
          <span className="font-semibold text-[#0F172A] dark:text-slate-100">
            {analytics ? `${analytics.from} to ${analytics.to}` : 'Loading window...'}
          </span>
        </p>

        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor="analyticsFrom" className="block text-[10px] font-semibold uppercase text-slate-400">
              From
            </label>
            <input
              id="analyticsFrom"
              type="date"
              value={fromDate}
              onChange={(e) => onFromDateChange(e.target.value)}
              className="ssoma-input !py-1.5 !text-xs"
            />
          </div>
          <div>
            <label htmlFor="analyticsTo" className="block text-[10px] font-semibold uppercase text-slate-400">
              To
            </label>
            <input
              id="analyticsTo"
              type="date"
              value={toDate}
              onChange={(e) => onToDateChange(e.target.value)}
              className="ssoma-input !py-1.5 !text-xs"
            />
          </div>
          <button
            type="button"
            disabled={loadingRange || !fromDate}
            onClick={onApplyCustomRange}
            className="ssoma-btn-outline !py-1.5 !text-xs"
          >
            {loadingRange ? 'Updating...' : 'Apply'}
          </button>
        </div>
      </div>

      {/* 4 Tinted Pulse KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <PulseStatCard
          label="Gross Sales"
          value={formatUsd(s?.salesMinor ?? 0, 'USD')}
          sublabel={`${s?.captureCount ?? 0} verified payments`}
          accent="emerald"
          tinted
          icon={DollarSign}
        />
        <PulseStatCard
          label="Net Inflow"
          value={formatUsd(s?.netMinor ?? 0, 'USD')}
          sublabel={`Refunded: ${formatUsd(s?.refundsMinor ?? 0, 'USD')}`}
          accent="sky"
          tinted
          icon={TrendingUp}
        />
        <PulseStatCard
          label="Supplier Spend"
          value={formatUsd(s?.supplierMinor ?? 0, 'USD')}
          sublabel="GG Soma automated API debits"
          accent="purple"
          tinted
          icon={BarChart3}
        />
        <PulseStatCard
          label="Orders"
          value={s?.orderCount ?? 0}
          sublabel={`${s?.deliveredCount ?? 0} delivered`}
          accent="amber"
          icon={CheckCircle2}
        />
      </div>

      {/* Interactive Trend Charts */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <InteractiveMetricChart
          title="Sales Volume"
          headline={formatUsd(s?.salesMinor ?? 0, 'USD')}
          subtitle="Verified revenue per bucket"
          color="#16A34A"
          points={salesPoints}
          yAxisFormatter={(v) => `$${v.toFixed(v >= 100 ? 0 : 2)}`}
        />

        <InteractiveMetricChart
          title="Orders Placed"
          headline={`${s?.orderCount ?? 0} orders`}
          subtitle={`${s?.deliveredCount ?? 0} delivered in window`}
          color="#4F46E5"
          points={orderPoints}
          yAxisFormatter={(v) => String(Math.round(v))}
        />
      </div>
    </div>
  );
}
