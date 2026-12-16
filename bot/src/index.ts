import { botReadiness, validateBotStartupConfig } from './config.js';
import { startCustomerBot } from './run-customer.js';
import { startAdminBot } from './run-admin.js';

async function main() {
  console.info('[ssoma-bot] Starting SSoma Telegram Bot suite...');
  if (!botReadiness.customerToken() && !botReadiness.adminToken()) {
    console.warn(
      '[ssoma-bot] Neither CUSTOMER_BOT_TOKEN nor ADMIN_BOT_TOKEN is configured. Populate bot/.env from bot/.env.example to connect to Telegram.',
    );
    return;
  }

  validateBotStartupConfig('all');

  await Promise.all([startCustomerBot(), startAdminBot()]);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
