import express, { type Express } from 'express';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { ensureDbConnected, isDbConnected } from './config/db.js';
import { logger } from './utils/logger.js';
import {
  buildCorsMiddleware,
  generalApiLimiter,
  helmetMiddleware,
  mongoSanitizeMiddleware,
  requestIdMiddleware,
} from './middleware/security.js';
import { centralErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { readUploadedProductImage } from './services/uploadService.js';
import { runPendingMigrations } from './migrations/runMigrations.js';
import { publicRouter } from './routes/publicRoutes.js';
import { customerRouter, myOrdersRouter } from './routes/customerRoutes.js';
import { adminRouter } from './routes/adminRoutes.js';
import { botRouter } from './routes/botRoutes.js';
import { webhookRouter } from './routes/webhookRoutes.js';
import { getHealth } from './controllers/publicController.js';

export interface CreateAppOptions {
  /** Lazily initialize MongoDB + migrations on incoming requests (enabled automatically on Vercel). */
  ensureDbOnRequest?: boolean;
}

let serverlessMigrationsPromise: Promise<unknown> | null = null;

function ensureServerlessMigrationsOnce(): Promise<unknown> {
  if (!serverlessMigrationsPromise) {
    serverlessMigrationsPromise = runPendingMigrations().catch((err) => {
      // Allow a subsequent warm request to retry if an initial migration failed transiently
      serverlessMigrationsPromise = null;
      throw err;
    });
  }
  return serverlessMigrationsPromise;
}

export function createApp(options?: CreateAppOptions): Express {
  const app = express();
  const lazyDbInit = options?.ensureDbOnRequest ?? Boolean(process.env.VERCEL);

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(requestIdMiddleware);

  if (env.NODE_ENV !== 'test') {
    app.use(
      pinoHttp({
        logger,
        genReqId: (req) => (req as express.Request).requestId ?? '',
        autoLogging: {
          ignore: (req) => req.url === '/' || req.url === '/health' || req.url === '/api/v1/health',
        },
      }),
    );
  }

  app.use(helmetMiddleware);
  app.use(buildCorsMiddleware());
  app.use(generalApiLimiter);

  // Root status & browser favicon endpoints (fast, non-blocking even before DB connects)
  app.get('/', (_req, res) => {
    const dbUp = isDbConnected();
    res.status(200).json({
      success: true,
      data: {
        service: 'ssoma-backend',
        status: 'ok',
        database: dbUp ? 'connected' : 'disconnected',
        health: '/health',
        apiBase: '/api/v1',
      },
    });
  });
  app.get('/favicon.ico', (_req, res) => {
    res.status(204).end();
  });

  // In serverless environments (Vercel), connect MongoDB lazily and cache across warm invocations
  if (lazyDbInit) {
    app.use(async (_req, _res, next) => {
      await ensureDbConnected(ensureServerlessMigrationsOnce);
      next();
    });
  }

  // Mount signed webhooks BEFORE express.json() so raw payload bytes stay intact
  app.use('/api/v1/webhooks', webhookRouter);

  // Dedicated 4mb parser solely for authenticated admin image uploads (actual decoded limit = 2mb)
  app.use('/api/v1/admin/uploads', express.json({ limit: '4mb' }));

  // JSON body parser with strict 256kb size cap & rawBody capture for Bot HMAC verification
  const defaultJsonParser = express.json({
    limit: '256kb',
    verify: (req, _res, buf) => {
      (req as express.Request).rawBody = Buffer.from(buf);
    },
  });
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/v1/admin/uploads')) {
      return next();
    }
    return defaultJsonParser(req, res, next);
  });
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  app.use(mongoSanitizeMiddleware);

  // Public serving for validated admin-uploaded product images (strict MIME & nosniff)
  app.get('/uploads/products/:filename', (req, res, next) => {
    try {
      const media = readUploadedProductImage(String(req.params.filename ?? ''));
      res.setHeader('Content-Type', media.mimeType);
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(media.buffer);
    } catch (err) {
      next(err);
    }
  });

  // Root & versioned health endpoints
  app.get('/health', getHealth);

  // API v1 Routes
  app.use('/api/v1', publicRouter);
  app.use('/api/v1/customer', customerRouter);
  app.use('/api/v1/my-orders', myOrdersRouter);
  app.use('/api/v1/admin', adminRouter);
  app.use('/api/v1/bot', botRouter);

  app.use(notFoundHandler);
  app.use(centralErrorHandler);

  return app;
}

/** Default Express application instance for serverless runtimes (e.g. Vercel). */
export const app: Express = createApp();
export default app;
