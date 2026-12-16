import { backendApi } from './apiClient.js';
import { botEnv, botReadiness, validateBotStartupConfig } from './config.js';
import { createCustomerBot } from './customerBot.js';

export async function startCustomerBot() {
  if (!botReadiness.customerToken()) {
    console.warn('[ssoma-customer-bot] CUSTOMER_BOT_TOKEN is not configured; skipping startup.');
    return null;
  }

  validateBotStartupConfig('customer');

  const authCheck = await backendApi.verifyBackendAuth();
  if (authCheck.reachable) {
    console.info(
      `[ssoma-customer-bot] Bot-to-backend authentication verified (database: ${authCheck.database ?? 'unknown'}).`,
    );
  } else {
    console.warn(
      `[ssoma-customer-bot] Warning: Backend API at ${botEnv.BACKEND_API_URL} is currently unreachable (${authCheck.reason ?? 'connection error'}). Bot will launch and retry on incoming requests.`,
    );
  }

  const bot = createCustomerBot(botEnv.CUSTOMER_BOT_TOKEN);
  process.once('SIGINT', () => bot.stop('SIGINT'));
  process.once('SIGTERM', () => bot.stop('SIGTERM'));

  await bot.launch(() => {
    console.info('[ssoma-customer-bot] Customer Telegram Bot launched in polling mode.');
  });
  return bot;
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`) {
  startCustomerBot().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
