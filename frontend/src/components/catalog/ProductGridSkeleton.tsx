import React from 'react';

export function ProductGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 sm:gap-5">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="flex flex-col overflow-hidden rounded-[20px] border border-[#E2E8F0] bg-white dark:border-white/[0.08] dark:bg-[#19191C]"
        >
          {/* Upper Reference-Matched Header Skeleton */}
          <div className="ssoma-product-card-pattern p-4 sm:p-5">
            <div className="flex items-start gap-3.5 sm:gap-4">
              <div className="h-[92px] w-[92px] shrink-0 animate-pulse rounded-[18px] bg-slate-200/80 dark:bg-white/10 sm:h-[104px] sm:w-[104px]" />
              <div className="flex-1 space-y-2 pt-1">
                <div className="h-3 w-20 animate-pulse rounded bg-slate-200 dark:bg-white/10" />
                <div className="h-4 w-full animate-pulse rounded bg-slate-200 dark:bg-white/15" />
                <div className="h-4 w-3/4 animate-pulse rounded bg-slate-200 dark:bg-white/15" />
              </div>
            </div>
            <div className="mt-4 space-y-1.5">
              <div className="h-3.5 w-full animate-pulse rounded bg-slate-200/70 dark:bg-white/10" />
              <div className="h-3.5 w-2/3 animate-pulse rounded bg-slate-200/70 dark:bg-white/10" />
            </div>
          </div>

          <div className="mx-4 border-t border-[#E2E8F0] dark:border-white/[0.08] sm:mx-5" />

          <div className="space-y-3 p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <div className="h-3.5 w-24 animate-pulse rounded bg-slate-200 dark:bg-white/10" />
              <div className="h-5 w-16 animate-pulse rounded-full bg-slate-100 dark:bg-white/10" />
            </div>
            <div className="h-6 w-20 animate-pulse rounded bg-slate-200 dark:bg-white/15" />
            <div className="flex items-center gap-2 pt-0.5">
              <div className="h-10 flex-1 animate-pulse rounded-[11px] bg-slate-200 dark:bg-white/15" />
              <div className="h-10 w-10 shrink-0 animate-pulse rounded-[11px] bg-slate-200 dark:bg-white/10" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
