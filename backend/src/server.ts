import mongoose from 'mongoose';
import { createApp } from './app.js';
import { connectDB } from './config/db.js';
import {
  dotenvStatus,
  env,
  readiness,
  validateStartupConfig,
} from './config/env.js';
import { logger } from './utils/logger.js';
import {
  startSupplierSyncScheduler,
  stopSupplierSyncScheduler,
} from './services/ggSomaService.js';
import { runPendingMigrations } from './migrations/runMigrations.js';

async function bootstrap() {
  const startup = validateStartupConfig();
  for (const warning of startup.warnings) {
    logger.warn(warning);
  }
  for (const error of startup.errors) {
    logger.error(error);
  }

  try {
    const dbConnected = await connectDB();
    if (dbConnected) {
      await runPendingMigrations();
    }
  } catch (err) {
    logger.error({ err }, 'Database connection failed on startup');
    if (env.NODE_ENV === 'production') {
      process.exit(1);
    }
  }

  const app = createApp();
  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info(
      {
        port: env.PORT,
        host: env.HOST,
        env: env.NODE_ENV,
        envFileLoaded: dotenvStatus.loaded,
        integrations: {
          mongo: readiness.mongo(),
          clerk: readiness.clerk(),
          ggSoma: readiness.ggSoma(),
          botAuth: readiness.botAuth(),
          evcGateway: readiness.evc(),
          binancePay: readiness.binancePay(),
          binanceUsdtRpc: readiness.binanceUsdt(),
        },
      },
      'SSoma Backend API server listening',
    );
    startSupplierSyncScheduler();
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Graceful shutdown initiated');
    stopSupplierSyncScheduler();
    server.close(async () => {
      try {
        await mongoose.disconnect();
      } catch {
        // ignore disconnect errors during shutdown
      }
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void bootstrap();
