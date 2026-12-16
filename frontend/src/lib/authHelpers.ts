export const DEFAULT_POST_AUTH_URL = '/products';
const REMEMBER_EMAIL_KEY = 'ssoma_remember_email_v1';

/**
 * Validates any `?redirect_url=` parameter so authentication never redirects off-site.
 * Always falls back to `/products` when omitted or unsafe.
 */
export function resolveSafeRedirectUrl(
  rawUrl: string | null | undefined,
  fallback = DEFAULT_POST_AUTH_URL,
): string {
  if (!rawUrl) return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;

  // Reject bare homepage/dashboard redirect defaults so login consistently lands on Products
  if (trimmed === '/' || trimmed === '/dashboard') {
    return DEFAULT_POST_AUTH_URL;
  }

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  try {
    if (typeof window !== 'undefined') {
      const parsed = new URL(trimmed);
      if (parsed.origin === window.location.origin) {
        const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
        if (path === '/' || path === '/dashboard') return DEFAULT_POST_AUTH_URL;
        return path;
      }
    }
  } catch {
    // Ignore malformed URLs and fall back safely
  }

  return fallback;
}

export function loadRememberedEmail(): { email: string; remembered: boolean } {
  if (typeof window === 'undefined') return { email: '', remembered: false };
  try {
    const saved = window.localStorage.getItem(REMEMBER_EMAIL_KEY);
    if (saved && saved.includes('@')) {
      return { email: saved, remembered: true };
    }
  } catch {
    // Ignore storage read errors
  }
  return { email: '', remembered: false };
}

export function persistRememberedEmail(email: string, remember: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = email.trim();
    if (remember && clean) {
      window.localStorage.setItem(REMEMBER_EMAIL_KEY, clean);
    } else {
      window.localStorage.removeItem(REMEMBER_EMAIL_KEY);
    }
  } catch {
    // Ignore storage write errors
  }
}

interface ClerkLikeError {
  message?: string;
  longMessage?: string;
  code?: string;
}

interface ClerkErrorsBag {
  global?: Array<ClerkLikeError | null> | null;
  fields?: Record<string, ClerkLikeError | null | undefined>;
}

/**
 * Extracts a crisp, user-friendly error message from Clerk Core 3 `error` objects
 * or signal `errors` bags without exposing internal developer noise.
 */
export function formatClerkError(
  err: ClerkLikeError | null | undefined,
  errorsBag?: ClerkErrorsBag | null,
  fallback = 'Something went wrong. Please verify your details and try again.',
): string {
  const fromDirect = err?.longMessage || err?.message;
  if (fromDirect && typeof fromDirect === 'string') {
    return fromDirect;
  }

  if (errorsBag?.fields) {
    for (const fieldErr of Object.values(errorsBag.fields)) {
      if (fieldErr?.longMessage || fieldErr?.message) {
        return fieldErr.longMessage || fieldErr.message || fallback;
      }
    }
  }

  if (Array.isArray(errorsBag?.global)) {
    const firstGlobal = errorsBag.global.find((item) => item?.longMessage || item?.message);
    if (firstGlobal) {
      return firstGlobal.longMessage || firstGlobal.message || fallback;
    }
  }

  return fallback;
}

export function splitFullName(fullName: string): { firstName?: string; lastName?: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return {};
  if (parts.length === 1) return { firstName: parts[0] };
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
  };
}
