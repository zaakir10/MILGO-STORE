import type { Request, Response, NextFunction, ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { env } from '../config/env.js';

export const notFoundHandler = (req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: `Endpoint ${req.method} ${req.path} does not exist`,
      ...(req.requestId ? { requestId: req.requestId } : {}),
    },
  });
};

const MONGO_UNAVAILABLE_ERROR_NAMES = new Set([
  'MongoNetworkError',
  'MongoServerSelectionError',
  'MongoTimeoutError',
  'MongooseServerSelectionError',
  'MongoNotConnectedError',
]);

/**
 * Centralized error handler. Logs real server-side technical errors with requestId
 * while never exposing stack traces or sensitive secrets to clients.
 */
export const centralErrorHandler: ErrorRequestHandler = (
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
) => {
  const reqIdMeta = req.requestId ? { requestId: req.requestId } : {};

  if (err instanceof AppError) {
    if (err.status >= 500) {
      logger.error(
        {
          requestId: req.requestId,
          method: req.method,
          path: req.originalUrl,
          status: err.status,
          code: err.code,
          message: err.message,
        },
        'Application 5xx error',
      );
    }
    res.status(err.status).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...reqIdMeta,
        ...(err.details !== undefined && env.NODE_ENV !== 'production'
          ? { details: err.details }
          : err.code === 'VALIDATION_ERROR' && err.details !== undefined
            ? { details: err.details }
            : {}),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        ...reqIdMeta,
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    });
    return;
  }

  // Malformed JSON payload from express.json()
  if (
    err instanceof SyntaxError &&
    'status' in err &&
    (err as { status?: number }).status === 400
  ) {
    res.status(400).json({
      success: false,
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON body',
        ...reqIdMeta,
      },
    });
    return;
  }

  // MongoDB duplicate key constraint violation
  if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
    res.status(409).json({
      success: false,
      error: {
        code: 'DUPLICATE_RESOURCE',
        message: 'A conflicting record with the same unique identifier or reference already exists',
        ...reqIdMeta,
      },
    });
    return;
  }

  // MongoDB connectivity / selection / timeout failure -> 503 DB_UNAVAILABLE with full server logging
  if (err instanceof Error && MONGO_UNAVAILABLE_ERROR_NAMES.has(err.name)) {
    logger.error(
      {
        requestId: req.requestId,
        err: { name: err.name, message: err.message },
        method: req.method,
        path: req.originalUrl,
      },
      'MongoDB connectivity error',
    );
    res.status(503).json({
      success: false,
      error: {
        code: 'DB_UNAVAILABLE',
        message: 'Database is temporarily unavailable. Please try again shortly.',
        ...reqIdMeta,
      },
    });
    return;
  }

  // Mongoose invalid ObjectId / schema validation errors (never escalate to HTTP 500)
  if (err instanceof Error && (err.name === 'CastError' || err.name === 'ValidationError')) {
    res.status(400).json({
      success: false,
      error: {
        code: err.name === 'CastError' ? 'INVALID_IDENTIFIER' : 'VALIDATION_ERROR',
        message: 'Invalid request parameter or payload format',
        ...reqIdMeta,
      },
    });
    return;
  }

  logger.error(
    {
      requestId: req.requestId,
      err: err instanceof Error ? { name: err.name, message: err.message } : String(err),
      method: req.method,
      path: req.originalUrl,
    },
    'Unhandled application error',
  );

  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected server error occurred',
      ...reqIdMeta,
    },
  });
};
