export const PWA_INSTALLED_KEY = 'ssoma_pwa_installed_v1';
export const PWA_DISMISSED_UNTIL_KEY = 'ssoma_pwa_dismissed_until_v1';
export const PWA_SESSION_HANDLED_KEY = 'ssoma_pwa_prompt_session_v1';

// Temporary cooldown durations so dismissed/closed prompts return on future visits without nagging
export const PWA_NOT_NOW_COOLDOWN_MS = 12 * 60 * 60 * 1000; // 12 hours
export const PWA_IOS_DONE_COOLDOWN_MS = 48 * 60 * 60 * 1000; // 48 hours unless launched standalone

const EXCLUDED_AUTO_PROMPT_PREFIXES = [
  '/checkout',
  '/sign-in',
  '/sign-up',
  '/forgot-password',
  '/admin',
  '/offline',
];

export interface BrowserEnvironmentSnapshot {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  innerWidth: number;
  coarsePointer: boolean;
  displayModeStandalone: boolean;
  navigatorStandalone: boolean;
  referrer: string;
}

export function getBrowserEnvironmentSnapshot(): BrowserEnvironmentSnapshot {
  if (typeof window === 'undefined') {
    return {
      userAgent: '',
      platform: '',
      maxTouchPoints: 0,
      innerWidth: 1280,
      coarsePointer: false,
      displayModeStandalone: false,
      navigatorStandalone: false,
      referrer: '',
    };
  }

  const nav = window.navigator as Navigator & { standalone?: boolean };
  return {
    userAgent: nav.userAgent || '',
    platform: nav.platform || '',
    maxTouchPoints: typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0,
    innerWidth: window.innerWidth || 1280,
    coarsePointer: window.matchMedia?.('(pointer: coarse)').matches === true,
    displayModeStandalone:
      window.matchMedia?.('(display-mode: standalone)').matches === true ||
      window.matchMedia?.('(display-mode: fullscreen)').matches === true ||
      window.matchMedia?.('(display-mode: minimal-ui)').matches === true,
    navigatorStandalone: nav.standalone === true,
    referrer: document.referrer || '',
  };
}

export function isIosDeviceSnapshot(env: Pick<BrowserEnvironmentSnapshot, 'userAgent' | 'platform' | 'maxTouchPoints'>): boolean {
  const ua = env.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  return env.platform === 'MacIntel' && env.maxTouchPoints > 1;
}

export function isIosSafariSnapshot(env: Pick<BrowserEnvironmentSnapshot, 'userAgent' | 'platform' | 'maxTouchPoints'>): boolean {
  if (!isIosDeviceSnapshot(env)) return false;
  const ua = env.userAgent || '';
  return /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|Telegram/i.test(ua);
}

export function isAndroidDeviceSnapshot(env: Pick<BrowserEnvironmentSnapshot, 'userAgent'>): boolean {
  return /Android/i.test(env.userAgent || '');
}

/**
 * Strictly allows mobile phones/tablets and rejects desktop browsers so desktop users
 * never receive an unsolicited mobile install popup.
 */
export function isEligibleMobileDevice(env: BrowserEnvironmentSnapshot): boolean {
  const ua = env.userAgent || '';
  if (isAndroidDeviceSnapshot(env) || isIosDeviceSnapshot(env)) {
    return true;
  }
  if (/webOS|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(ua)) {
    return true;
  }
  return env.coarsePointer && env.innerWidth <= 1024;
}

export function isInstalledEnvironment(
  env: Pick<BrowserEnvironmentSnapshot, 'displayModeStandalone' | 'navigatorStandalone' | 'referrer'>,
  persistedInstalled: boolean,
): boolean {
  if (persistedInstalled) return true;
  if (env.displayModeStandalone || env.navigatorStandalone) return true;
  if (env.referrer.startsWith('android-app://')) return true;
  return false;
}

export function isExcludedInstallRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return EXCLUDED_AUTO_PROMPT_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function readInstalledFlag(): boolean {
  try {
    return window.localStorage.getItem(PWA_INSTALLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function persistInstalledFlag(): void {
  try {
    window.localStorage.setItem(PWA_INSTALLED_KEY, '1');
    window.localStorage.removeItem(PWA_DISMISSED_UNTIL_KEY);
    window.sessionStorage.setItem(PWA_SESSION_HANDLED_KEY, '1');
  } catch {
    // Ignore storage quota errors
  }
}

export function isTemporarilyDismissed(nowMs = Date.now()): boolean {
  try {
    if (window.sessionStorage.getItem(PWA_SESSION_HANDLED_KEY) === '1') {
      return true;
    }
    const rawUntil = window.localStorage.getItem(PWA_DISMISSED_UNTIL_KEY);
    if (!rawUntil) return false;
    const until = Number(rawUntil);
    return Number.isFinite(until) && nowMs < until;
  } catch {
    return false;
  }
}

export function persistSessionHandledOnly(): void {
  try {
    window.sessionStorage.setItem(PWA_SESSION_HANDLED_KEY, '1');
  } catch {
    // Ignore storage quota errors
  }
}

export function persistTemporaryDismissal(cooldownMs: number, nowMs = Date.now()): void {
  try {
    window.sessionStorage.setItem(PWA_SESSION_HANDLED_KEY, '1');
    window.localStorage.setItem(PWA_DISMISSED_UNTIL_KEY, String(nowMs + cooldownMs));
  } catch {
    // Ignore storage quota errors
  }
}
