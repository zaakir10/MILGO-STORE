'use client';

import React, { useEffect } from 'react';
import { Check, Download, PlusSquare, Share, Smartphone, Sparkles, X, Zap } from 'lucide-react';

export type PwaPopupMode = 'android' | 'ios';

interface PwaInstallModalProps {
  open: boolean;
  mode: PwaPopupMode;
  isIosSafari: boolean;
  installing: boolean;
  onInstallAndroid: () => void;
  onDoneIos: () => void;
  onNotNow: () => void;
  onClose: () => void;
}

export function PwaInstallModal({
  open,
  mode,
  isIosSafari,
  installing,
  onInstallAndroid,
  onDoneIos,
  onNotNow,
  onClose,
}: PwaInstallModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ssoma-pwa-install-title"
      className="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center sm:p-4"
    >
      {/* Subtle Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px] transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Mobile Bottom Sheet / Centered Card */}
      <div className="ssoma-install-sheet-in relative z-10 w-full max-w-[400px] overflow-hidden rounded-[24px] border border-[#E2E8F0] bg-white shadow-[0_24px_60px_-15px_rgba(15,23,42,0.35)] dark:border-white/10 dark:bg-[#131C31] dark:shadow-[0_24px_60px_-15px_rgba(0,0,0,0.75)] pb-safe">
        {/* Mobile drag affordance bar */}
        <div className="flex justify-center pt-2.5 sm:hidden" aria-hidden="true">
          <span className="h-1 w-10 rounded-full bg-slate-200 dark:bg-slate-700" />
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close installation popup"
          className="absolute right-3.5 top-3.5 inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]/40 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="px-5 pb-5 pt-4 sm:p-6">
          {/* App Brand Identity Header */}
          <div className="flex items-start gap-3.5 pr-6">
            <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#4F46E5] shadow-md ring-1 ring-black/5 dark:ring-white/10">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/icons/icon-192x192.png"
                alt="SSOM App Icon"
                className="h-full w-full object-cover"
              />
            </div>

            <div className="min-w-0 pt-0.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF2FF] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#4F46E5] dark:bg-[#5B52F6]/20 dark:text-[#A5B4FC]">
                <Smartphone className="h-2.5 w-2.5" />
                Mobile App
              </span>
              <h2
                id="ssoma-pwa-install-title"
                className="mt-1 font-display text-[18px] font-extrabold leading-tight tracking-tight text-[#0F172A] dark:text-white"
              >
                Install SSOM App
              </h2>
            </div>
          </div>

          <p className="mt-3 text-[13.5px] leading-relaxed text-[#475569] dark:text-[#94A3B8]">
            Get faster access to SSOM directly from your home screen. Enjoy a convenient app-like
            experience without opening your browser every time.
          </p>

          {mode === 'android' ? (
            <>
              {/* Clean App Benefits Summary */}
              <div className="mt-4 grid grid-cols-2 gap-2">
                <div className="flex items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[11.5px] font-medium text-[#0F172A] dark:border-white/[0.08] dark:bg-[#0B1120] dark:text-[#E2E8F0]">
                  <Zap className="h-3.5 w-3.5 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" />
                  <span>One-tap launch</span>
                </div>
                <div className="flex items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[11.5px] font-medium text-[#0F172A] dark:border-white/[0.08] dark:bg-[#0B1120] dark:text-[#E2E8F0]">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" />
                  <span>Full-screen view</span>
                </div>
              </div>

              {/* Actions */}
              <div className="mt-5 flex flex-col gap-2">
                <button
                  type="button"
                  disabled={installing}
                  onClick={onInstallAndroid}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#4F46E5] px-4 text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#4338CA] active:scale-[0.98] disabled:cursor-wait disabled:opacity-70 dark:bg-[#5B52F6] dark:hover:bg-[#4F46E5]"
                >
                  <Download className="h-4 w-4" />
                  <span>{installing ? 'Opening Install Prompt...' : 'Install App'}</span>
                </button>
                <button
                  type="button"
                  onClick={onNotNow}
                  className="inline-flex h-10 w-full items-center justify-center rounded-xl text-[13px] font-semibold text-[#64748B] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-white/[0.06] dark:hover:text-white"
                >
                  Not Now
                </button>
              </div>
            </>
          ) : (
            <>
              {/* Visual iPhone & iPad Safari Add-to-Home-Screen Guide */}
              {!isIosSafari && (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] font-medium text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300">
                  Open SSOM in <strong>Safari</strong> to add this app to your iPhone or iPad Home
                  Screen.
                </div>
              )}

              <div className="mt-4 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-white/[0.08] dark:bg-[#0B1120]">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                  How to Add on iPhone &amp; iPad
                </p>

                <ol className="mt-2.5 space-y-2.5 text-[12.5px] text-[#0F172A] dark:text-[#F8FAFC]">
                  <li className="flex items-center gap-2.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#4F46E5] text-[11px] font-bold text-white">
                      1
                    </span>
                    <span className="flex flex-1 flex-wrap items-center gap-1 leading-snug">
                      Tap Safari&apos;s
                      <span className="inline-flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-1.5 py-0.5 text-[11px] font-semibold text-[#4F46E5] shadow-2xs dark:border-white/10 dark:bg-[#131C31] dark:text-[#818CF8]">
                        <Share className="h-3 w-3" /> Share
                      </span>
                      button in the toolbar.
                    </span>
                  </li>

                  <li className="flex items-center gap-2.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#4F46E5] text-[11px] font-bold text-white">
                      2
                    </span>
                    <span className="flex flex-1 flex-wrap items-center gap-1 leading-snug">
                      Scroll and select
                      <span className="inline-flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-1.5 py-0.5 text-[11px] font-semibold text-[#0F172A] shadow-2xs dark:border-white/10 dark:bg-[#131C31] dark:text-white">
                        <PlusSquare className="h-3 w-3 text-[#4F46E5] dark:text-[#818CF8]" />
                        Add to Home Screen
                      </span>
                    </span>
                  </li>

                  <li className="flex items-center gap-2.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#4F46E5] text-[11px] font-bold text-white">
                      3
                    </span>
                    <span className="flex-1 leading-snug">
                      Tap <strong>Add</strong> in the top corner to finish.
                    </span>
                  </li>
                </ol>
              </div>

              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={onNotNow}
                  className="inline-flex h-11 flex-1 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white px-3 text-[13px] font-semibold text-[#475569] transition-colors hover:bg-[#F8FAFC] dark:border-white/10 dark:bg-white/[0.05] dark:text-[#CBD5E1] dark:hover:bg-white/[0.1]"
                >
                  Not Now
                </button>
                <button
                  type="button"
                  onClick={onDoneIos}
                  className="inline-flex h-11 flex-[1.4] items-center justify-center gap-1.5 rounded-xl bg-[#4F46E5] px-4 text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#4338CA] active:scale-[0.98] dark:bg-[#5B52F6] dark:hover:bg-[#4F46E5]"
                >
                  <Check className="h-4 w-4" />
                  Done
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
