function normalizeHttpUrl(raw: string | undefined, fallback: string): string {
  const candidate = raw?.trim().replace(/\/$/, '') || fallback;
  const withScheme =
    candidate.startsWith('http://') || candidate.startsWith('https://')
      ? candidate
      : `https://${candidate}`;
  try {
    return new URL(withScheme).toString().replace(/\/$/, '');
  } catch {
    return fallback;
  }
}

export const API_BASE_URL = normalizeHttpUrl(
  process.env.NEXT_PUBLIC_API_URL,
  'http://localhost:4000/api/v1',
);

export const SITE_URL = normalizeHttpUrl(
  process.env.NEXT_PUBLIC_SITE_URL,
  'http://localhost:3000',
);

export const CUSTOMER_BOT_USERNAME =
  process.env.NEXT_PUBLIC_CUSTOMER_BOT_USERNAME || 'SSomaStoreBot';

export function isRealClerkPublishableKey(key: string | undefined): boolean {
  if (!key) return false;
  const trimmed = key.trim();
  if (!trimmed.startsWith('pk_test_') && !trimmed.startsWith('pk_live_')) return false;
  if (trimmed.includes('replace_with_')) return false;
  return trimmed.length > 20;
}

export const CLERK_CONFIGURED = isRealClerkPublishableKey(
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
);
