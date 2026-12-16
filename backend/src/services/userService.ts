import type { WebhookEvent as ClerkWebhookPayload } from '@clerk/express/webhooks';
import {
  User,
  Order,
  TelegramAccount,
  WebhookEvent,
  type TelegramAccountDoc,
  type UserDoc,
  type Role,
} from '../models/index.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { pageParams, type Paged } from '../utils/domain.js';
import { recordAudit } from './auditService.js';

export interface ClerkProfileHints {
  email?: string;
  fullName?: string;
  phone?: string;
  avatarUrl?: string;
}

/**
 * Ensures a MongoDB User profile exists for a verified Clerk userId.
 * Never trusts client-provided roles; defaults strictly to CUSTOMER unless matching
 * INITIAL_SUPER_ADMIN_CLERK_ID configured by the platform owner in backend env.
 */
export async function ensureUserFromClerk(
  clerkUserId: string,
  hints?: ClerkProfileHints,
): Promise<UserDoc> {
  if (!clerkUserId || typeof clerkUserId !== 'string') {
    throw AppError.unauthorized('Invalid authenticated identity');
  }

  const isBootstrapSuperAdmin =
    Boolean(env.INITIAL_SUPER_ADMIN_CLERK_ID) &&
    clerkUserId === env.INITIAL_SUPER_ADMIN_CLERK_ID;

  const existing = await User.findOne({ clerkUserId });
  if (existing) {
    let dirty = false;
    if (hints?.email && !existing.email) {
      existing.email = hints.email.toLowerCase();
      dirty = true;
    }
    if (hints?.fullName && !existing.fullName) {
      existing.fullName = hints.fullName;
      dirty = true;
    }
    if (hints?.avatarUrl && existing.avatarUrl !== hints.avatarUrl) {
      existing.avatarUrl = hints.avatarUrl;
      dirty = true;
    }
    if (isBootstrapSuperAdmin && existing.role !== 'SUPER_ADMIN') {
      existing.role = 'SUPER_ADMIN';
      existing.roleAssignedAt = new Date();
      existing.roleAssignedBy = 'system:env_bootstrap';
      dirty = true;
    }
    if (dirty) await existing.save();
    return existing;
  }

  const initialRole: Role = isBootstrapSuperAdmin ? 'SUPER_ADMIN' : 'CUSTOMER';

  try {
    const created = await User.create({
      clerkUserId,
      email: hints?.email?.toLowerCase(),
      fullName: hints?.fullName,
      phone: hints?.phone,
      avatarUrl: hints?.avatarUrl,
      role: initialRole,
      isActive: true,
      ...(isBootstrapSuperAdmin
        ? { roleAssignedAt: new Date(), roleAssignedBy: 'system:env_bootstrap' }
        : {}),
    });
    return created;
  } catch (err: unknown) {
    // Handle concurrent first-request race on unique clerkUserId index
    if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
      const raced = await User.findOne({ clerkUserId });
      if (raced) return raced;
    }
    throw err;
  }
}

export interface TelegramCustomerHints {
  tgUserId: string;
  chatId?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
}

export function buildTelegramClerkId(tgUserId: string): string {
  return `tg:${tgUserId.trim()}`;
}

export function isTelegramStandaloneClerkId(clerkUserId: string): boolean {
  return clerkUserId.startsWith('tg:');
}

/**
 * Automatically creates or retrieves an SSoma customer profile from a verified
 * numeric Telegram user ID (`tgUserId`).
 *
 * Security & Identity Invariants:
 *  - Stable identity is strictly numeric `tgUserId` — NEVER mutable username or display name.
 *  - Standalone Telegram accounts are ALWAYS assigned `role: 'CUSTOMER'` and `isAdminAllowed: false`.
 *  - If this Telegram ID is already optionally linked to a website Clerk account, returns that
 *    linked `User` while keeping optional Telegram metadata synchronized.
 */
export async function ensureTelegramCustomer(params: TelegramCustomerHints): Promise<{
  user: UserDoc;
  telegramAccount: TelegramAccountDoc;
  isWebsiteLinked: boolean;
}> {
  const cleanTgId = params.tgUserId.trim();
  if (!cleanTgId || !/^\d+$/.test(cleanTgId)) {
    throw AppError.badRequest('Missing or invalid Telegram user ID', 'INVALID_TG_USER_ID');
  }

  const cleanUsername = params.username?.trim().replace(/^@+/, '') || undefined;
  const cleanFirstName = params.firstName?.trim() || undefined;
  const cleanLastName = params.lastName?.trim() || undefined;
  const cleanChatId = params.chatId?.trim() || undefined;
  const displayName = [cleanFirstName, cleanLastName].filter(Boolean).join(' ').trim();

  // 1. Check existing 1-to-1 TelegramAccount mapping (linked Clerk OR standalone Telegram)
  let tgAccount = await TelegramAccount.findOne({ tgUserId: cleanTgId });
  if (tgAccount) {
    const user = await User.findOne({ clerkUserId: tgAccount.clerkUserId });
    if (user) {
      if (!user.isActive) {
        throw AppError.forbidden('This SSoma customer account is inactive or suspended', 'ACCOUNT_INACTIVE');
      }

      let tgDirty = false;
      if (cleanUsername !== undefined && tgAccount.tgUsername !== cleanUsername) {
        tgAccount.tgUsername = cleanUsername;
        tgDirty = true;
      }
      if (cleanFirstName !== undefined && tgAccount.tgFirstName !== cleanFirstName) {
        tgAccount.tgFirstName = cleanFirstName;
        tgDirty = true;
      }
      if (cleanChatId && tgAccount.tgChatId !== cleanChatId) {
        tgAccount.tgChatId = cleanChatId;
        tgDirty = true;
      }
      if (tgDirty) {
        await tgAccount.save();
      }

      let userDirty = false;
      if (!user.telegramUserId) {
        user.telegramUserId = cleanTgId;
        userDirty = true;
      }
      if (cleanUsername !== undefined && user.telegramUsername !== cleanUsername) {
        user.telegramUsername = cleanUsername;
        userDirty = true;
      }
      if (cleanFirstName !== undefined && user.telegramFirstName !== cleanFirstName) {
        user.telegramFirstName = cleanFirstName;
        userDirty = true;
      }
      if (cleanChatId && user.telegramChatId !== cleanChatId) {
        user.telegramChatId = cleanChatId;
        userDirty = true;
      }
      if (
        displayName &&
        (!user.fullName || user.fullName.startsWith('Telegram User '))
      ) {
        user.fullName = displayName;
        userDirty = true;
      }
      if (userDirty) {
        await user.save().catch(() => undefined);
      }

      return {
        user,
        telegramAccount: tgAccount,
        isWebsiteLinked:
          !isTelegramStandaloneClerkId(user.clerkUserId) && tgAccount.isWebsiteLinked !== false,
      };
    }

    // Orphaned TelegramAccount referencing a deleted user — clean up safely before reprovisioning
    await TelegramAccount.deleteOne({ _id: tgAccount._id });
    tgAccount = null;
  }

  // 2. Auto-provision standalone Telegram customer (`clerkUserId: 'tg:<tgUserId>'`)
  const canonicalClerkId = buildTelegramClerkId(cleanTgId);
  let user = await User.findOne({
    $or: [{ clerkUserId: canonicalClerkId }, { telegramUserId: cleanTgId }],
  });

  if (!user) {
    try {
      user = await User.create({
        clerkUserId: canonicalClerkId,
        authSource: 'TELEGRAM',
        telegramUserId: cleanTgId,
        telegramUsername: cleanUsername,
        telegramFirstName: cleanFirstName,
        telegramChatId: cleanChatId || cleanTgId,
        fullName:
          displayName ||
          (cleanUsername ? `@${cleanUsername}` : `Telegram User ${cleanTgId}`),
        role: 'CUSTOMER',
        isActive: true,
      });
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
        user = await User.findOne({
          $or: [{ clerkUserId: canonicalClerkId }, { telegramUserId: cleanTgId }],
        });
      } else {
        throw err;
      }
    }
  }

  if (!user) {
    throw AppError.serviceUnavailable('Unable to initialize Telegram customer profile');
  }

  if (!user.isActive) {
    throw AppError.forbidden('This SSoma customer account is inactive or suspended', 'ACCOUNT_INACTIVE');
  }

  const isWebsiteLinked = !isTelegramStandaloneClerkId(user.clerkUserId);

  try {
    tgAccount = await TelegramAccount.findOneAndUpdate(
      { tgUserId: cleanTgId },
      {
        $set: {
          clerkUserId: user.clerkUserId,
          ...(cleanChatId ? { tgChatId: cleanChatId } : {}),
          ...(cleanUsername ? { tgUsername: cleanUsername } : {}),
          ...(cleanFirstName ? { tgFirstName: cleanFirstName } : {}),
        },
        $setOnInsert: {
          tgUserId: cleanTgId,
          isWebsiteLinked,
          isAdminAllowed: false,
          linkedAt: new Date(),
        },
      },
      { upsert: true, returnDocument: 'after' },
    );
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
      tgAccount = await TelegramAccount.findOne({ tgUserId: cleanTgId });
    } else {
      throw err;
    }
  }

  if (!tgAccount) {
    throw AppError.serviceUnavailable('Unable to bind Telegram customer identity');
  }

  return {
    user,
    telegramAccount: tgAccount,
    isWebsiteLinked,
  };
}

/**
 * Synchronize Clerk user lifecycle webhooks (`user.created`, `user.updated`, `user.deleted`)
 * with strict Svix event-id replay protection.
 */
export async function processClerkWebhook(
  evt: ClerkWebhookPayload,
  svixId: string,
): Promise<{ handled: boolean; duplicate: boolean }> {
  if (!svixId) {
    throw AppError.badRequest('Missing svix-id header', 'MISSING_WEBHOOK_ID');
  }

  try {
    await WebhookEvent.create({
      eventKey: `clerk:${svixId}`,
      provider: 'CLERK',
      eventType: evt.type,
    });
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
      return { handled: false, duplicate: true };
    }
    throw err;
  }

  if (evt.type === 'user.created' || evt.type === 'user.updated') {
    const data = evt.data;
    const primaryEmail =
      data.email_addresses?.find((e) => e.id === data.primary_email_address_id)?.email_address ??
      data.email_addresses?.[0]?.email_address;
    const primaryPhone =
      data.phone_numbers?.find((p) => p.id === data.primary_phone_number_id)?.phone_number ??
      data.phone_numbers?.[0]?.phone_number;
    const fullName = [data.first_name, data.last_name].filter(Boolean).join(' ').trim();

    const isBootstrapSuperAdmin =
      Boolean(env.INITIAL_SUPER_ADMIN_CLERK_ID) &&
      data.id === env.INITIAL_SUPER_ADMIN_CLERK_ID;

    await User.findOneAndUpdate(
      { clerkUserId: data.id },
      {
        $set: {
          ...(primaryEmail ? { email: primaryEmail.toLowerCase() } : {}),
          ...(fullName ? { fullName } : {}),
          ...(primaryPhone ? { phone: primaryPhone } : {}),
          ...(data.image_url ? { avatarUrl: data.image_url } : {}),
          ...(isBootstrapSuperAdmin ? { role: 'SUPER_ADMIN' } : {}),
        },
        $setOnInsert: {
          clerkUserId: data.id,
          isActive: true,
          ...(!isBootstrapSuperAdmin ? { role: 'CUSTOMER' } : {}),
        },
      },
      { upsert: true, returnDocument: 'after' },
    );

    await recordAudit({
      actor: 'webhook:clerk',
      action: `clerk.${evt.type}`,
      entityType: 'User',
      entityId: data.id,
    });
    return { handled: true, duplicate: false };
  }

  if (evt.type === 'user.deleted') {
    const clerkUserId = evt.data.id;
    if (clerkUserId) {
      await User.findOneAndUpdate(
        { clerkUserId },
        { $set: { isActive: false } },
      );
      await TelegramAccount.deleteOne({ clerkUserId });
      await recordAudit({
        actor: 'webhook:clerk',
        action: 'clerk.user.deleted',
        entityType: 'User',
        entityId: clerkUserId,
      });
    }
    return { handled: true, duplicate: false };
  }

  return { handled: false, duplicate: false };
}

/** Customer self-profile update — strictly blocks role or identity mass-assignment. */
export async function updateOwnProfile(
  clerkUserId: string,
  input: { fullName?: string; phone?: string },
): Promise<UserDoc> {
  const user = await User.findOneAndUpdate(
    { clerkUserId, isActive: true },
    {
      $set: {
        ...(input.fullName !== undefined ? { fullName: input.fullName.trim() } : {}),
        ...(input.phone !== undefined ? { phone: input.phone.trim() } : {}),
      },
    },
    { returnDocument: 'after' },
  );
  if (!user) {
    throw AppError.notFound('User profile not found');
  }
  return user;
}

/** Canonical role-based classification used consistently across directory tabs & counts. */
export function classifyUserAccountCategory(role?: string | null): Role {
  if (role === 'SUPER_ADMIN') return 'SUPER_ADMIN';
  if (role === 'ADMIN') return 'ADMIN';
  if (role === 'CUSTOMER') return 'CUSTOMER';
  return 'USER';
}

export interface AdminAccountCounts {
  all: number;
  customers: number;
  users: number;
  admins: number;
  superAdmins: number;
  active: number;
  suspended: number;
}

/**
 * Admin account listing separated cleanly by real assigned role (`USER`, `CUSTOMER`,
 * `ADMIN`, `SUPER_ADMIN`), with spend metrics, Telegram link status & server-side counts.
 */
export async function listUsersForAdmin(params: {
  page?: number;
  limit?: number;
  search?: string;
  role?: Role;
  category?: Role;
  status?: 'ACTIVE' | 'SUSPENDED';
  channel?: 'TELEGRAM' | 'CLERK';
  actorClerkId?: string;
}) {
  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 20);
  const andConditions: Record<string, unknown>[] = [];

  const targetCategory = params.category ?? params.role;
  if (targetCategory) {
    if (targetCategory === 'USER') {
      andConditions.push({
        $or: [
          { role: 'USER' },
          { role: { $nin: ['CUSTOMER', 'ADMIN', 'SUPER_ADMIN'] } },
        ],
      });
    } else {
      andConditions.push({ role: targetCategory });
    }
  }

  if (params.status === 'ACTIVE') {
    andConditions.push({ isActive: true });
  } else if (params.status === 'SUSPENDED') {
    andConditions.push({ isActive: false });
  }

  if (params.channel === 'TELEGRAM') {
    andConditions.push({
      $or: [{ authSource: 'TELEGRAM' }, { clerkUserId: /^tg:/ }],
    });
  } else if (params.channel === 'CLERK') {
    andConditions.push({
      authSource: { $ne: 'TELEGRAM' },
      clerkUserId: { $not: /^tg:/ },
    });
  }

  if (params.search?.trim()) {
    const rawSearch = params.search.trim();
    const cleanedHandle = rawSearch.replace(/^@+/, '');
    const escaped = rawSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedHandle = cleanedHandle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(escaped, 'i');
    const handleRx = new RegExp(escapedHandle || escaped, 'i');

    const matchingTgAccounts = await TelegramAccount.find({
      $or: [{ tgUserId: handleRx }, { tgUsername: handleRx }, { tgFirstName: rx }],
    })
      .select('clerkUserId')
      .limit(100)
      .lean();
    const tgClerkIds = matchingTgAccounts.map((t) => t.clerkUserId);

    andConditions.push({
      $or: [
        { email: rx },
        { fullName: rx },
        { clerkUserId: rx },
        { phone: rx },
        { telegramUserId: handleRx },
        { telegramUsername: handleRx },
        { telegramFirstName: rx },
        ...(tgClerkIds.length > 0 ? [{ clerkUserId: { $in: tgClerkIds } }] : []),
      ],
    });
  }

  const filter: Record<string, unknown> =
    andConditions.length > 0 ? { $and: andConditions } : {};

  const [rawItems, total, roleBuckets] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    User.countDocuments(filter),
    User.aggregate<{
      _id: { role: string | null; isActive: boolean | null };
      count: number;
    }>([
      {
        $group: {
          _id: { role: '$role', isActive: '$isActive' },
          count: { $sum: 1 },
        },
      },
    ]),
  ]);

  const counts: AdminAccountCounts = {
    all: 0,
    customers: 0,
    users: 0,
    admins: 0,
    superAdmins: 0,
    active: 0,
    suspended: 0,
  };
  for (const bucket of roleBuckets) {
    const cat = classifyUserAccountCategory(bucket._id?.role);
    const n = bucket.count || 0;
    counts.all += n;
    if (cat === 'SUPER_ADMIN') counts.superAdmins += n;
    else if (cat === 'ADMIN') counts.admins += n;
    else if (cat === 'CUSTOMER') counts.customers += n;
    else counts.users += n;

    if (bucket._id?.isActive === false) counts.suspended += n;
    else counts.active += n;
  }

  const clerkIds = rawItems.map((u) => u.clerkUserId);
  const [orderStats, tgAccounts] = clerkIds.length
    ? await Promise.all([
        Order.aggregate<{
          _id: string;
          orderCount: number;
          paidCount: number;
          totalSpendMinor: number;
        }>([
          { $match: { userClerkId: { $in: clerkIds } } },
          {
            $group: {
              _id: '$userClerkId',
              orderCount: { $sum: 1 },
              paidCount: {
                $sum: {
                  $cond: [{ $in: ['$status', ['PAID', 'PROCESSING', 'DELIVERED', 'COMPLETED']] }, 1, 0],
                },
              },
              totalSpendMinor: {
                $sum: {
                  $cond: [
                    { $in: ['$status', ['PAID', 'PROCESSING', 'DELIVERED', 'COMPLETED']] },
                    '$amount',
                    0,
                  ],
                },
              },
            },
          },
        ]),
        TelegramAccount.find({ clerkUserId: { $in: clerkIds } })
          .select('clerkUserId tgUserId tgUsername tgChatId isWebsiteLinked isAdminAllowed')
          .lean(),
      ])
    : [[], []];

  const statsMap = new Map(orderStats.map((s) => [s._id, s]));
  const tgMap = new Map(tgAccounts.map((t) => [t.clerkUserId, t]));

  const items = rawItems.map((u) => {
    const obj = u.toObject();
    const st = statsMap.get(u.clerkUserId);
    const tg = tgMap.get(u.clerkUserId);
    const isStandaloneTg =
      u.authSource === 'TELEGRAM' || isTelegramStandaloneClerkId(u.clerkUserId);
    const canonicalRole = classifyUserAccountCategory(u.role);
    const isStaff = canonicalRole === 'ADMIN' || canonicalRole === 'SUPER_ADMIN';
    return {
      ...obj,
      _id: String(u._id),
      role: canonicalRole,
      accountCategory: canonicalRole,
      authSource: isStandaloneTg ? 'TELEGRAM' : 'CLERK',
      websiteLinked: !isStandaloneTg,
      isSelf: Boolean(params.actorClerkId && u.clerkUserId === params.actorClerkId),
      purchaseCount: st?.paidCount ?? 0,
      orderCount: st?.orderCount ?? 0,
      totalSpendMinor: st?.totalSpendMinor ?? 0,
      telegramId: tg?.tgUserId ?? u.telegramUserId ?? null,
      telegramUsername: tg?.tgUsername ?? u.telegramUsername ?? null,
      telegramChatId: tg?.tgChatId ?? u.telegramChatId ?? null,
      telegramAdminAllowed: Boolean(tg?.isAdminAllowed && isStaff && u.isActive),
      roleAssignedAt: u.roleAssignedAt ?? null,
      roleAssignedBy: u.roleAssignedBy ?? null,
    };
  });

  return {
    items,
    total,
    page,
    limit,
    hasMore: skip + items.length < total,
    counts,
  };
}

/** SUPER_ADMIN-only role assignment & privilege management with strict self/escalation protection. */
export async function updateUserRoleBySuperAdmin(params: {
  actorClerkId: string;
  targetClerkId: string;
  role?: Role;
  isActive?: boolean;
  allowAdminBot?: boolean;
}): Promise<UserDoc> {
  // Backend defense-in-depth: re-verify actor holds active SUPER_ADMIN directly in MongoDB
  const actor = await User.findOne({ clerkUserId: params.actorClerkId, isActive: true });
  if (!actor || actor.role !== 'SUPER_ADMIN') {
    await recordAudit({
      actor: `admin:${params.actorClerkId}`,
      actorRole: actor?.role ?? 'UNKNOWN',
      action: 'security.unauthorized_role_change_attempt',
      entityType: 'User',
      entityId: params.targetClerkId,
      meta: { attemptedRole: params.role ?? null },
    });
    throw AppError.forbidden(
      'Only active SUPER_ADMIN accounts can modify user roles or privileges.',
      'SUPER_ADMIN_REQUIRED',
    );
  }

  const target = await User.findOne({ clerkUserId: params.targetClerkId });
  if (!target) {
    throw AppError.notFound('Target user not found');
  }

  // Never allow any user (including SUPER_ADMIN) to modify their own role or privileges
  if (actor.clerkUserId === target.clerkUserId) {
    await recordAudit({
      actor: `admin:${params.actorClerkId}`,
      actorRole: actor.role,
      action: 'security.self_privilege_modification_blocked',
      entityType: 'User',
      entityId: target.clerkUserId,
      meta: {
        attemptedRole: params.role ?? null,
        attemptedIsActive: params.isActive ?? null,
        attemptedAllowAdminBot: params.allowAdminBot ?? null,
      },
    });
    throw AppError.forbidden(
      'You cannot modify your own role, account status, or privileges.',
      'SELF_PRIVILEGE_MODIFICATION_FORBIDDEN',
    );
  }

  const previousRole = target.role;
  const previousActive = target.isActive;

  if (
    params.role &&
    (params.role === 'ADMIN' || params.role === 'SUPER_ADMIN') &&
    (target.authSource === 'TELEGRAM' || isTelegramStandaloneClerkId(target.clerkUserId))
  ) {
    throw AppError.unprocessable(
      'Standalone Telegram customer accounts must be linked to a verified SSoma website Clerk account before receiving ADMIN or SUPER_ADMIN privileges.',
      'WEBSITE_ACCOUNT_REQUIRED_FOR_ADMIN',
    );
  }

  if (
    target.role === 'SUPER_ADMIN' &&
    ((params.role && params.role !== 'SUPER_ADMIN') || params.isActive === false)
  ) {
    const superAdminCount = await User.countDocuments({
      role: 'SUPER_ADMIN',
      isActive: true,
    });
    if (superAdminCount <= 1) {
      throw AppError.unprocessable(
        'Cannot demote or deactivate the last active SUPER_ADMIN',
        'LAST_SUPER_ADMIN',
      );
    }
  }

  if (params.role && params.role !== target.role) {
    target.role = params.role;
    target.roleAssignedAt = new Date();
    target.roleAssignedBy = `admin:${params.actorClerkId}`;
  }
  if (params.isActive !== undefined) {
    target.isActive = params.isActive;
  }
  await target.save();

  if (params.allowAdminBot !== undefined) {
    const canBeAdminBot =
      params.allowAdminBot &&
      (target.role === 'ADMIN' || target.role === 'SUPER_ADMIN') &&
      target.isActive;
    await TelegramAccount.findOneAndUpdate(
      { clerkUserId: target.clerkUserId },
      { $set: { isAdminAllowed: canBeAdminBot } },
    );
  } else if (target.role === 'CUSTOMER' || target.role === 'USER' || !target.isActive) {
    await TelegramAccount.findOneAndUpdate(
      { clerkUserId: target.clerkUserId },
      { $set: { isAdminAllowed: false } },
    );
  }

  await recordAudit({
    actor: `admin:${params.actorClerkId}`,
    actorRole: 'SUPER_ADMIN',
    action: 'user.role_or_status_update',
    entityType: 'User',
    entityId: target.clerkUserId,
    meta: {
      previousRole,
      newRole: target.role,
      previousActive,
      newActive: target.isActive,
      allowAdminBot: params.allowAdminBot,
    },
  });

  return target;
}

/**
 * Allows active staff (`ADMIN` or `SUPER_ADMIN`) to suspend/reactivate non-privileged
 * accounts (`USER` / `CUSTOMER`). Only `SUPER_ADMIN` may suspend or reactivate
 * `ADMIN` / `SUPER_ADMIN` accounts, and self-modification is strictly prohibited.
 */
export async function updateAccountStatusByStaff(params: {
  actorClerkId: string;
  targetClerkId: string;
  isActive: boolean;
}): Promise<UserDoc> {
  const actor = await User.findOne({ clerkUserId: params.actorClerkId, isActive: true });
  if (!actor || (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN')) {
    throw AppError.forbidden('Administrative authorization required', 'FORBIDDEN_ROLE');
  }

  const target = await User.findOne({ clerkUserId: params.targetClerkId });
  if (!target) {
    throw AppError.notFound('Target user not found');
  }

  if (actor.clerkUserId === target.clerkUserId) {
    await recordAudit({
      actor: `admin:${params.actorClerkId}`,
      actorRole: actor.role,
      action: 'security.self_privilege_modification_blocked',
      entityType: 'User',
      entityId: target.clerkUserId,
      meta: { attemptedIsActive: params.isActive },
    });
    throw AppError.forbidden(
      'You cannot suspend, activate, or modify your own account privileges.',
      'SELF_PRIVILEGE_MODIFICATION_FORBIDDEN',
    );
  }

  const targetCategory = classifyUserAccountCategory(target.role);
  if (
    actor.role !== 'SUPER_ADMIN' &&
    (targetCategory === 'ADMIN' || targetCategory === 'SUPER_ADMIN')
  ) {
    await recordAudit({
      actor: `admin:${params.actorClerkId}`,
      actorRole: actor.role,
      action: 'security.unauthorized_privileged_account_modification',
      entityType: 'User',
      entityId: target.clerkUserId,
      meta: { targetRole: targetCategory, attemptedIsActive: params.isActive },
    });
    throw AppError.forbidden(
      'Only SUPER_ADMIN accounts can modify Admin or Super Admin accounts.',
      'SUPER_ADMIN_REQUIRED',
    );
  }

  if (targetCategory === 'SUPER_ADMIN' && params.isActive === false) {
    const superAdminCount = await User.countDocuments({
      role: 'SUPER_ADMIN',
      isActive: true,
    });
    if (superAdminCount <= 1) {
      throw AppError.unprocessable(
        'Cannot deactivate the last active SUPER_ADMIN',
        'LAST_SUPER_ADMIN',
      );
    }
  }

  const previousActive = target.isActive;
  target.isActive = params.isActive;
  await target.save();

  if (!target.isActive) {
    await TelegramAccount.findOneAndUpdate(
      { clerkUserId: target.clerkUserId },
      { $set: { isAdminAllowed: false } },
    );
  }

  await recordAudit({
    actor: `admin:${params.actorClerkId}`,
    actorRole: actor.role,
    action: 'user.account_status_update',
    entityType: 'User',
    entityId: target.clerkUserId,
    meta: {
      targetRole: targetCategory,
      previousActive,
      newActive: target.isActive,
    },
  });

  return target;
}
