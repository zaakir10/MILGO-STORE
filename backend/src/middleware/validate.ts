import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { AppError } from '../utils/errors.js';

export interface ValidationSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

declare global {
  namespace Express {
    interface Request {
      validatedQuery?: unknown;
    }
  }
}

/**
 * Validates incoming request segments with Zod and strips unknown fields
 * to prevent mass-assignment and injection attacks.
 */
export function validateRequest(schemas: ValidationSchemas): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (schemas.params) {
        const parsed = schemas.params.safeParse(req.params);
        if (!parsed.success) {
          throw AppError.badRequest(
            'Invalid URL parameters',
            'VALIDATION_ERROR',
            parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          );
        }
        req.params = parsed.data as Record<string, string>;
      }
      if (schemas.query) {
        const parsed = schemas.query.safeParse(req.query);
        if (!parsed.success) {
          throw AppError.badRequest(
            'Invalid query parameters',
            'VALIDATION_ERROR',
            parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          );
        }
        req.validatedQuery = parsed.data;
      }
      if (schemas.body) {
        const parsed = schemas.body.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw AppError.badRequest(
            'Invalid request payload',
            'VALIDATION_ERROR',
            parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          );
        }
        req.body = parsed.data;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
