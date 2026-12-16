import { backendApi } from './apiClient.js';
import { botEnv, botReadiness, validateBotStartupConfig } from './config.js';
import { createAdminBot } from './adminBot.js';

export async function startAdminBot() {
  if (!botReadiness.adminToken()) {
    console.warn('[ssoma-admin-bot] ADMIN_BOT_TOKEN is not configured; skipping startup.');
    return null;
  }

  validateBotStartupConfig('admin');

  const authCheck = await backendApi.verifyBackendAuth();
  if (authCheck.reachable) {
    console.info(
      `[ssoma-admin-bot] Bot-to-backend authentication verified (database: ${authCheck.database ?? 'unknown'}).`,
    );
  } else {
    console.warn(
      `[ssoma-admin-bot] Warning: Backend API at ${botEnv.BACKEND_API_URL} is currently unreachable (${authCheck.reason ?? 'connection error'}). Bot will launch and retry on incoming requests.`,
    );
  }

  const bot = createAdminBot(botEnv.ADMIN_BOT_TOKEN);
  process.once('SIGINT', () => bot.stop('SIGINT'));
  process.once('SIGTERM', () => bot.stop('SIGTERM'));

  await bot.launch(() => {
    console.info('[ssoma-admin-bot] Admin Telegram Bot launched in polling mode.');
  });
  return bot;
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`) {
  startAdminBot().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
