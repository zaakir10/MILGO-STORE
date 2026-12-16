'use client';

import React, { useMemo, useState } from 'react';
import { resolveMediaUrl } from '@/lib/sanitizeHtml';

interface SurfaceBlendPalette {
  stageGradient: string;
  haloTint: string;
  emblemText: string;
}

const SURFACE_BLEND_PALETTES: SurfaceBlendPalette[] = [
  {
    stageGradient:
      'from-[#EEF2FF] via-[#F5F7FF]/75 to-white dark:from-[#1E2B52] dark:via-[#17213E]/80 dark:to-[#131C31]',
    haloTint: 'bg-[#4F46E5]/10 text-[#4338CA] dark:bg-[#818CF8]/15 dark:text-[#C7D2FE]',
    emblemText: 'text-[#312E81] dark:text-[#E0E7FF]',
  },
  {
    stageGradient:
      'from-[#ECFDF5] via-[#F2FBF7]/75 to-white dark:from-[#13332C] dark:via-[#132531]/80 dark:to-[#131C31]',
    haloTint: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300',
    emblemText: 'text-emerald-950 dark:text-emerald-100',
  },
  {
    stageGradient:
      'from-[#E0F2FE] via-[#F0F9FF]/75 to-white dark:from-[#132C4A] dark:via-[#13223B]/80 dark:to-[#131C31]',
    haloTint: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300',
    emblemText: 'text-sky-950 dark:text-sky-100',
  },
  {
    stageGradient:
      'from-[#F3E8FF] via-[#FAF5FF]/75 to-white dark:from-[#291D4A] dark:via-[#1C1C3A]/80 dark:to-[#131C31]',
    haloTint: 'bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300',
    emblemText: 'text-violet-950 dark:text-violet-100',
  },
  {
    stageGradient:
      'from-[#FEF3C7]/75 via-[#FFFBEB]/75 to-white dark:from-[#332718] dark:via-[#1F2032]/80 dark:to-[#131C31]',
    haloTint: 'bg-amber-500/14 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
    emblemText: 'text-amber-950 dark:text-amber-100',
  },
];

function getSurfaceBlendPalette(seed: string): SurfaceBlendPalette {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return SURFACE_BLEND_PALETTES[hash % SURFACE_BLEND_PALETTES.length];
}

function getBrandInitials(label: string): string {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
  }
  return label.trim().slice(0, 2).toUpperCase() || 'SS';
}

interface ProductMediaStageProps {
  name: string;
  providerName?: string | null;
  image?: string | null;
  imageUrl?: string | null;
  localImage?: string | null;
  images?: string[] | null;
  variant: 'card' | 'detail';
  outOfStock?: boolean;
}

/**
 * Displays original product imagery cleanly at its natural aspect ratio (`object-contain`)
 * without stretching, upscaling blur, cropping, icon-boxing, or clarity-reducing CSS filters.
 */
export function ProductMediaStage({
  name,
  providerName,
  image,
  imageUrl,
  localImage,
  images,
  variant,
}: ProductMediaStageProps) {
  const galleryUrls = useMemo(() => {
    const raw = [image, localImage, imageUrl, ...(Array.isArray(images) ? images : [])];
    const resolved: string[] = [];
    for (const candidate of raw) {
      const url = resolveMediaUrl(candidate);
      if (url && !resolved.includes(url)) resolved.push(url);
    }
    return resolved;
  }, [image, localImage, imageUrl, images]);

  const [selectedIdx, setSelectedIdx] = useState(0);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});

  const validUrls = galleryUrls.filter((u) => !failedUrls[u]);
  const activeUrl = validUrls[selectedIdx] ?? validUrls[0] ?? '';

  const brandSeed =
    providerName?.trim() || name.split(/\s+/).slice(0, 2).join(' ') || 'SSoma';
  const palette = getSurfaceBlendPalette(brandSeed);
  const brandInitials = getBrandInitials(brandSeed);

  function handleImageError(src: string) {
    setFailedUrls((prev) => ({ ...prev, [src]: true }));
    setSelectedIdx(0);
  }

  if (variant === 'card') {
    return (
      <div className="relative flex h-[92px] w-[92px] shrink-0 items-center justify-center overflow-hidden rounded-[18px] bg-white p-1.5 shadow-[0_2px_10px_-2px_rgba(15,23,42,0.08)] ring-1 ring-slate-200/80 transition-transform duration-300 ease-out group-hover:scale-[1.03] dark:ring-white/10 sm:h-[104px] sm:w-[104px]">
        {!activeUrl ? (
          <div className="flex h-full w-full flex-col items-center justify-center rounded-xl bg-slate-50 px-1.5 text-center">
            <span
              className={`flex h-10 w-10 items-center justify-center rounded-xl ${palette.haloTint}`}
            >
              <span className="font-display text-sm font-extrabold tracking-tight">
                {brandInitials}
              </span>
            </span>
            <span className="mt-1 max-w-full truncate text-[10px] font-semibold text-slate-600">
              {providerName || brandSeed}
            </span>
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={activeUrl}
            alt={name}
            loading="lazy"
            decoding="async"
            onError={() => handleImageError(activeUrl)}
            className="h-full w-full object-contain object-center"
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div
        className={`relative aspect-[4/3] max-h-[440px] w-full overflow-hidden rounded-2xl border border-[#E2E8F0] bg-gradient-to-b dark:border-[#273449] sm:aspect-[16/10] ${palette.stageGradient}`}
      >
        {!activeUrl ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center">
            <span className="rounded-full border border-[#4F46E5]/20 bg-[#EEF2FF] px-3 py-1 text-xs font-semibold uppercase tracking-widest text-[#4338CA] dark:border-[#818CF8]/25 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              {providerName || 'SSoma Digital'}
            </span>
            <h2 className="mt-4 text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {name}
            </h2>
          </div>
        ) : (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_50%,rgba(255,255,255,0.75),transparent_72%)] dark:bg-[radial-gradient(ellipse_at_50%_50%,rgba(226,232,240,0.16),rgba(148,163,184,0.05)_50%,transparent_74%)]"
            />
            <div className="absolute inset-0 z-[1] flex items-center justify-center p-6 sm:p-10">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={activeUrl}
                alt={name}
                decoding="async"
                onError={() => handleImageError(activeUrl)}
                className="h-full w-full object-contain object-center"
              />
            </div>
          </>
        )}
      </div>

      {validUrls.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          {validUrls.map((url, idx) => (
            <button
              key={url}
              type="button"
              onClick={() => setSelectedIdx(idx)}
              aria-label={`View image ${idx + 1} of ${name}`}
              className={`h-14 w-16 overflow-hidden rounded-xl border bg-white p-1 transition-all dark:bg-[#111827] ${
                idx === selectedIdx
                  ? 'border-[#4F46E5] ring-2 ring-[#4F46E5]/20 dark:border-[#818CF8]'
                  : 'border-[#E2E8F0] hover:border-[#4F46E5]/40 dark:border-[#273449]'
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={url}
                alt={`${name} thumbnail ${idx + 1}`}
                className="h-full w-full object-contain"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
