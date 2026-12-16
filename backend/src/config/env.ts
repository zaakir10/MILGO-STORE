import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

/**
 * Resolve and load `backend/.env` relative to this module's location so
 * environment variables are initialized reliably regardless of `process.cwd()`.
 * Skipped automatically in `NODE_ENV=test` so tests remain hermetic.
 */
const __dirname = dirname(fileURLToPath(import.meta.url));
export const BACKEND_ENV_FILE_PATH = resolve(__dirname, '../../.env');

function initDotEnv(): { loaded: boolean; path: string } {
  if (process.env.NODE_ENV === 'test') {
    return { loaded: false, path: BACKEND_ENV_FILE_PATH };
  }

  const targetPath = existsSync(BACKEND_ENV_FILE_PATH)
    ? BACKEND_ENV_FILE_PATH
    : resolve(process.cwd(), '.env');

  if (!existsSync(targetPath)) {
    return { loaded: false, path: targetPath };
  }

  dotenv.config({ path: targetPath, quiet: true });

  // If a shell variable was pre-set to an empty string, hydrate it from `.env`.
  try {
    const parsed = dotenv.parse(readFileSync(targetPath));
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] === '' && value !== '') {
        process.env[key] = value;
      }
    }
  } catch {
    // Non-fatal; dotenv.config already processed valid entries
  }

  return { loaded: true, path: targetPath };
}

export const dotenvStatus = initDotEnv();

/**
 * Central, validated environment configuration.
 *
 * Every secret lives here — never inline, never in a log, never in MongoDB.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  /** MongoDB connection string. */
  MONGODB_URI: z.string().trim().default(''),

  /** Clerk authentication & webhook verification. */
  CLERK_PUBLISHABLE_KEY: z.string().trim().default(''),
  CLERK_SECRET_KEY: z.string().trim().default(''),
  CLERK_WEBHOOK_SECRET: z.string().trim().default(''),
  CLERK_WEBHOOK_SIGNING_SECRET: z.string().trim().default(''),
  INITIAL_SUPER_ADMIN_CLERK_ID: z.string().trim().default(''),

  /** AES-256-GCM key material for encrypting digital deliveries at rest. */
  DELIVERY_ENCRYPTION_KEY: z.string().trim().default(''),

  /** GG Soma Partner API (Supplier). */
  GG_SOMA_API_KEY: z.string().trim().default(''),
  GG_SOMA_BASE_URL: z.string().trim().default('https://ggsoma.store/api/partner/v1'),
  GG_SOMA_CATALOG_CACHE_TTL_SECONDS: z.coerce.number().int().min(10).max(600).default(90),

  /** EVC Plus Payment Integration. */
  EVC_MODE: z.enum(['MANUAL_REVIEW', 'GATEWAY']).default('MANUAL_REVIEW'),
  EVC_MERCHANT_ID: z.string().trim().default(''),
  EVC_API_USER_ID: z.string().trim().default(''),
  EVC_API_KEY: z.string().trim().default(''),
  EVC_BASE_URL: z.string().trim().default(''),
  EVC_WEBHOOK_SECRET: z.string().trim().default(''),
  EVC_DISPLAY_NUMBER: z.string().trim().default('*712*MERCHANT*AMOUNT#'),

  /** Binance Payment Integration — explicit distinction between Binance Pay & On-chain USDT. */
  BINANCE_MODE: z.enum(['BINANCE_PAY', 'USDT_WALLET']).default('USDT_WALLET'),
  BINANCE_PAY_BASE_URL: z.string().trim().default('https://bpay.binanceapi.com'),
  BINANCE_PAY_CLIENT_ID: z.string().trim().default(''),
  BINANCE_PAY_API_KEY: z.string().trim().default(''),
  BINANCE_PAY_SECRET_KEY: z.string().trim().default(''),
  BINANCE_PAY_WEBHOOK_SECRET: z.string().trim().default(''),
  BINANCE_USDT_NETWORK: z.enum(['TRC20', 'BEP20', 'ERC20']).default('TRC20'),
  BINANCE_USDT_WALLET: z.string().trim().default(''),
  BINANCE_RPC_URL: z.string().trim().default(''),
  BINANCE_EXPLORER_API_KEY: z.string().trim().default(''),

  /** Telegram Bot <-> Backend HMAC shared secret & optional push notification tokens. */
  BOT_BACKEND_SHARED_SECRET: z.string().trim().default(''),
  CUSTOMER_BOT_TOKEN: z.string().trim().default(''),
  ADMIN_BOT_TOKEN: z.string().trim().default(''),
  BOT_API_URL: z.string().trim().default('http://localhost:4000'),

  /** SMTP Email Notifications. */
  SMTP_HOST: z.string().trim().default(''),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_SECURE: z
    .string()
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  SMTP_USER: z.string().trim().default(''),
  SMTP_PASS: z.string().trim().default(''),
  SMTP_FROM: z.string().trim().default('SSoma <no-reply@ssoma.store>'),

  /** Frontend & Public Backend URL / CORS allowlist. */
  FRONTEND_URL: z.string().trim().default('http://localhost:3000'),
  BACKEND_PUBLIC_URL: z.string().trim().default(''),
  CORS_ORIGINS: z.string().trim().default('http://localhost:3000'),

  /** Sifalo Pay Payment Gateway Configuration (HTTP Basic Auth on /gateway/, HMAC-SHA256 webhooks). */
  SIFALO_ENV: z.enum(['live', 'staging']).default('live'),
  SIFALO_API_USER: z.string().trim().default(''),
  SIFALO_API_KEY: z.string().trim().default(''),
  SIFALO_GATEWAY_URL: z.string().trim().default(''),
  SIFALO_CHECKOUT_URL: z.string().trim().default(''),
  SIFALO_WEBHOOK_SECRET: z.string().trim().default(''),
});

export type Env = z.infer<typeof EnvSchema>;

export function isPlaceholder(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  return (
    lower.startsWith('replace_with_') ||
    lower.includes('replace_with_') ||
    lower === 'your_api_key' ||
    lower === 'changeme' ||
    lower === 'your_secret_here'
  );
}

export function isValidBotSharedSecret(val: string): boolean {
  const trimmed = val.trim();
  return !isPlaceholder(trimmed) && trimmed.length >= 16;
}

function loadEnv(): Env {
  // Normalize empty/whitespace-only OS env vars to undefined so Zod `.default(...)`
  // values apply cleanly when optional variables are left blank in hosting dashboards.
  const normalized: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    normalized[key] = typeof value === 'string' && value.trim() === '' ? undefined : value;
  }

  const parsed = EnvSchema.safeParse(normalized);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    console.error('[env] Invalid environment configuration:');
    for (const line of issues) console.error('  -', line);
    throw new Error('Invalid environment configuration');
  }
  return parsed.data;
}

export const env: Env = loadEnv();

export function getClerkWebhookSecret(): string {
  const secret = env.CLERK_WEBHOOK_SIGNING_SECRET || env.CLERK_WEBHOOK_SECRET;
  return isPlaceholder(secret) ? '' : secret;
}

export function corsOrigins(): string[] {
  return env.CORS_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** True when a required integration has non-placeholder credentials configured. */
export const readiness = {
  mongo: () => !isPlaceholder(env.MONGODB_URI),
  clerk: () => !isPlaceholder(env.CLERK_SECRET_KEY),
  clerkWebhook: () => getClerkWebhookSecret().length > 0,
  ggSoma: () => !isPlaceholder(env.GG_SOMA_API_KEY),
  evc: () =>
    env.EVC_MODE === 'GATEWAY' &&
    !isPlaceholder(env.EVC_API_KEY) &&
    !isPlaceholder(env.EVC_MERCHANT_ID) &&
    !isPlaceholder(env.EVC_BASE_URL),
  binancePay: () =>
    env.BINANCE_MODE === 'BINANCE_PAY' &&
    (!isPlaceholder(env.BINANCE_PAY_API_KEY) || !isPlaceholder(env.BINANCE_PAY_CLIENT_ID)) &&
    !isPlaceholder(env.BINANCE_PAY_SECRET_KEY),
  binanceUsdt: () =>
    env.BINANCE_MODE === 'USDT_WALLET' &&
    !isPlaceholder(env.BINANCE_USDT_WALLET) &&
    !isPlaceholder(env.BINANCE_RPC_URL),
  binanceUsdtWalletConfigured: () => !isPlaceholder(env.BINANCE_USDT_WALLET),
  sifalo: () => !isPlaceholder(env.SIFALO_API_USER) && !isPlaceholder(env.SIFALO_API_KEY),
  sifaloKeyPresent: () => !isPlaceholder(env.SIFALO_API_KEY),
  sifaloWebhook: () => !isPlaceholder(env.SIFALO_WEBHOOK_SECRET),
  botAuth: () => isValidBotSharedSecret(env.BOT_BACKEND_SHARED_SECRET),
  customerBotPush: () => !isPlaceholder(env.CUSTOMER_BOT_TOKEN),
  adminBotPush: () => !isPlaceholder(env.ADMIN_BOT_TOKEN),
  smtp: () => !isPlaceholder(env.SMTP_HOST),
  deliveryEncryption: () =>
    !isPlaceholder(env.DELIVERY_ENCRYPTION_KEY) &&
    !/^0+$/.test(env.DELIVERY_ENCRYPTION_KEY.trim()),
};

export interface StartupValidationReport {
  errors: string[];
  warnings: string[];
}

/**
 * Produces human-readable startup diagnostics without ever revealing secret values.
 */
export function validateStartupConfig(): StartupValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!dotenvStatus.loaded && env.NODE_ENV !== 'test') {
    warnings.push(
      `No .env file found at ${dotenvStatus.path}; relying on OS environment variables.`,
    );
  }

  if (!readiness.botAuth()) {
    const raw = env.BOT_BACKEND_SHARED_SECRET.trim();
    const reason = !raw
      ? 'is missing'
      : isPlaceholder(raw)
        ? 'still contains a placeholder value'
        : 'is shorter than 16 characters';
    errors.push(
      `BOT_BACKEND_SHARED_SECRET ${reason}. Set a matching 64-char hex secret in both backend/.env and bot/.env so Telegram bots can authenticate to /api/v1/bot/*.`,
    );
  } else if (env.BOT_BACKEND_SHARED_SECRET.trim().length < 32) {
    warnings.push(
      'BOT_BACKEND_SHARED_SECRET is shorter than 32 characters; a 64-character hex secret is recommended.',
    );
  }

  if (env.NODE_ENV === 'production' && !readiness.deliveryEncryption()) {
    warnings.push(
      'DELIVERY_ENCRYPTION_KEY is not set to a unique 32-byte key in production.',
    );
  }

  if (!readiness.clerk()) {
    warnings.push('CLERK_SECRET_KEY is not configured; authenticated customer/admin routes will return 503.');
  }

  if (readiness.sifaloKeyPresent() && !readiness.sifalo()) {
    warnings.push(
      'SIFALO_API_KEY is configured, but SIFALO_API_USER is missing. Set both Username (SIFALO_API_USER) and API Key (SIFALO_API_KEY) from Sifalo Pay Merchant -> API.',
    );
  }

  if (readiness.sifalo() && env.NODE_ENV !== 'test') {
    const publicBase = env.BACKEND_PUBLIC_URL.trim();
    let validPublicHttps = false;
    if (publicBase) {
      try {
        const parsed = new URL(publicBase);
        validPublicHttps =
          parsed.protocol === 'https:' &&
          !['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
      } catch {
        validPublicHttps = false;
      }
    }
    if (!validPublicHttps) {
      warnings.push(
        'BACKEND_PUBLIC_URL is missing or not a public HTTPS URL; Sifalo Pay cannot reach POST /api/v1/webhooks/sifalo on localhost.',
      );
    }
  }

  return { errors, warnings };
}
