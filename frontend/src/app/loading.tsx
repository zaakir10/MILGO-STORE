import React from 'react';

export default function GlobalLoading() {
  return (
    <div className="ssoma-container py-16">
      <div className="animate-pulse space-y-6">
        <div className="h-8 w-64 rounded-xl bg-slate-200 dark:bg-slate-800" />
        <div className="h-4 w-96 max-w-full rounded bg-slate-100 dark:bg-slate-800/70" />
        <div className="grid grid-cols-1 gap-6 pt-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-72 rounded-2xl border border-[#E2E8F0] bg-[#F1F5F9] dark:border-[#273449] dark:bg-[#111827]"
            />
          ))}
        </div>
      </div>
    </div>
  );
}
