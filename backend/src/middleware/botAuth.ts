import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { env, readiness } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { verifyBotSignature } from '../utils/security.js';
import { TelegramAccount, User, Notification, type Role } from '../models/index.js';
import { recordAudit } from '../services/auditService.js';
import { ensureTelegramCustomer } from '../services/userService.js';

/**
 * Authenticates requests originating from SSoma's Telegram Customer Bot or Admin Bot
 * using HMAC-SHA256 request signing (`X-SSoma-Bot-Timestamp`, `X-SSoma-Bot-Signature`).
 * Uses constant-time verification via `verifyBotSignature` -> `timingSafeEqualStr`.
 */
export const requireBotSignature: RequestHandler = (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  try {
    if (!readiness.botAuth()) {
      logger.error(
        { method: req.method, path: req.originalUrl },
        'Rejected bot request: BOT_BACKEND_SHARED_SECRET is missing or invalid in backend/.env',
      );
      throw AppError.serviceUnavailable(
        'Telegram bot backend authentication is not configured (missing or invalid BOT_BACKEND_SHARED_SECRET in backend/.env)',
        'BOT_AUTH_UNCONFIGURED',
      );
    }

    const timestampHeader = req.header('x-ssoma-bot-timestamp')?.trim();
    const signatureHeader = req.header('x-ssoma-bot-signature')?.trim();

    if (!timestampHeader || !signatureHeader) {
      logger.warn(
        { method: req.method, path: req.originalUrl },
        'Rejected bot request: missing authentication signature headers',
      );
      throw AppError.unauthorized(
        'Missing bot authentication headers (X-SSoma-Bot-Timestamp, X-SSoma-Bot-Signature)',
        'MISSING_BOT_AUTH_HEADERS',
      );
    }

    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : '';

    const ok = verifyBotSignature({
      secret: env.BOT_BACKEND_SHARED_SECRET,
      timestampHeader,
      signatureHeader,
      method: req.method,
      path: req.originalUrl,
      rawBody,
    });

    if (!ok) {
      logger.warn(
        { method: req.method, path: req.originalUrl },
        'Rejected bot request: invalid or expired HMAC signature',
      );
      throw AppError.unauthorized(
        'Invalid or expired bot request signature. Verify BOT_BACKEND_SHARED_SECRET matches between backend/.env and bot/.env.',
        'INVALID_BOT_SIGNATURE',
      );
    }

    next();
  } catch (err) {
    next(err);
  }
};

/**
 * Resolves a verified Telegram user ID (`X-SSoma-Telegram-User-Id`) directly to an
 * active SSoma customer account without requiring website login or account linking.
 *
 * - If the Telegram user already linked a website Clerk account, uses that account.
 * - Otherwise automatically creates or retrieves a standalone Telegram customer account
 *   anchored strictly to the numeric Telegram user ID (`tg:<tgUserId>`, `role: 'CUSTOMER'`).
 */
export const resolveTelegramCustomer: RequestHandler = async (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  try {
    const tgUserId = req.header('x-ssoma-telegram-user-id')?.trim();
    if (!tgUserId || !/^\d+$/.test(tgUserId)) {
      throw AppError.badRequest('Missing or invalid Telegram user ID header', 'INVALID_TG_USER_ID');
    }

    const chatId = req.header('x-ssoma-telegram-chat-id')?.trim() || undefined;
    const username = req.header('x-ssoma-telegram-username')?.trim() || undefined;
    const firstNameRaw = req.header('x-ssoma-telegram-first-name')?.trim();
    let firstName: string | undefined;
    if (firstNameRaw) {
      try {
        firstName = decodeURIComponent(firstNameRaw);
      } catch {
        firstName = firstNameRaw;
      }
    }

    const { user } = await ensureTelegramCustomer({
      tgUserId,
      chatId,
      username,
      firstName,
    });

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

/** Backwards-compatible alias for customer bot route handlers. */
export const requireLinkedTelegramUser: RequestHandler = resolveTelegramCustomer;

/**
 * Strictly authorizes Telegram Admin Bot requests:
 *  1. Valid bot HMAC signature (verified by `requireBotSignature` earlier in chain),
 *  2. Numeric `tgUserId` mapped 1-to-1 in `TelegramAccount` with `isAdminAllowed === true`,
 *  3. Linked active `User` with `role` in `allowedRoles` (defaults to `ADMIN` | `SUPER_ADMIN`).
 * Records audit trail for BOTH denied and authorized administrative attempts.
 */
export function requireTelegramRole(...allowedRoles: Role[]): RequestHandler {
  const roles = allowedRoles.length > 0 ? allowedRoles : (['ADMIN', 'SUPER_ADMIN'] as Role[]);
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const tgUserId = req.header('x-ssoma-telegram-user-id')?.trim();
      if (!tgUserId || !/^\d+$/.test(tgUserId)) {
        throw AppError.badRequest('Missing or invalid Telegram user ID header', 'INVALID_TG_USER_ID');
      }

      const tgAccount = await TelegramAccount.findOne({ tgUserId });
      const user = tgAccount
        ? await User.findOne({ clerkUserId: tgAccount.clerkUserId })
        : null;

      const isAuthorized =
        Boolean(tgAccount?.isAdminAllowed) &&
        Boolean(user?.isActive) &&
        Boolean(user && roles.includes(user.role as Role));

      if (!isAuthorized || !user) {
        await recordAudit({
          actor: `bot:unauthorized:tg:${tgUserId}`,
          actorRole: user?.role ?? 'UNLINKED',
          action: 'security.unauthorized_admin_bot_attempt',
          entityType: 'TelegramAdminBot',
          entityId: tgUserId,
          meta: {
            path: req.originalUrl,
            method: req.method,
            requiredRoles: roles,
            linkedRole: user?.role ?? null,
            isAdminAllowed: Boolean(tgAccount?.isAdminAllowed),
          },
          req,
        });

        await Notification.create({
          userClerkId: 'ADMIN',
          type: 'ADMIN_SECURITY_ALERT',
          title: 'Unauthorized Admin Bot Access Attempt',
          body: `Telegram user ID ${tgUserId} attempted to access ${req.method} ${req.originalUrl}. Access was denied.`,
          channels: ['website', 'telegram'],
        }).catch(() => undefined);

        throw AppError.forbidden(
          'Unauthorized Telegram identity for administrative operations',
          'ADMIN_BOT_FORBIDDEN',
        );
      }

      await recordAudit({
        actor: `bot:admin:${user.clerkUserId}:tg:${tgUserId}`,
        actorRole: user.role,
        action: 'bot.admin.authorized_access',
        entityType: 'TelegramAdminBot',
        entityId: `${req.method} ${req.path}`,
        meta: { tgUserId },
        req,
      });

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
}

export const requireTelegramAdmin: RequestHandler = requireTelegramRole('ADMIN', 'SUPER_ADMIN');
