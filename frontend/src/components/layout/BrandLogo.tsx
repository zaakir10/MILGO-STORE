import React from 'react';
import Link from 'next/link';

interface BrandLogoProps {
  variant?: 'light' | 'dark';
  showTagline?: boolean;
  size?: 'sm' | 'md';
}

/**
 * SSoma brand crest with solid Indigo rounded mark and crisp "S" emblem.
 */
export function BrandLogo({
  variant = 'light',
  showTagline = false,
  size = 'md',
}: BrandLogoProps) {
  const isForcedDark = variant === 'dark';
  const boxSize = size === 'sm' ? 'h-9 w-9' : 'h-10 w-10';

  return (
    <Link href="/" className="group inline-flex items-center gap-2.5 focus:outline-none">
      <span
        className={`relative flex ${boxSize} shrink-0 items-center justify-center rounded-xl bg-[#4F46E5] text-white shadow-sm ring-1 ring-black/5 transition-transform duration-150 group-hover:bg-[#4338CA] dark:ring-white/10`}
      >
        <svg viewBox="0 0 36 36" fill="none" aria-hidden="true" className="h-7 w-7">
          <path
            d="M12.5 11.5V9.5C12.5 6.74 14.74 4.5 17.5 4.5H18.5C21.26 4.5 23.5 6.74 23.5 9.5V11.5"
            stroke="#C7D2FE"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M21.9 15.6C21.9 14.3 20.5 13.5 18.2 13.5C15.9 13.5 14.4 14.5 14.4 16C14.4 17.6 15.9 18.2 18.4 18.7C21.1 19.2 22.6 20.1 22.6 22.2C22.6 24.3 20.7 25.6 18 25.6C15.2 25.6 13.4 24.4 13.3 22.5"
            stroke="#FFFFFF"
            strokeWidth="2.7"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <div className="flex flex-col leading-none">
        <span
          className={`font-display text-lg font-extrabold tracking-tight ${
            isForcedDark ? 'text-white' : 'text-[#0F172A] dark:text-white'
          }`}
        >
          SS
          <span className={isForcedDark ? 'text-[#818CF8]' : 'text-[#4F46E5] dark:text-[#818CF8]'}>
            oma
          </span>
        </span>
        {showTagline && (
          <span
            className={`mt-0.5 text-[10px] font-medium tracking-wide ${
              isForcedDark ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            Shop Smarter, Live Better
          </span>
        )}
      </div>
    </Link>
  );
}
