import {
  Notification,
  Order,
  Payment,
  TelegramAccount,
  TelegramLinkToken,
  Transaction,
  User,
  type TelegramAccountDoc,
} from '../models/index.js';
import { AppError } from '../utils/errors.js';
import { randomToken, sha256Hex } from '../utils/security.js';
import { isTelegramStandaloneClerkId } from './userService.js';
import { recordAudit } from './auditService.js';
import { dispatchNotification } from './notificationService.js';
import { mergeCustomerWallets } from './walletService.js';

const LINK_TOKEN_TTL_MS = 10 * 60 * 1000; // 10 minutes short expiration

export interface IssueLinkTokenOptions {
  expectedTgUserId?: string;
  purpose?: 'CUSTOMER_LINK' | 'ADMIN_ENROLL';
}

/**
 * Generates a single-use, 10-minute cryptographic token (stored ONLY as SHA-256 hash)
 * for linking an authenticated SSoma website account to a Telegram user ID.
 * Never exposes or logs the plaintext token in audit logs.
 */
export async function issueTelegramLinkToken(
  clerkUserId: string,
  options?: IssueLinkTokenOptions,
): Promise<{
  token: string;
  expiresAt: Date;
  expiresInSeconds: number;
  expectedTgUserId: string | null;
  purpose: 'CUSTOMER_LINK' | 'ADMIN_ENROLL';
}> {
  const user = await User.findOne({ clerkUserId, isActive: true });
  if (!user) {
    throw AppError.notFound('Active user profile not found');
  }

  const purpose = options?.purpose ?? 'CUSTOMER_LINK';
  if (purpose === 'ADMIN_ENROLL' && user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN') {
    await recordAudit({
      actor: `customer:${clerkUserId}`,
      actorRole: user.role,
      action: 'security.unauthorized_admin_enroll_token_request',
      entityType: 'TelegramLinkToken',
      entityId: clerkUserId,
    });
    throw AppError.forbidden(
      'Only ADMIN or SUPER_ADMIN accounts can issue administrative enrollment tokens',
      'ADMIN_ENROLL_FORBIDDEN',
    );
  }

  const expectedTgUserId = options?.expectedTgUserId?.trim() || undefined;
  if (expectedTgUserId && !/^\d{5,20}$/.test(expectedTgUserId)) {
    throw AppError.badRequest(
      'Expected Telegram user ID must be a valid numeric Telegram ID',
      'INVALID_TG_USER_ID',
    );
  }

  // Invalidate any previous unused tokens for this user
  await TelegramLinkToken.deleteMany({ clerkUserId });

  const rawToken = randomToken(24);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + LINK_TOKEN_TTL_MS);

  await TelegramLinkToken.create({
    tokenHash,
    clerkUserId,
    expectedTgUserId,
    purpose,
    expiresAt,
  });

  await recordAudit({
    actor:
      user.role === 'ADMIN' || user.role === 'SUPER_ADMIN'
        ? `admin:${clerkUserId}`
        : `customer:${clerkUserId}`,
    actorRole: user.role,
    action: purpose === 'ADMIN_ENROLL' ? 'telegram.admin_enroll_token_issued' : 'telegram.link_token_issued',
    entityType: 'TelegramLinkToken',
    entityId: clerkUserId,
    meta: {
      purpose,
      boundToTgUserId: expectedTgUserId ?? null,
    },
  });

  return {
    token: rawToken,
    expiresAt,
    expiresInSeconds: Math.floor(LINK_TOKEN_TTL_MS / 1000),
    expectedTgUserId: expectedTgUserId ?? null,
    purpose,
  };
}

/**
 * Atomically validates and consumes a single-use link token from a Telegram Bot,
 * enforcing 1-to-1 uniqueness across both `tgUserId` and `clerkUserId`.
 *
 * Security invariants:
 *  - Never matches by Telegram username, display name, or phone number.
 *  - Enforces optional `expectedTgUserId` binding if set on token issuance.
 *  - Prevents overwriting an existing different `tgUserId` without explicit unlink.
 *  - When `requireAdminRole` is true (Admin Bot enrollment), requires `ADMIN` or
 *    `SUPER_ADMIN` role on the Clerk-backed SSoma account and blocks customers.
 */
export async function consumeTelegramLinkToken(params: {
  rawToken: string;
  tgUserId: string;
  tgUsername?: string;
  tgFirstName?: string;
  requireAdminRole?: boolean;
}): Promise<{
  account: TelegramAccountDoc;
  email?: string | null;
  role: string;
}> {
  const cleanToken = params.rawToken.trim();
  const cleanTgId = params.tgUserId.trim();

  if (!cleanToken || cleanToken.length < 10) {
    throw AppError.badRequest('Invalid link token format', 'INVALID_LINK_TOKEN');
  }
  if (!/^\d+$/.test(cleanTgId)) {
    throw AppError.badRequest('Invalid Telegram user ID', 'INVALID_TG_USER_ID');
  }

  const tokenHash = sha256Hex(cleanToken);

  // Single-use atomic find-and-delete where not expired
  const tokenDoc = await TelegramLinkToken.findOneAndDelete({
    tokenHash,
    expiresAt: { $gt: new Date() },
  });

  if (!tokenDoc) {
    if (params.requireAdminRole) {
      await recordAudit({
        actor: `bot:unauthorized:tg:${cleanTgId}`,
        action: 'security.invalid_admin_enroll_token',
        entityType: 'TelegramLinkToken',
        entityId: cleanTgId,
      });
    }
    throw AppError.unauthorized(
      'Link token is invalid, expired, or has already been used. Generate a fresh token from your SSoma Dashboard.',
      'LINK_TOKEN_INVALID_OR_EXPIRED',
    );
  }

  const user = await User.findOne({ clerkUserId: tokenDoc.clerkUserId, isActive: true });
  if (!user) {
    throw AppError.forbidden('Target SSoma account is not active', 'ACCOUNT_INACTIVE');
  }

  // Enforce Telegram user ID binding when token was locked to a specific tgUserId
  if (tokenDoc.expectedTgUserId && tokenDoc.expectedTgUserId !== cleanTgId) {
    await recordAudit({
      actor: `bot:unauthorized:tg:${cleanTgId}`,
      action: 'security.telegram_link_id_mismatch',
      entityType: 'TelegramAccount',
      entityId: cleanTgId,
      meta: {
        targetClerkUserId: user.clerkUserId,
        expectedTgUserId: tokenDoc.expectedTgUserId,
        actualTgUserId: cleanTgId,
      },
    });
    if (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN') {
      await dispatchNotification({
        userClerkId: 'ADMIN',
        type: 'ADMIN_SECURITY_ALERT',
        title: 'Blocked Admin Enrollment Attempt (Telegram ID Mismatch)',
        body: `Telegram ID ${cleanTgId} attempted to redeem a link token bound to Telegram ID ${tokenDoc.expectedTgUserId}.`,
      });
    }
    throw AppError.forbidden(
      'This enrollment token is bound to a different Telegram user ID.',
      'TELEGRAM_ID_MISMATCH',
    );
  }

  // Reject customer-role tokens on the Admin Bot enrollment endpoint
  if (params.requireAdminRole && user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN') {
    await recordAudit({
      actor: `customer:${user.clerkUserId}`,
      actorRole: user.role,
      action: 'security.unauthorized_admin_enrollment_attempt',
      entityType: 'TelegramAccount',
      entityId: cleanTgId,
      meta: { role: user.role },
    });
    await dispatchNotification({
      userClerkId: 'ADMIN',
      type: 'ADMIN_SECURITY_ALERT',
      title: 'Unauthorized Admin Bot Enrollment Attempt',
      body: `Customer account ${user.clerkUserId} (Telegram ID ${cleanTgId}) attempted to enroll on the SSoma Admin Bot.`,
    });
    throw AppError.forbidden(
      'Only ADMIN or SUPER_ADMIN accounts are authorized to enroll on the SSoma Admin Bot.',
      'ADMIN_ENROLLMENT_FORBIDDEN',
    );
  }

  // Ensure this tgUserId is not already linked to a DIFFERENT website Clerk user.
  // If this tgUserId only has a standalone Telegram-only account (`tg:<tgUserId>`),
  // seamlessly merge its existing Telegram orders/payments into the verified Clerk account!
  const existingForTg = await TelegramAccount.findOne({ tgUserId: cleanTgId });
  let mergedFromStandaloneId: string | null = null;
  let migratedOrders = 0;

  if (existingForTg && existingForTg.clerkUserId !== user.clerkUserId) {
    const isStandaloneTgAccount =
      isTelegramStandaloneClerkId(existingForTg.clerkUserId) ||
      existingForTg.isWebsiteLinked === false;

    if (!isStandaloneTgAccount) {
      throw AppError.conflict(
        'This Telegram account is already linked to another SSoma user. Unlink it first.',
        'TELEGRAM_ALREADY_LINKED_OTHER',
      );
    }
    mergedFromStandaloneId = existingForTg.clerkUserId;
  }

  // Prevent silently overwriting an existing SSoma account's different linked Telegram ID
  const existingForClerk = await TelegramAccount.findOne({ clerkUserId: user.clerkUserId });
  if (existingForClerk && existingForClerk.tgUserId !== cleanTgId) {
    throw AppError.conflict(
      'This SSoma account is already linked to another Telegram ID. Unlink the existing Telegram connection in Dashboard Settings first.',
      'ACCOUNT_ALREADY_LINKED_OTHER',
    );
  }

  const shouldGrantAdminBot = user.role === 'ADMIN' || user.role === 'SUPER_ADMIN';
  const cleanUsername = params.tgUsername?.trim().replace(/^@+/, '') || existingForTg?.tgUsername || undefined;
  const cleanFirstName = params.tgFirstName?.trim() || existingForTg?.tgFirstName || undefined;
  const preservedChatId = existingForTg?.tgChatId || undefined;

  if (mergedFromStandaloneId) {
    const [ordRes] = await Promise.all([
      Order.updateMany(
        { userClerkId: mergedFromStandaloneId },
        { $set: { userClerkId: user.clerkUserId, ...(user.email ? { customerEmail: user.email } : {}) } },
      ),
      Payment.updateMany(
        { userClerkId: mergedFromStandaloneId },
        { $set: { userClerkId: user.clerkUserId } },
      ),
      Transaction.updateMany(
        { userClerkId: mergedFromStandaloneId },
        { $set: { userClerkId: user.clerkUserId } },
      ),
      Notification.updateMany(
        { userClerkId: mergedFromStandaloneId },
        { $set: { userClerkId: user.clerkUserId } },
      ),
    ]);
    migratedOrders = ordRes.modifiedCount ?? 0;
    // Remove placeholder standalone Telegram User & old TelegramAccount before binding to Clerk User
    await mergeCustomerWallets(mergedFromStandaloneId, user.clerkUserId);
    await User.deleteOne({ clerkUserId: mergedFromStandaloneId, role: 'CUSTOMER' });
    await TelegramAccount.deleteOne({ _id: existingForTg!._id });
  }

  const account = await TelegramAccount.findOneAndUpdate(
    { clerkUserId: user.clerkUserId },
    {
      $set: {
        tgUserId: cleanTgId,
        ...(preservedChatId ? { tgChatId: preservedChatId } : {}),
        tgUsername: cleanUsername,
        tgFirstName: cleanFirstName,
        isWebsiteLinked: true,
        isAdminAllowed: shouldGrantAdminBot,
        linkedAt: new Date(),
      },
    },
    { upsert: true, returnDocument: 'after' },
  );

  if (!account) {
    throw AppError.unprocessable('Failed to link Telegram account');
  }

  // Keep optional Telegram identity metadata synchronized on the linked Clerk User
  await User.updateOne(
    { clerkUserId: user.clerkUserId },
    {
      $set: {
        telegramUserId: cleanTgId,
        ...(cleanUsername ? { telegramUsername: cleanUsername } : {}),
        ...(cleanFirstName ? { telegramFirstName: cleanFirstName } : {}),
        ...(preservedChatId ? { telegramChatId: preservedChatId } : {}),
      },
    },
  ).catch(() => undefined);

  if (mergedFromStandaloneId) {
    await recordAudit({
      actor: shouldGrantAdminBot ? `admin:${user.clerkUserId}` : `customer:${user.clerkUserId}`,
      actorRole: user.role,
      action: 'telegram.standalone_account_merged',
      entityType: 'TelegramAccount',
      entityId: cleanTgId,
      meta: { mergedFrom: mergedFromStandaloneId, migratedOrders },
    });
  }

  await recordAudit({
    actor: shouldGrantAdminBot ? `admin:${user.clerkUserId}` : `customer:${user.clerkUserId}`,
    actorRole: user.role,
    action: shouldGrantAdminBot ? 'telegram.admin_account_linked' : 'telegram.account_linked',
    entityType: 'TelegramAccount',
    entityId: cleanTgId,
    meta: { isAdminAllowed: shouldGrantAdminBot, role: user.role },
  });

  await dispatchNotification({
    userClerkId: user.clerkUserId,
    type: 'ACCOUNT_EVENT',
    title: shouldGrantAdminBot ? 'Admin Telegram Account Linked' : 'Telegram Account Linked',
    body: `Your SSoma ${user.role} profile has been securely linked to Telegram ID ${cleanTgId}.`,
  });

  return {
    account,
    email: user.email ?? null,
    role: user.role,
  };
}

export async function getLinkedTelegramStatus(clerkUserId: string) {
  const acc = await TelegramAccount.findOne({ clerkUserId });
  if (!acc) {
    return { linked: false as const, account: null };
  }
  return {
    linked: true as const,
    account: {
      tgUserId: acc.tgUserId,
      tgUsername: acc.tgUsername ?? null,
      tgFirstName: acc.tgFirstName ?? null,
      isAdminAllowed: acc.isAdminAllowed,
      linkedAt: acc.linkedAt,
    },
  };
}

export async function unlinkTelegramAccount(clerkUserId: string): Promise<boolean> {
  const deleted = await TelegramAccount.findOneAndDelete({ clerkUserId });
  await TelegramLinkToken.deleteMany({ clerkUserId });
  if (deleted) {
    await User.updateOne(
      { clerkUserId },
      {
        $unset: {
          telegramUserId: 1,
          telegramUsername: 1,
          telegramFirstName: 1,
          telegramChatId: 1,
        },
      },
    ).catch(() => undefined);
    await recordAudit({
      actor: `customer:${clerkUserId}`,
      action: 'telegram.account_unlinked',
      entityType: 'TelegramAccount',
      entityId: deleted.tgUserId,
    });
    await dispatchNotification({
      userClerkId: clerkUserId,
      type: 'ACCOUNT_EVENT',
      title: 'Telegram Account Unlinked',
      body: 'Your Telegram account was unlinked from your SSoma profile.',
    });
    return true;
  }
  return false;
}
