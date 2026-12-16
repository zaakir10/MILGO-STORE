import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

/**
 * Resolve and load `bot/.env` relative to this module's location so
 * environment variables are initialized reliably regardless of `process.cwd()`.
 * Skipped automatically in `NODE_ENV=test` so tests remain hermetic.
 */
const __dirname = dirname(fileURLToPath(import.meta.url));
export const BOT_ENV_FILE_PATH = resolve(__dirname, '../.env');

function initBotDotEnv(): { loaded: boolean; path: string } {
  if (process.env.NODE_ENV === 'test') {
    return { loaded: false, path: BOT_ENV_FILE_PATH };
  }

  const targetPath = existsSync(BOT_ENV_FILE_PATH)
    ? BOT_ENV_FILE_PATH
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

export const botDotenvStatus = initBotDotEnv();

function normalizeBackendUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/api/v1')) {
    return trimmed.slice(0, -'/api/v1'.length);
  }
  return trimmed;
}

const BotEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
  CUSTOMER_BOT_TOKEN: z.string().trim().default(''),
  ADMIN_BOT_TOKEN: z.string().trim().default(''),
  BACKEND_API_URL: z
    .string()
    .trim()
    .default('http://localhost:4000')
    .transform(normalizeBackendUrl),
  BOT_BACKEND_SHARED_SECRET: z.string().trim().default(''),
  WEBSITE_URL: z.string().trim().default('http://localhost:3000'),
  SUPPORT_HANDLE: z.string().trim().default('@SSomaSupport'),
  SUPPORT_EMAIL: z.string().trim().default('support@ssoma.store'),
  BOT_MODE: z.enum(['polling', 'webhook']).default('polling'),
  BOT_WEBHOOK_DOMAIN: z.string().trim().default(''),
  BOT_WEBHOOK_PORT: z.coerce.number().int().positive().default(4100),
  BOT_WEBHOOK_SECRET_TOKEN: z.string().trim().default(''),
});

export type BotEnv = z.infer<typeof BotEnvSchema>;

export function isPlaceholder(v: string): boolean {
  const t = v.trim();
  if (!t) return true;
  const lower = t.toLowerCase();
  return (
    lower.startsWith('replace_with_') ||
    lower.includes('replace_with_') ||
    lower === 'changeme' ||
    lower === 'your_secret_here'
  );
}

export function isValidBotSharedSecret(v: string): boolean {
  const t = v.trim();
  return !isPlaceholder(t) && t.length >= 16;
}

export const botEnv: BotEnv = BotEnvSchema.parse(process.env);

export const botReadiness = {
  customerToken: () => !isPlaceholder(botEnv.CUSTOMER_BOT_TOKEN),
  adminToken: () => !isPlaceholder(botEnv.ADMIN_BOT_TOKEN),
  sharedSecret: () => isValidBotSharedSecret(botEnv.BOT_BACKEND_SHARED_SECRET),
};

export function validateBotStartupConfig(role: 'customer' | 'admin' | 'all'): void {
  if (!botDotenvStatus.loaded && botEnv.NODE_ENV !== 'test') {
    console.warn(
      `[ssoma-bot] Warning: .env file not found at ${botDotenvStatus.path}; relying on process environment variables.`,
    );
  }

  const hasToken =
    role === 'customer'
      ? botReadiness.customerToken()
      : role === 'admin'
        ? botReadiness.adminToken()
        : botReadiness.customerToken() || botReadiness.adminToken();

  if (!hasToken) {
    return;
  }

  if (!botReadiness.sharedSecret()) {
    const raw = botEnv.BOT_BACKEND_SHARED_SECRET.trim();
    const issue = !raw
      ? 'is missing'
      : isPlaceholder(raw)
        ? 'still contains a placeholder value'
        : 'must be at least 16 characters';
    throw new Error(
      `[ssoma-bot] Startup aborted: BOT_BACKEND_SHARED_SECRET ${issue} in bot/.env. Set BOT_BACKEND_SHARED_SECRET to match backend/.env before launching Telegram bots.`,
    );
  }

  if (botEnv.BOT_BACKEND_SHARED_SECRET.trim().length < 32) {
    console.warn(
      '[ssoma-bot] Warning: BOT_BACKEND_SHARED_SECRET is shorter than 32 characters; a 64-character hex secret is recommended.',
    );
  }
}
