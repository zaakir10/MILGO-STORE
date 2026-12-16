import type { Request, Response, NextFunction, RequestHandler } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { corsOrigins, env } from '../config/env.js';
import { randomId, sanitizeMongoInput } from '../utils/security.js';
import { AppError } from '../utils/errors.js';

const SAFE_REQUEST_ID_RX = /^[a-zA-Z0-9._:-]{6,80}$/;

/**
 * Assigns a traceable request ID (`X-Request-Id`) to every incoming HTTP request
 * and echoes it on the response so bot/frontend failures map 1-to-1 to server logs.
 */
export const requestIdMiddleware: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const incoming = req.header('X-Request-Id')?.trim();
  const requestId =
    incoming && SAFE_REQUEST_ID_RX.test(incoming) ? incoming : `req_${randomId(10)}`;
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
};

export const helmetMiddleware = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
  crossOriginResourcePolicy: { policy: 'cross-origin' },
});

export function buildCorsMiddleware(): RequestHandler {
  const allowed = new Set(corsOrigins());
  return cors({
    origin(origin, callback) {
      // Allow server-to-server / bot / curl requests without Origin header, or allowed browser origins
      if (!origin || allowed.has(origin)) {
        callback(null, true);
        return;
      }
      callback(AppError.forbidden(`Origin ${origin} is not permitted by CORS`, 'CORS_FORBIDDEN'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-Id',
      'X-Idempotency-Key',
      'X-SSoma-Bot-Timestamp',
      'X-SSoma-Bot-Signature',
      'X-SSoma-Telegram-User-Id',
      'X-SSoma-Telegram-Chat-Id',
      'X-SSoma-Telegram-Username',
      'X-SSoma-Telegram-First-Name',
      'X-SSoma-Telegram-Chat-Type',
    ],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  });
}

/**
 * Defense-in-depth NoSQL operator stripping across body and params.
 * Note: Express 5 `req.query` is a getter, so we sanitize `req.body` and `req.params`
 * directly while query parameters are strictly parsed through Zod schemas.
 */
export const mongoSanitizeMiddleware: RequestHandler = (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    req.body = sanitizeMongoInput(req.body);
  }
  if (req.params && typeof req.params === 'object') {
    for (const key of Object.keys(req.params)) {
      const val = req.params[key];
      if (typeof val === 'string' && val.startsWith('$')) {
        req.params[key] = val.replace(/^\$+/, '');
      }
    }
  }
  next();
};

function buildLimiter(windowMs: number, max: number, code: string): RequestHandler {
  return rateLimit({
    windowMs,
    max: env.NODE_ENV === 'test' ? Math.max(max, 500) : max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        error: {
          code,
          message: 'Too many requests. Please slow down and try again shortly.',
          ...(req.requestId ? { requestId: req.requestId } : {}),
        },
      });
    },
  });
}

export const generalApiLimiter = buildLimiter(60_000, 120, 'RATE_LIMITED');
export const checkoutRateLimiter = buildLimiter(60_000, 15, 'CHECKOUT_RATE_LIMITED');
export const authSensitiveLimiter = buildLimiter(60_000, 20, 'AUTH_RATE_LIMITED');
export const adminRateLimiter = buildLimiter(60_000, 90, 'ADMIN_RATE_LIMITED');
export const strictTestBurstLimiter = rateLimit({
  windowMs: 60_000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'Rate limit exceeded.',
        ...(req.requestId ? { requestId: req.requestId } : {}),
      },
    });
  },
});
