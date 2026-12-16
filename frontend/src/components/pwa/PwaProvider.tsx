'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import {
  getBrowserEnvironmentSnapshot,
  isEligibleMobileDevice,
  isExcludedInstallRoute,
  isInstalledEnvironment,
  isIosDeviceSnapshot,
  isIosSafariSnapshot,
  isTemporarilyDismissed,
  persistInstalledFlag,
  persistSessionHandledOnly,
  persistTemporaryDismissal,
  PWA_IOS_DONE_COOLDOWN_MS,
  PWA_NOT_NOW_COOLDOWN_MS,
  readInstalledFlag,
} from '@/lib/pwaInstall';
import { PwaInstallModal, type PwaPopupMode } from '@/components/pwa/PwaInstallModal';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
}

interface NavigatorWithInstalledApps extends Navigator {
  getInstalledRelatedApps?: () => Promise<Array<{ platform?: string }>>;
}

interface WindowWithPwaCapture extends Window {
  __ssomaDeferredPwaPrompt?: BeforeInstallPromptEvent | null;
}

interface PwaContextValue {
  isStandalone: boolean;
  isIosSafari: boolean;
  canInstallAndroid: boolean;
  canShowInstall: boolean;
  updateAvailable: boolean;
  openInstallGuide: () => void;
  promptInstall: () => Promise<void>;
  applyUpdate: () => void;
}

const PwaContext = createContext<PwaContextValue>({
  isStandalone: false,
  isIosSafari: false,
  canInstallAndroid: false,
  canShowInstall: false,
  updateAvailable: false,
  openInstallGuide: () => undefined,
  promptInstall: async () => undefined,
  applyUpdate: () => undefined,
});

export function usePwa() {
  return useContext(PwaContext);
}

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';

  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isInstalledPermanently, setIsInstalledPermanently] = useState(false);
  const [isMobileEligible, setIsMobileEligible] = useState(false);
  const [isIosDevice, setIsIosDevice] = useState(false);
  const [isIosSafari, setIsIosSafari] = useState(false);

  const [popupOpen, setPopupOpen] = useState(false);
  const [popupMode, setPopupMode] = useState<PwaPopupMode>('android');
  const [installingAndroid, setInstallingAndroid] = useState(false);
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);

  // Detect environment, installed state, native Android prompt, and Service Worker updates
  useEffect(() => {
    const env = getBrowserEnvironmentSnapshot();
    const persisted = readInstalledFlag();
    const standalone = isInstalledEnvironment(env, persisted);
    const mobile = isEligibleMobileDevice(env);
    const ios = isIosDeviceSnapshot(env);
    const iosSafari = isIosSafariSnapshot(env);

    setIsStandalone(env.displayModeStandalone || env.navigatorStandalone);
    setIsInstalledPermanently(standalone);
    setIsMobileEligible(mobile);
    setIsIosDevice(ios);
    setIsIosSafari(iosSafari);

    if (env.displayModeStandalone || env.navigatorStandalone) {
      persistInstalledFlag();
    }

    const win = window as WindowWithPwaCapture;
    if (win.__ssomaDeferredPwaPrompt) {
      setDeferredPrompt(win.__ssomaDeferredPwaPrompt);
    }

    // Chromium related installed apps API prevents re-prompting when installed externally
    const nav = window.navigator as NavigatorWithInstalledApps;
    if (typeof nav.getInstalledRelatedApps === 'function') {
      nav
        .getInstalledRelatedApps()
        .then((apps) => {
          if (Array.isArray(apps) && apps.length > 0) {
            persistInstalledFlag();
            setIsInstalledPermanently(true);
            setPopupOpen(false);
          }
        })
        .catch(() => undefined);
    }

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const evt = e as BeforeInstallPromptEvent;
      (window as WindowWithPwaCapture).__ssomaDeferredPwaPrompt = evt;
      setDeferredPrompt(evt);
    };

    const onAppInstalled = () => {
      persistInstalledFlag();
      (window as WindowWithPwaCapture).__ssomaDeferredPwaPrompt = null;
      setDeferredPrompt(null);
      setIsStandalone(true);
      setIsInstalledPermanently(true);
      setPopupOpen(false);
      setInstallingAndroid(false);
    };

    const displayMedia = window.matchMedia?.('(display-mode: standalone)');
    const onDisplayModeChange = (mq: MediaQueryListEvent) => {
      if (mq.matches) {
        persistInstalledFlag();
        setIsStandalone(true);
        setIsInstalledPermanently(true);
        setPopupOpen(false);
      }
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    displayMedia?.addEventListener?.('change', onDisplayModeChange);

    // Register Service Worker safely in production
    let reloading = false;
    const onControllerChange = () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    };

    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((reg) => {
          if (reg.waiting) {
            setWaitingWorker(reg.waiting);
          }
          reg.addEventListener('updatefound', () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                setWaitingWorker(installing);
              }
            });
          });
        })
        .catch(() => {
          // Non-fatal in private browsing or restricted contexts
        });
    } else if ('serviceWorker' in navigator && process.env.NODE_ENV !== 'production') {
      // Unregister stale SW & caches in dev so unhashed HMR/SSR chunks never mismatch
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => undefined);
      if ('caches' in window) {
        window.caches
          .keys()
          .then((keys) =>
            Promise.all(
              keys.filter((k) => k.startsWith('ssoma-pwa-')).map((k) => window.caches.delete(k)),
            ),
          )
          .catch(() => undefined);
      }
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
      displayMedia?.removeEventListener?.('change', onDisplayModeChange);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      }
    };
  }, []);

  // Automatically trigger the mobile install popup once on eligible mobile visits
  useEffect(() => {
    if (!isMobileEligible) return;
    if (isInstalledPermanently || isStandalone) return;
    if (waitingWorker) return;
    if (isExcludedInstallRoute(pathname)) {
      setPopupOpen(false);
      return;
    }
    if (isTemporarilyDismissed()) return;

    const targetMode: PwaPopupMode | null = deferredPrompt
      ? 'android'
      : isIosDevice
        ? 'ios'
        : null;

    if (!targetMode) return;

    const timer = window.setTimeout(() => {
      if (isTemporarilyDismissed() || isExcludedInstallRoute(window.location.pathname)) {
        return;
      }
      setPopupMode(targetMode);
      setPopupOpen(true);
    }, 900);

    return () => window.clearTimeout(timer);
  }, [isMobileEligible, isInstalledPermanently, isStandalone, waitingWorker, pathname, deferredPrompt, isIosDevice]);

  const handleNotNow = useCallback(() => {
    setPopupOpen(false);
    persistTemporaryDismissal(PWA_NOT_NOW_COOLDOWN_MS);
  }, []);

  const handleClose = useCallback(() => {
    setPopupOpen(false);
    persistSessionHandledOnly();
  }, []);

  const handleDoneIos = useCallback(() => {
    setPopupOpen(false);
    persistTemporaryDismissal(PWA_IOS_DONE_COOLDOWN_MS);
  }, []);

  const promptInstall = useCallback(async () => {
    if (deferredPrompt) {
      try {
        setInstallingAndroid(true);
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice.catch(() => ({ outcome: 'dismissed' as const }));
        (window as WindowWithPwaCapture).__ssomaDeferredPwaPrompt = null;
        setDeferredPrompt(null);
        setPopupOpen(false);
        if (choice.outcome === 'accepted') {
          persistInstalledFlag();
          setIsInstalledPermanently(true);
        } else {
          persistTemporaryDismissal(PWA_NOT_NOW_COOLDOWN_MS);
        }
      } finally {
        setInstallingAndroid(false);
      }
      return;
    }

    if (isIosDevice) {
      setPopupMode('ios');
      setPopupOpen(true);
    }
  }, [deferredPrompt, isIosDevice]);

  const openInstallGuide = useCallback(() => {
    if (isInstalledPermanently || isStandalone) return;
    if (deferredPrompt) {
      setPopupMode('android');
      setPopupOpen(true);
    } else if (isIosDevice) {
      setPopupMode('ios');
      setPopupOpen(true);
    }
  }, [isInstalledPermanently, isStandalone, deferredPrompt, isIosDevice]);

  const applyUpdate = useCallback(() => {
    if (waitingWorker) {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  }, [waitingWorker]);

  const canInstallAndroid = !isInstalledPermanently && !isStandalone && Boolean(deferredPrompt);
  const canShowInstall =
    isMobileEligible && !isInstalledPermanently && !isStandalone && (canInstallAndroid || isIosDevice);

  return (
    <PwaContext.Provider
      value={{
        isStandalone,
        isIosSafari,
        canInstallAndroid,
        canShowInstall,
        updateAvailable: Boolean(waitingWorker),
        openInstallGuide,
        promptInstall,
        applyUpdate,
      }}
    >
      {children}

      {/* New App Version Available Toast */}
      {waitingWorker && (
        <div
          role="status"
          className="fixed bottom-[84px] left-4 right-4 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl border border-[#4F46E5]/30 bg-[#0F172A] px-4 py-3 text-white shadow-xl md:bottom-5 md:left-auto md:right-5"
        >
          <div className="min-w-0">
            <p className="text-xs font-bold">New SSOM version ready</p>
            <p className="text-[11px] text-slate-300">Refresh to load the latest store update.</p>
          </div>
          <button
            type="button"
            onClick={applyUpdate}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#4F46E5] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#4338CA]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      )}

      {/* Mobile-Only PWA Installation Popup (Android Native Prompt + iOS Safari Guide) */}
      <PwaInstallModal
        open={popupOpen && !waitingWorker && !isInstalledPermanently && !isStandalone}
        mode={popupMode}
        isIosSafari={isIosSafari}
        installing={installingAndroid}
        onInstallAndroid={() => void promptInstall()}
        onDoneIos={handleDoneIos}
        onNotNow={handleNotNow}
        onClose={handleClose}
      />
    </PwaContext.Provider>
  );
}
