import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { verifyToken, createClerkClient } from '@clerk/express';
import { env, readiness, corsOrigins } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { ensureUserFromClerk } from '../services/userService.js';
import { recordAudit } from '../services/auditService.js';
import type { Role, UserDoc } from '../models/index.js';

export interface AuthenticatedActor {
  clerkUserId: string;
  role: Role;
  user: UserDoc;
}

declare global {
  namespace Express {
    interface Request {
      actor?: AuthenticatedActor;
      rawBody?: Buffer;
      requestId?: string;
    }
  }
}

export interface VerifiedSessionClaims {
  sub: string;
  email?: string;
  fullName?: string;
}

export type SessionVerifierFn = (token: string) => Promise<VerifiedSessionClaims>;

let testVerifierOverride: SessionVerifierFn | null = null;

/**
 * Test-only hook for injecting deterministic JWT verification in automated tests.
 * Strictly blocked outside NODE_ENV === 'test'.
 */
export function setTestSessionVerifier(fn: SessionVerifierFn | null): void {
  if (env.NODE_ENV !== 'test') {
    throw new Error('setTestSessionVerifier is strictly prohibited outside NODE_ENV=test');
  }
  testVerifierOverride = fn;
}

function extractSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.length > 0) return token;
  }
  // Support __session cookie when requests originate from same-site Clerk browser session
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    const parts = cookieHeader.split(';');
    for (const part of parts) {
      const [rawKey, ...rest] = part.trim().split('=');
      if (rawKey === '__session' && rest.length > 0) {
        return decodeURIComponent(rest.join('='));
      }
    }
  }
  return null;
}

async function verifyClerkJwt(token: string): Promise<VerifiedSessionClaims> {
  if (env.NODE_ENV === 'test' && testVerifierOverride) {
    try {
      return await testVerifierOverride(token);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw AppError.unauthorized('Invalid or expired session token', 'INVALID_SESSION_TOKEN');
    }
  }

  if (!readiness.clerk()) {
    throw AppError.serviceUnavailable(
      'Authentication service is not configured (missing CLERK_SECRET_KEY)',
      'CLERK_UNCONFIGURED',
    );
  }

  try {
    const allowedParties = corsOrigins();
    const payload = await verifyToken(token, {
      secretKey: env.CLERK_SECRET_KEY,
      ...(allowedParties.length > 0 ? { authorizedParties: allowedParties } : {}),
    });

    if (!payload.sub || typeof payload.sub !== 'string') {
      throw AppError.unauthorized('Token missing subject claim', 'INVALID_TOKEN');
    }

    return {
      sub: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      fullName: typeof payload.name === 'string' ? payload.name : undefined,
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw AppError.unauthorized('Invalid or expired session token', 'INVALID_SESSION_TOKEN');
  }
}

/**
 * Optional Clerk client helper when fetching profile metadata on first login.
 */
export function getClerkClient() {
  if (!readiness.clerk()) return null;
  return createClerkClient({
    secretKey: env.CLERK_SECRET_KEY,
    ...(env.CLERK_PUBLISHABLE_KEY ? { publishableKey: env.CLERK_PUBLISHABLE_KEY } : {}),
  });
}

/**
 * Requires a valid, non-expired Clerk session JWT and active MongoDB User record.
 * Never trusts client-supplied userId or role.
 */
export const requireAuthSession: RequestHandler = async (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  try {
    const token = extractSessionToken(req);
    if (!token) {
      throw AppError.unauthorized('Authentication required', 'AUTH_REQUIRED');
    }

    const claims = await verifyClerkJwt(token);
    let user = await ensureUserFromClerk(claims.sub, {
      email: claims.email,
      fullName: claims.fullName,
    });

    // Clerk Core 3 default session JWTs omit email/name; hydrate once via Clerk Backend API when missing
    if (!user.email && env.NODE_ENV !== 'test') {
      const client = getClerkClient();
      if (client) {
        try {
          const clerkUser = await client.users.getUser(claims.sub);
          const primaryEmail =
            clerkUser.emailAddresses?.find((e) => e.id === clerkUser.primaryEmailAddressId)
              ?.emailAddress ?? clerkUser.emailAddresses?.[0]?.emailAddress;
          const resolvedName =
            [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ').trim() || undefined;
          const avatarUrl = clerkUser.imageUrl;
          if (primaryEmail || resolvedName || avatarUrl) {
            user = await ensureUserFromClerk(claims.sub, {
              email: primaryEmail,
              fullName: resolvedName,
              avatarUrl,
            });
          }
        } catch {
          // Non-blocking best-effort enrichment; verified JWT authentication still succeeds
        }
      }
    }

    if (!user.isActive) {
      throw AppError.forbidden('Account is deactivated. Contact SSoma support.', 'ACCOUNT_INACTIVE');
    }

    req.actor = {
      clerkUserId: user.clerkUserId,
      role: user.role as Role,
      user,
    };

    next();
  } catch (err) {
    next(err);
  }
};

/**
 * Enforces server-side RBAC. Denies by default and records unauthorized attempts in AuditLog.
 */
export function requireRole(...allowedRoles: Role[]): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (!req.actor) {
        throw AppError.unauthorized('Authentication required', 'AUTH_REQUIRED');
      }
      if (!allowedRoles.includes(req.actor.role)) {
        await recordAudit({
          actor: `customer:${req.actor.clerkUserId}`,
          actorRole: req.actor.role,
          action: 'security.unauthorized_role_access',
          entityType: 'Endpoint',
          entityId: `${req.method} ${req.originalUrl}`,
          meta: { requiredRoles: allowedRoles, actualRole: req.actor.role },
          req,
        });
        throw AppError.forbidden('Insufficient permissions for this resource', 'FORBIDDEN_ROLE');
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
