import express, { type Express } from 'express';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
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
import { publicRouter } from './routes/publicRoutes.js';
import { customerRouter, myOrdersRouter } from './routes/customerRoutes.js';
import { adminRouter } from './routes/adminRoutes.js';
import { botRouter } from './routes/botRoutes.js';
import { webhookRouter } from './routes/webhookRoutes.js';
import { getHealth } from './controllers/publicController.js';

export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(requestIdMiddleware);

  if (env.NODE_ENV !== 'test') {
    app.use(
      pinoHttp({
        logger,
        genReqId: (req) => (req as express.Request).requestId ?? '',
        autoLogging: {
          ignore: (req) => req.url === '/health' || req.url === '/api/v1/health',
        },
      }),
    );
  }

  app.use(helmetMiddleware);
  app.use(buildCorsMiddleware());
  app.use(generalApiLimiter);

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
