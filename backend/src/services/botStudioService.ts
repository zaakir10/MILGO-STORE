import { isDbConnected } from '../config/db.js';
import { env, readiness } from '../config/env.js';
import {
  AuditLog,
  BotConfig,
  BotSubscriber,
  BroadcastJob,
  Category,
  DEFAULT_PURCHASE_NOTIFICATION_TEMPLATE,
  getBotConfig,
  TelegramAccount,
  TelegramAnnouncementLog,
  UpdateCycle,
  type BotConfigDoc,
  type BotLocale,
  type BotMenuButtonConfig,
  type BotCommandConfig,
  type BroadcastAudience,
  type BroadcastJobDoc,
  type TelegramDestinationConfig,
  type UpdateCycleDoc,
} from '../models/index.js';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { randomToken } from '../utils/security.js';
import { recordAudit } from './auditService.js';
import { ensureTelegramCustomer } from './userService.js';
import {
  checkSubscriberDestinationMembership,
  fetchTelegramBotIdentity,
  resolveChatTargetIdentifier,
  sendTelegramStudioMessage,
  syncBotCommandsToTelegram,
  syncBotDescriptionToTelegram,
  TelegramApiError,
  verifyDestinationBotAdmin,
} from './telegramApiService.js';

const SYSTEM_LOCKED_COMMANDS = new Set(['start', 'link', 'language']);

function validateSafeUrl(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw AppError.badRequest(`Invalid URL format: "${trimmed}"`, 'INVALID_URL');
  }
  const isHttps = parsed.protocol === 'https:';
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (!isHttps && !isLocalHttp) {
    throw AppError.badRequest(
      'Only HTTPS URLs (or local development URLs) are permitted',
      'UNSAFE_URL_SCHEME',
    );
  }
  return parsed.toString();
}

function normalizeButtons(buttons: BotMenuButtonConfig[]): BotMenuButtonConfig[] {
  const sanitized = buttons.map((b) => {
    const cleanActionValue =
      b.actionType === 'CUSTOM_URL' ? validateSafeUrl(b.actionValue) : (b.actionValue ?? '').trim();
    if (b.actionType === 'CUSTOM_URL' && !cleanActionValue) {
      throw AppError.badRequest(
        `Button "${b.label}" with CUSTOM_URL action requires a valid HTTPS URL.`,
        'MISSING_CUSTOM_URL',
      );
    }
    return {
      ...b,
      label: b.label.trim().slice(0, 64),
      labelSo: b.labelSo?.trim().slice(0, 64) ?? '',
      labelAr: b.labelAr?.trim().slice(0, 64) ?? '',
      emoji: b.emoji?.trim().slice(0, 16) ?? '',
      actionValue: cleanActionValue,
      section: b.section ?? 'main_menu',
    };
  });

  // Sort deterministically by row then order and compact row indices 0..N
  sanitized.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.order - b.order));
  const seenRows = new Map<number, number>();
  const perRowCount = new Map<number, number>();
  let nextRow = 0;

  return sanitized.map((btn) => {
    if (!seenRows.has(btn.row)) {
      seenRows.set(btn.row, nextRow++);
    }
    const compactRow = seenRows.get(btn.row)!;
    const orderInRow = perRowCount.get(compactRow) ?? 0;
    perRowCount.set(compactRow, orderInRow + 1);
    return {
      ...btn,
      row: compactRow,
      order: orderInRow,
    };
  });
}

function normalizeCommands(commands: BotCommandConfig[]): BotCommandConfig[] {
  const result: BotCommandConfig[] = [];
  const seen = new Set<string>();

  for (const cmd of commands) {
    const slug = cmd.command.trim().toLowerCase().replace(/^\//, '').replace(/[^a-z0-9_]/g, '');
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const isLocked = SYSTEM_LOCKED_COMMANDS.has(slug);
    result.push({
      command: slug.slice(0, 32),
      description: (cmd.description || slug).trim().slice(0, 256),
      descriptionSo: cmd.descriptionSo?.trim().slice(0, 256) ?? '',
      descriptionAr: cmd.descriptionAr?.trim().slice(0, 256) ?? '',
      enabled: isLocked ? true : Boolean(cmd.enabled),
      visibleInMenu: isLocked ? true : Boolean(cmd.visibleInMenu),
      locked: isLocked,
    });
  }

  // Ensure critical system commands are never stripped
  for (const sysCmd of ['start', 'language', 'link']) {
    if (!seen.has(sysCmd)) {
      result.unshift({
        command: sysCmd,
        description:
          sysCmd === 'start'
            ? 'Refresh store menu & welcome'
            : sysCmd === 'language'
              ? 'Change bot language'
              : 'Link your SSoma web account',
        enabled: true,
        visibleInMenu: true,
        locked: true,
      });
    }
  }

  return result;
}

export interface AudienceCountsSummary {
  allSubscribers: number;
  active30d: number;
  linkedCustomers: number;
  unlinkedSubscribers: number;
  blockedCount: number;
}

export async function getBroadcastAudienceCounts(): Promise<AudienceCountsSummary> {
  if (!isDbConnected()) {
    return {
      allSubscribers: 0,
      active30d: 0,
      linkedCustomers: 0,
      unlinkedSubscribers: 0,
      blockedCount: 0,
    };
  }

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [allSubscribers, active30d, blockedCount, linkedAccounts] = await Promise.all([
    BotSubscriber.countDocuments({ isBlockedByUser: { $ne: true } }),
    BotSubscriber.countDocuments({
      isBlockedByUser: { $ne: true },
      lastInteractionAt: { $gte: thirtyDaysAgo },
    }),
    BotSubscriber.countDocuments({ isBlockedByUser: true }),
    TelegramAccount.find({}, { tgUserId: 1 }).lean(),
  ]);

  const linkedTgIds = linkedAccounts.map((a) => a.tgUserId).filter(Boolean);
  const linkedSubscribers =
    linkedTgIds.length > 0
      ? await BotSubscriber.countDocuments({
          isBlockedByUser: { $ne: true },
          tgUserId: { $in: linkedTgIds },
        })
      : 0;
  const linkedCustomers = Math.max(linkedSubscribers, linkedTgIds.length);
  const unlinkedSubscribers = Math.max(0, allSubscribers - linkedSubscribers);

  return {
    allSubscribers,
    active30d,
    linkedCustomers,
    unlinkedSubscribers,
    blockedCount,
  };
}

export function resolveMandatoryChannelDestination(config: {
  groupsAndChannels?: { publicChannel?: Partial<TelegramDestinationConfig> | null } | null;
  updatesChannel?: {
    enabled?: boolean;
    chatId?: string;
    username?: string;
    title?: string;
    inviteLink?: string;
  } | null;
}): TelegramDestinationConfig {
  const updatesDest: TelegramDestinationConfig = {
    chatId: config.updatesChannel?.chatId?.trim() || '',
    username: config.updatesChannel?.username?.trim() || '',
    title: config.updatesChannel?.title?.trim() || 'SSOMA Updates Channel',
    inviteLink: config.updatesChannel?.inviteLink?.trim() || '',
  };
  const publicDest: TelegramDestinationConfig = {
    chatId: config.groupsAndChannels?.publicChannel?.chatId?.trim() || '',
    username: config.groupsAndChannels?.publicChannel?.username?.trim() || '',
    title: config.groupsAndChannels?.publicChannel?.title?.trim() || 'SSOMA Updates Channel',
    inviteLink: config.groupsAndChannels?.publicChannel?.inviteLink?.trim() || '',
  };

  const hasUpdatesTarget = Boolean(resolveChatTargetIdentifier(updatesDest));
  const hasPublicTarget = Boolean(resolveChatTargetIdentifier(publicDest));

  if (config.updatesChannel?.enabled && hasUpdatesTarget) {
    return updatesDest;
  }
  if (hasPublicTarget) {
    return publicDest;
  }
  if (hasUpdatesTarget) {
    return updatesDest;
  }
  return updatesDest.inviteLink ? updatesDest : publicDest;
}

export async function getAdminBotStudioState() {
  const [
    configDoc,
    activeCycle,
    cycleHistory,
    categories,
    audienceCounts,
    recentBotAuditLogs,
    recentAnnouncements,
  ] = await Promise.all([
    getBotConfig(),
    UpdateCycle.findOne({ status: { $in: ['PREPARING', 'ACTIVE'] } })
      .sort({ refNumber: -1 })
      .lean(),
    UpdateCycle.find().sort({ refNumber: -1 }).limit(10).lean(),
    Category.find({ isActive: true }).sort({ sortOrder: 1, name: 1 }).lean(),
    getBroadcastAudienceCounts(),
    AuditLog.find({ action: { $regex: /^bot\./ } })
      .sort({ createdAt: -1 })
      .limit(15)
      .lean(),
    TelegramAnnouncementLog.find().sort({ createdAt: -1 }).limit(20).lean(),
  ]);

  // Compute live remaining pending count on active cycle safely
  let currentCycle = activeCycle;
  if (!currentCycle && cycleHistory.length > 0) {
    currentCycle = cycleHistory[0]!;
  }

  const commandCountsObj: Record<string, number> = {};
  if (configDoc.telemetry?.commandCounts) {
    const entries =
      configDoc.telemetry.commandCounts instanceof Map
        ? Array.from(configDoc.telemetry.commandCounts.entries())
        : Object.entries(configDoc.telemetry.commandCounts as Record<string, number>);
    for (const [k, v] of entries) {
      commandCountsObj[k] = Number(v) || 0;
    }
  }

  const groupTarget = resolveChatTargetIdentifier(configDoc.groupsAndChannels?.publicGroup);
  const channelTarget = resolveChatTargetIdentifier(configDoc.groupsAndChannels?.publicChannel);
  const updatesChannelTarget = resolveChatTargetIdentifier({
    chatId: configDoc.updatesChannel?.chatId || '',
    username: configDoc.updatesChannel?.username || '',
    title: configDoc.updatesChannel?.title || '',
    inviteLink: configDoc.updatesChannel?.inviteLink || '',
  });

  return {
    config: {
      configVersion: configDoc.configVersion,
      updatedAt: configDoc.updatedAt,
      updatedByClerkId: configDoc.updatedByClerkId,
      identity: {
        tokenConfigured: readiness.customerBotPush(),
        botId: configDoc.identity?.botId || '',
        botUsername: configDoc.identity?.botUsername || '',
        botFirstName: configDoc.identity?.botFirstName || 'SSoma Store Bot',
        descriptionText: configDoc.identity?.descriptionText || '',
        connectionStatus: readiness.customerBotPush()
          ? configDoc.identity?.connectionStatus || 'UNCONFIGURED'
          : 'UNCONFIGURED',
        connectionError: configDoc.identity?.connectionError || '',
        lastHealthCheckAt: configDoc.identity?.lastHealthCheckAt || null,
        lastCommandsSyncAt: configDoc.identity?.lastCommandsSyncAt || null,
      },
      menuLayout: {
        keyboardType: configDoc.menuLayout?.keyboardType || 'INLINE',
        buttons: configDoc.menuLayout?.buttons || [],
      },
      productBrowsing: configDoc.productBrowsing,
      welcomeMessage: configDoc.welcomeMessage,
      botCommands: configDoc.botCommands || [],
      helpAndPolicy: configDoc.helpAndPolicy,
      groupsAndChannels: {
        publicGroup: configDoc.groupsAndChannels?.publicGroup ?? {
          chatId: '',
          username: '',
          title: '',
          inviteLink: '',
        },
        publicChannel: configDoc.groupsAndChannels?.publicChannel ?? {
          chatId: '',
          username: '',
          title: '',
          inviteLink: '',
        },
        groupConfigured: Boolean(groupTarget),
        channelConfigured: Boolean(channelTarget || updatesChannelTarget),
      },
      updatesChannel: {
        enabled: Boolean(configDoc.updatesChannel?.enabled),
        chatId: configDoc.updatesChannel?.chatId || '',
        username: configDoc.updatesChannel?.username || '',
        title: configDoc.updatesChannel?.title || '',
        inviteLink: configDoc.updatesChannel?.inviteLink || '',
        autoAnnounceNewProducts: configDoc.updatesChannel?.autoAnnounceNewProducts !== false,
        autoAnnounceRestock: configDoc.updatesChannel?.autoAnnounceRestock !== false,
        autoAnnounceSoldOut: Boolean(configDoc.updatesChannel?.autoAnnounceSoldOut),
        autoAnnouncePromotions: Boolean(configDoc.updatesChannel?.autoAnnouncePromotions),
        autoPublishCatalogAfterSync: Boolean(configDoc.updatesChannel?.autoPublishCatalogAfterSync),
        catalogHeaderTitle:
          configDoc.updatesChannel?.catalogHeaderTitle || '📦 Available Products',
        lastCatalogPublishedAt: configDoc.updatesChannel?.lastCatalogPublishedAt || null,
        lastCatalogMessageIds: configDoc.updatesChannel?.lastCatalogMessageIds || [],
        lastCatalogProductCount: configDoc.updatesChannel?.lastCatalogProductCount ?? 0,
        verification: configDoc.updatesChannel?.verification ?? null,
        verificationCheckedAt: configDoc.updatesChannel?.verificationCheckedAt || null,
        channelConfigured: Boolean(updatesChannelTarget),
      },
      purchaseNotifications: {
        enabled: Boolean(configDoc.purchaseNotifications?.enabled),
        usePublicGroup: configDoc.purchaseNotifications?.usePublicGroup !== false,
        targetChatId: configDoc.purchaseNotifications?.targetChatId || '',
        template:
          configDoc.purchaseNotifications?.template || DEFAULT_PURCHASE_NOTIFICATION_TEMPLATE,
        lastSentAt: configDoc.purchaseNotifications?.lastSentAt || null,
        totalSentCount: configDoc.purchaseNotifications?.totalSentCount ?? 0,
      },
      customerAccess: configDoc.customerAccess,
      telemetry: {
        totalInteractions: configDoc.telemetry?.totalInteractions ?? 0,
        lastInteractionAt: configDoc.telemetry?.lastInteractionAt ?? null,
        commandCounts: commandCountsObj,
      },
    },
    categories: categories.map((c) => ({
      id: c._id.toString(),
      name: c.name,
      slug: c.slug,
      icon: c.icon,
    })),
    audienceCounts,
    updateCycle: {
      current: currentCycle
        ? {
            refNumber: currentCycle.refNumber,
            status: currentCycle.status,
            promptMessage: currentCycle.promptMessage,
            eligibleCount: currentCycle.eligibleCount,
            restartedCount: currentCycle.restartedCount,
            pendingCount: Math.max(0, currentCycle.eligibleCount - currentCycle.restartedCount),
            startedAt: currentCycle.startedAt,
            completedAt: currentCycle.completedAt,
          }
        : {
            refNumber: 0,
            status: 'INACTIVE' as const,
            promptMessage: '',
            eligibleCount: 0,
            restartedCount: 0,
            pendingCount: 0,
            startedAt: null,
            completedAt: null,
          },
      history: cycleHistory.map((h) => ({
        refNumber: h.refNumber,
        status: h.status,
        eligibleCount: h.eligibleCount,
        restartedCount: h.restartedCount,
        pendingCount: Math.max(0, h.eligibleCount - h.restartedCount),
        startedByClerkId: h.startedByClerkId,
        startedAt: h.startedAt,
        completedAt: h.completedAt,
      })),
    },
    recentAuditLogs: recentBotAuditLogs,
    recentAnnouncements,
  };
}

export async function testCustomerBotConnection(actorClerkId: string, actorRole: string) {
  await getBotConfig();
  if (!readiness.customerBotPush()) {
    await BotConfig.updateOne(
      { _id: '_ssoma_bot' },
      {
        $set: {
          'identity.connectionStatus': 'UNCONFIGURED',
          'identity.connectionError': 'CUSTOMER_BOT_TOKEN is missing or placeholder in backend/.env.',
          'identity.lastHealthCheckAt': new Date(),
        },
      },
    );
    throw AppError.serviceUnavailable(
      'Customer Bot token is not configured in backend/.env',
      'CUSTOMER_BOT_UNCONFIGURED',
    );
  }

  try {
    const me = await fetchTelegramBotIdentity(env.CUSTOMER_BOT_TOKEN);
    const botUsername = me.username ? `@${me.username}` : '';
    const botFirstName = me.first_name || 'SSoma Store Bot';
    const checkedAt = new Date();

    await BotConfig.updateOne(
      { _id: '_ssoma_bot' },
      {
        $set: {
          'identity.botId': String(me.id),
          'identity.botUsername': botUsername,
          'identity.botFirstName': botFirstName,
          'identity.connectionStatus': 'CONNECTED',
          'identity.connectionError': '',
          'identity.lastHealthCheckAt': checkedAt,
        },
      },
    );

    await recordAudit({
      actor: `admin:${actorClerkId}`,
      actorRole,
      action: 'bot.connection_verified',
      entityType: 'BotConfig',
      entityId: '_ssoma_bot',
      meta: { botUsername },
    });

    return {
      connected: true,
      botId: String(me.id),
      botUsername,
      botFirstName,
      checkedAt,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Failed to connect to Telegram API';
    await BotConfig.updateOne(
      { _id: '_ssoma_bot' },
      {
        $set: {
          'identity.connectionStatus': 'ERROR',
          'identity.connectionError': errMsg,
          'identity.lastHealthCheckAt': new Date(),
        },
      },
    );
    throw AppError.serviceUnavailable(errMsg, 'TELEGRAM_CONNECTION_FAILED');
  }
}

export interface BotConfigUpdateInput {
  expectedVersion?: number;
  identity?: {
    descriptionText?: string;
  };
  menuLayout?: {
    keyboardType?: 'INLINE' | 'REPLY';
    buttons?: BotMenuButtonConfig[];
  };
  productBrowsing?: {
    browseMethod?: 'CATEGORIES_FIRST' | 'ALL_PRODUCTS';
    categoriesPerRow?: number;
    productsPerPage?: number;
    categoryOrder?: string[];
    showDescription?: boolean;
    showStockStatus?: boolean;
    showDeliveryType?: boolean;
    purchaseButtonLabel?: string;
  };
  welcomeMessage?: {
    parseMode?: 'HTML' | 'Markdown';
    defaultLanguage?: BotLocale;
    enabledLanguages?: BotLocale[];
    messages?: Partial<Record<BotLocale, string>>;
  };
  botCommands?: BotCommandConfig[];
  helpAndPolicy?: {
    helpText?: Partial<Record<BotLocale, string>>;
    policyText?: Partial<Record<BotLocale, string>>;
  };
  groupsAndChannels?: {
    publicGroup?: { chatId?: string; username?: string; title?: string; inviteLink?: string };
    publicChannel?: { chatId?: string; username?: string; title?: string; inviteLink?: string };
  };
  updatesChannel?: {
    enabled?: boolean;
    chatId?: string;
    username?: string;
    title?: string;
    inviteLink?: string;
    autoAnnounceNewProducts?: boolean;
    autoAnnounceRestock?: boolean;
    autoAnnounceSoldOut?: boolean;
    autoAnnouncePromotions?: boolean;
    autoPublishCatalogAfterSync?: boolean;
    catalogHeaderTitle?: string;
  };
  purchaseNotifications?: {
    enabled?: boolean;
    usePublicGroup?: boolean;
    targetChatId?: string;
    template?: string;
  };
  customerAccess?: {
    requireMandatoryJoin?: boolean;
    requirePublicGroup?: boolean;
    requirePublicChannel?: boolean;
  };
  syncToTelegram?: boolean;
}

export async function updateAdminBotConfig(
  actorClerkId: string,
  actorRole: string,
  input: BotConfigUpdateInput,
) {
  const existing = await getBotConfig();

  if (
    input.expectedVersion !== undefined &&
    existing.configVersion !== input.expectedVersion
  ) {
    throw AppError.conflict(
      `Bot configuration was updated by another administrator (version ${existing.configVersion}). Reload the studio before applying changes.`,
      'CONFIG_VERSION_CONFLICT',
    );
  }

  const updateSet: Record<string, unknown> = {
    updatedByClerkId: actorClerkId,
  };

  if (input.identity?.descriptionText !== undefined) {
    updateSet['identity.descriptionText'] = input.identity.descriptionText.trim();
  }

  if (input.menuLayout?.keyboardType) {
    updateSet['menuLayout.keyboardType'] = input.menuLayout.keyboardType;
  }
  if (input.menuLayout?.buttons) {
    updateSet['menuLayout.buttons'] = normalizeButtons(input.menuLayout.buttons);
  }

  if (input.productBrowsing) {
    const pb = input.productBrowsing;
    if (pb.browseMethod) updateSet['productBrowsing.browseMethod'] = pb.browseMethod;
    if (pb.categoriesPerRow !== undefined)
      updateSet['productBrowsing.categoriesPerRow'] = pb.categoriesPerRow;
    if (pb.productsPerPage !== undefined)
      updateSet['productBrowsing.productsPerPage'] = pb.productsPerPage;
    if (pb.categoryOrder) updateSet['productBrowsing.categoryOrder'] = pb.categoryOrder;
    if (pb.showDescription !== undefined)
      updateSet['productBrowsing.showDescription'] = pb.showDescription;
    if (pb.showStockStatus !== undefined)
      updateSet['productBrowsing.showStockStatus'] = pb.showStockStatus;
    if (pb.showDeliveryType !== undefined)
      updateSet['productBrowsing.showDeliveryType'] = pb.showDeliveryType;
    if (pb.purchaseButtonLabel !== undefined)
      updateSet['productBrowsing.purchaseButtonLabel'] = pb.purchaseButtonLabel.trim();
  }

  if (input.welcomeMessage) {
    const wm = input.welcomeMessage;
    if (wm.parseMode) updateSet['welcomeMessage.parseMode'] = wm.parseMode;
    if (wm.defaultLanguage) updateSet['welcomeMessage.defaultLanguage'] = wm.defaultLanguage;
    if (wm.enabledLanguages && wm.enabledLanguages.length > 0) {
      updateSet['welcomeMessage.enabledLanguages'] = Array.from(new Set(wm.enabledLanguages));
    }
    if (wm.messages) {
      if (wm.messages.en !== undefined) updateSet['welcomeMessage.messages.en'] = wm.messages.en;
      if (wm.messages.so !== undefined) updateSet['welcomeMessage.messages.so'] = wm.messages.so;
      if (wm.messages.ar !== undefined) updateSet['welcomeMessage.messages.ar'] = wm.messages.ar;
    }
  }

  let normalizedCmds: BotCommandConfig[] | undefined;
  if (input.botCommands) {
    normalizedCmds = normalizeCommands(input.botCommands);
    updateSet['botCommands'] = normalizedCmds;
  }

  if (input.helpAndPolicy) {
    if (input.helpAndPolicy.helpText) {
      if (input.helpAndPolicy.helpText.en !== undefined)
        updateSet['helpAndPolicy.helpText.en'] = input.helpAndPolicy.helpText.en;
      if (input.helpAndPolicy.helpText.so !== undefined)
        updateSet['helpAndPolicy.helpText.so'] = input.helpAndPolicy.helpText.so;
      if (input.helpAndPolicy.helpText.ar !== undefined)
        updateSet['helpAndPolicy.helpText.ar'] = input.helpAndPolicy.helpText.ar;
    }
    if (input.helpAndPolicy.policyText) {
      if (input.helpAndPolicy.policyText.en !== undefined)
        updateSet['helpAndPolicy.policyText.en'] = input.helpAndPolicy.policyText.en;
      if (input.helpAndPolicy.policyText.so !== undefined)
        updateSet['helpAndPolicy.policyText.so'] = input.helpAndPolicy.policyText.so;
      if (input.helpAndPolicy.policyText.ar !== undefined)
        updateSet['helpAndPolicy.policyText.ar'] = input.helpAndPolicy.policyText.ar;
    }
  }

  if (input.groupsAndChannels) {
    if (input.groupsAndChannels.publicGroup) {
      const g = input.groupsAndChannels.publicGroup;
      const inviteLink = g.inviteLink ? validateSafeUrl(g.inviteLink) : '';
      updateSet['groupsAndChannels.publicGroup'] = {
        chatId: (g.chatId ?? existing.groupsAndChannels?.publicGroup?.chatId ?? '').trim(),
        username: (g.username ?? existing.groupsAndChannels?.publicGroup?.username ?? '').trim(),
        title: (g.title ?? existing.groupsAndChannels?.publicGroup?.title ?? '').trim(),
        inviteLink,
      };
      // Invalidate stale verification when destination changes
      updateSet['customerAccess.verification.status'] = 'UNVERIFIED';
    }
    if (input.groupsAndChannels.publicChannel) {
      const c = input.groupsAndChannels.publicChannel;
      const inviteLink = c.inviteLink ? validateSafeUrl(c.inviteLink) : '';
      updateSet['groupsAndChannels.publicChannel'] = {
        chatId: (c.chatId ?? existing.groupsAndChannels?.publicChannel?.chatId ?? '').trim(),
        username: (c.username ?? existing.groupsAndChannels?.publicChannel?.username ?? '').trim(),
        title: (c.title ?? existing.groupsAndChannels?.publicChannel?.title ?? '').trim(),
        inviteLink,
      };
      updateSet['customerAccess.verification.status'] = 'UNVERIFIED';
    }
  }

  if (input.updatesChannel) {
    const uc = input.updatesChannel;
    if (uc.enabled !== undefined) updateSet['updatesChannel.enabled'] = uc.enabled;
    if (uc.chatId !== undefined) {
      updateSet['updatesChannel.chatId'] = uc.chatId.trim();
      updateSet['updatesChannel.verification'] = null;
    }
    if (uc.username !== undefined) {
      updateSet['updatesChannel.username'] = uc.username.trim();
      updateSet['updatesChannel.verification'] = null;
    }
    if (uc.title !== undefined) updateSet['updatesChannel.title'] = uc.title.trim();
    if (uc.inviteLink !== undefined) {
      updateSet['updatesChannel.inviteLink'] = uc.inviteLink ? validateSafeUrl(uc.inviteLink) : '';
    }
    if (uc.autoAnnounceNewProducts !== undefined)
      updateSet['updatesChannel.autoAnnounceNewProducts'] = uc.autoAnnounceNewProducts;
    if (uc.autoAnnounceRestock !== undefined)
      updateSet['updatesChannel.autoAnnounceRestock'] = uc.autoAnnounceRestock;
    if (uc.autoAnnounceSoldOut !== undefined)
      updateSet['updatesChannel.autoAnnounceSoldOut'] = uc.autoAnnounceSoldOut;
    if (uc.autoAnnouncePromotions !== undefined)
      updateSet['updatesChannel.autoAnnouncePromotions'] = uc.autoAnnouncePromotions;
    if (uc.autoPublishCatalogAfterSync !== undefined)
      updateSet['updatesChannel.autoPublishCatalogAfterSync'] = uc.autoPublishCatalogAfterSync;
    if (uc.catalogHeaderTitle !== undefined)
      updateSet['updatesChannel.catalogHeaderTitle'] =
        uc.catalogHeaderTitle.trim() || '📦 Available Products';
  }

  if (input.purchaseNotifications) {
    const pn = input.purchaseNotifications;
    if (pn.enabled !== undefined) updateSet['purchaseNotifications.enabled'] = pn.enabled;
    if (pn.usePublicGroup !== undefined)
      updateSet['purchaseNotifications.usePublicGroup'] = pn.usePublicGroup;
    if (pn.targetChatId !== undefined)
      updateSet['purchaseNotifications.targetChatId'] = pn.targetChatId.trim();
    if (pn.template !== undefined)
      updateSet['purchaseNotifications.template'] =
        pn.template.trim() || DEFAULT_PURCHASE_NOTIFICATION_TEMPLATE;
  }

  if (input.customerAccess) {
    const ca = input.customerAccess;
    const nextGroup = input.groupsAndChannels?.publicGroup ?? existing.groupsAndChannels?.publicGroup;
    const mergedUpdatesChannel = {
      enabled:
        input.updatesChannel?.enabled ?? existing.updatesChannel?.enabled ?? false,
      chatId:
        input.updatesChannel?.chatId ?? existing.updatesChannel?.chatId ?? '',
      username:
        input.updatesChannel?.username ?? existing.updatesChannel?.username ?? '',
      title:
        input.updatesChannel?.title ?? existing.updatesChannel?.title ?? 'SSOMA Updates Channel',
      inviteLink:
        input.updatesChannel?.inviteLink ?? existing.updatesChannel?.inviteLink ?? '',
    };
    const nextChannel = resolveMandatoryChannelDestination({
      groupsAndChannels: {
        publicChannel:
          input.groupsAndChannels?.publicChannel ?? existing.groupsAndChannels?.publicChannel,
      },
      updatesChannel: mergedUpdatesChannel,
    });

    if (ca.requirePublicGroup && !resolveChatTargetIdentifier(nextGroup)) {
      throw AppError.badRequest(
        'Cannot enable Mandatory Group Membership until a Telegram Group ID or @username is configured under Mandatory Group settings.',
        'GROUP_DESTINATION_INCOMPLETE',
      );
    }
    if (ca.requirePublicChannel && !resolveChatTargetIdentifier(nextChannel)) {
      throw AppError.badRequest(
        'Cannot enable Mandatory Channel Membership until a Telegram Updates Channel ID or @username is configured.',
        'CHANNEL_DESTINATION_INCOMPLETE',
      );
    }

    const finalRequireGroup =
      ca.requirePublicGroup ?? Boolean(existing.customerAccess?.requirePublicGroup);
    const finalRequireChannel =
      ca.requirePublicChannel ?? Boolean(existing.customerAccess?.requirePublicChannel);

    if (ca.requirePublicGroup !== undefined) {
      updateSet['customerAccess.requirePublicGroup'] = ca.requirePublicGroup;
    }
    if (ca.requirePublicChannel !== undefined) {
      updateSet['customerAccess.requirePublicChannel'] = ca.requirePublicChannel;
    }

    if (ca.requireMandatoryJoin !== undefined) {
      updateSet['customerAccess.requireMandatoryJoin'] = ca.requireMandatoryJoin;
    } else if (ca.requirePublicGroup === true || ca.requirePublicChannel === true) {
      // Automatically activate mandatory join gate when an admin enables Group or Channel membership
      updateSet['customerAccess.requireMandatoryJoin'] = true;
    } else if (!finalRequireGroup && !finalRequireChannel) {
      updateSet['customerAccess.requireMandatoryJoin'] = false;
    }
  }

  const filter: Record<string, unknown> = { _id: '_ssoma_bot' };
  if (input.expectedVersion !== undefined) {
    filter.configVersion = input.expectedVersion;
  }

  const updated = await BotConfig.findOneAndUpdate(
    filter,
    {
      $set: updateSet,
      $inc: { configVersion: 1 },
    },
    { returnDocument: 'after' },
  );

  if (!updated) {
    throw AppError.conflict(
      'Bot configuration version conflict detected. Reload and reapply your edits.',
      'CONFIG_VERSION_CONFLICT',
    );
  }

  const telegramSync: {
    commandsSynced: boolean;
    descriptionSynced: boolean;
    warnings: string[];
  } = {
    commandsSynced: false,
    descriptionSynced: false,
    warnings: [],
  };

  if (input.syncToTelegram !== false && readiness.customerBotPush()) {
    if (normalizedCmds) {
      try {
        await syncBotCommandsToTelegram(env.CUSTOMER_BOT_TOKEN, normalizedCmds);
        await BotConfig.updateOne(
          { _id: '_ssoma_bot' },
          { $set: { 'identity.lastCommandsSyncAt': new Date() } },
        );
        telegramSync.commandsSynced = true;
      } catch (err) {
        telegramSync.warnings.push(
          `Saved to SSoma DB, but syncing commands to Telegram failed: ${
            err instanceof Error ? err.message : 'Telegram API error'
          }`,
        );
      }
    }
    if (input.identity?.descriptionText !== undefined) {
      try {
        await syncBotDescriptionToTelegram(env.CUSTOMER_BOT_TOKEN, input.identity.descriptionText);
        telegramSync.descriptionSynced = true;
      } catch (err) {
        telegramSync.warnings.push(
          `Saved description, but Telegram setMyDescription failed: ${
            err instanceof Error ? err.message : 'Telegram API error'
          }`,
        );
      }
    }
  }

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    actorRole,
    action: 'bot.config_updated',
    entityType: 'BotConfig',
    entityId: '_ssoma_bot',
    meta: {
      configVersion: updated.configVersion,
      updatedKeys: Object.keys(input),
      commandsSynced: telegramSync.commandsSynced,
    },
  });

  const studioState = await getAdminBotStudioState();
  return {
    ...studioState,
    telegramSync,
  };
}

export async function verifyBotAdminOnDestinations(actorClerkId: string, actorRole: string) {
  const config = await getBotConfig();

  if (!readiness.customerBotPush()) {
    throw AppError.serviceUnavailable(
      'CUSTOMER_BOT_TOKEN must be configured in backend/.env before verifying bot admin status.',
      'CUSTOMER_BOT_UNCONFIGURED',
    );
  }

  const me = await fetchTelegramBotIdentity(env.CUSTOMER_BOT_TOKEN);
  const mandatoryChannelDest = resolveMandatoryChannelDestination(config);

  const checkGroup =
    Boolean(config.customerAccess?.requirePublicGroup) ||
    Boolean(resolveChatTargetIdentifier(config.groupsAndChannels?.publicGroup)) ||
    Boolean(config.groupsAndChannels?.publicGroup?.inviteLink);

  const checkChannel =
    Boolean(config.customerAccess?.requirePublicChannel) ||
    Boolean(resolveChatTargetIdentifier(mandatoryChannelDest)) ||
    Boolean(mandatoryChannelDest.inviteLink);

  const groupResult = checkGroup
    ? await verifyDestinationBotAdmin(
        env.CUSTOMER_BOT_TOKEN,
        me.id,
        config.groupsAndChannels?.publicGroup,
        'group',
        me.username,
      )
    : null;

  const channelResult = checkChannel
    ? await verifyDestinationBotAdmin(
        env.CUSTOMER_BOT_TOKEN,
        me.id,
        mandatoryChannelDest,
        'channel',
        me.username,
      )
    : null;

  const failures: string[] = [];
  if (config.customerAccess?.requirePublicGroup && (!groupResult || !groupResult.botIsAdmin)) {
    failures.push(groupResult?.error || 'Bot is not an administrator in the configured public group.');
  } else if (groupResult && !groupResult.botIsAdmin) {
    failures.push(groupResult.error || 'Group destination failed admin check.');
  }

  if (
    config.customerAccess?.requirePublicChannel &&
    (!channelResult || !channelResult.botIsAdmin)
  ) {
    failures.push(
      channelResult?.error || 'Bot is not an administrator in the configured public channel.',
    );
  } else if (channelResult && !channelResult.botIsAdmin) {
    failures.push(channelResult.error || 'Channel destination failed admin check.');
  }

  const verifiedAt = new Date();
  const overallStatus =
    !groupResult && !channelResult
      ? ('UNVERIFIED' as const)
      : failures.length === 0
        ? ('VERIFIED' as const)
        : ('FAILED' as const);

  const verificationResult = {
    status: overallStatus,
    checkedAt: verifiedAt,
    group: groupResult,
    channel: channelResult,
    summaryError: failures.length > 0 ? failures.join(' ') : null,
  };

  await BotConfig.updateOne(
    { _id: '_ssoma_bot' },
    {
      $set: {
        'identity.botId': String(me.id),
        'identity.botUsername': me.username ? `@${me.username}` : '',
        'identity.botFirstName': me.first_name || 'SSoma Store Bot',
        'identity.connectionStatus': 'CONNECTED',
        'identity.lastHealthCheckAt': verifiedAt,
        'customerAccess.verification': verificationResult,
      },
    },
  );

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    actorRole,
    action: 'bot.admin_destinations_verified',
    entityType: 'BotConfig',
    entityId: '_ssoma_bot',
    meta: {
      status: overallStatus,
      groupAdmin: groupResult?.botIsAdmin ?? null,
      channelAdmin: channelResult?.botIsAdmin ?? null,
    },
  });

  return verificationResult;
}

// --- Update Cycle Management ------------------------------------------------

export async function startUpdateCycle(
  actorClerkId: string,
  actorRole: string,
  promptMessage?: string,
): Promise<UpdateCycleDoc> {
  const active = await UpdateCycle.findOne({ status: { $in: ['PREPARING', 'ACTIVE'] } });
  if (active) {
    throw AppError.conflict(
      `Update cycle Ref #${active.refNumber} is already ${active.status}. Stop or complete it before starting a new cycle.`,
      'UPDATE_CYCLE_ALREADY_ACTIVE',
    );
  }

  const latest = await UpdateCycle.findOne().sort({ refNumber: -1 }).lean();
  const nextRef = (latest?.refNumber ?? 0) + 1;

  // Snapshot eligible active subscribers WITHOUT sending broadcast messages
  const eligibleCount = await BotSubscriber.countDocuments({ isBlockedByUser: { $ne: true } });

  const cycle = await UpdateCycle.create({
    refNumber: nextRef,
    status: 'ACTIVE',
    promptMessage:
      promptMessage?.trim() ||
      'A new SSoma store bot update is ready. Send /start to load the latest menu and features.',
    eligibleCount,
    restartedCount: 0,
    startedByClerkId: actorClerkId,
    startedAt: new Date(),
  });

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    actorRole,
    action: 'bot.update_cycle_started',
    entityType: 'UpdateCycle',
    entityId: String(nextRef),
    meta: { refNumber: nextRef, eligibleCount },
  });

  return cycle;
}

export async function stopUpdateCycle(
  actorClerkId: string,
  actorRole: string,
  outcome: 'CANCELLED' | 'COMPLETED' = 'CANCELLED',
): Promise<UpdateCycleDoc> {
  const cycle = await UpdateCycle.findOne({ status: { $in: ['PREPARING', 'ACTIVE'] } }).sort({
    refNumber: -1,
  });
  if (!cycle) {
    throw AppError.notFound('No active update cycle is currently running');
  }

  cycle.status = outcome;
  cycle.stoppedByClerkId = actorClerkId;
  cycle.completedAt = new Date();
  await cycle.save();

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    actorRole,
    action:
      outcome === 'COMPLETED' ? 'bot.update_cycle_completed' : 'bot.update_cycle_cancelled',
    entityType: 'UpdateCycle',
    entityId: String(cycle.refNumber),
    meta: {
      refNumber: cycle.refNumber,
      eligibleCount: cycle.eligibleCount,
      restartedCount: cycle.restartedCount,
    },
  });

  return cycle;
}

// --- Broadcast Management ---------------------------------------------------

export interface BroadcastCreateInput {
  format: 'HTML' | 'Markdown';
  message: string;
  mediaType?: 'NONE' | 'PHOTO';
  mediaUrl?: string;
  buttons?: Array<{ text: string; actionType: 'URL' | 'CALLBACK'; value: string }>;
  audience: BroadcastAudience;
}

async function resolveAudienceRecipientIds(audience: BroadcastAudience): Promise<string[]> {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const idSet = new Set<string>();

  if (audience === 'ALL_SUBSCRIBERS') {
    const subs = await BotSubscriber.find({ isBlockedByUser: { $ne: true } }, { tgUserId: 1 }).lean();
    for (const s of subs) idSet.add(s.tgUserId);
    const linked = await TelegramAccount.find({}, { tgUserId: 1 }).lean();
    for (const l of linked) idSet.add(l.tgUserId);
    // Exclude any explicitly blocked accounts
    const blocked = await BotSubscriber.find({ isBlockedByUser: true }, { tgUserId: 1 }).lean();
    for (const b of blocked) idSet.delete(b.tgUserId);
  } else if (audience === 'ACTIVE_30D') {
    const subs = await BotSubscriber.find(
      { isBlockedByUser: { $ne: true }, lastInteractionAt: { $gte: thirtyDaysAgo } },
      { tgUserId: 1 },
    ).lean();
    for (const s of subs) idSet.add(s.tgUserId);
  } else if (audience === 'LINKED_CUSTOMERS') {
    const linked = await TelegramAccount.find({}, { tgUserId: 1 }).lean();
    for (const l of linked) idSet.add(l.tgUserId);
    const blocked = await BotSubscriber.find({ isBlockedByUser: true }, { tgUserId: 1 }).lean();
    for (const b of blocked) idSet.delete(b.tgUserId);
  } else if (audience === 'UNLINKED_SUBSCRIBERS') {
    const linked = await TelegramAccount.find({}, { tgUserId: 1 }).lean();
    const linkedIds = linked.map((l) => l.tgUserId);
    const subs = await BotSubscriber.find(
      { isBlockedByUser: { $ne: true }, tgUserId: { $nin: linkedIds } },
      { tgUserId: 1 },
    ).lean();
    for (const s of subs) idSet.add(s.tgUserId);
  }

  return Array.from(idSet).filter((id) => /^\d+$/.test(id));
}

function sanitizeBroadcastButtons(buttons?: BroadcastCreateInput['buttons']) {
  if (!buttons) return [];
  return buttons.slice(0, 6).map((b) => ({
    text: b.text.trim().slice(0, 64),
    actionType: b.actionType,
    value:
      b.actionType === 'URL'
        ? validateSafeUrl(b.value)
        : b.value.trim().slice(0, 64),
  }));
}

export async function sendTestBroadcastMessage(
  actorClerkId: string,
  actorRole: string,
  input: Omit<BroadcastCreateInput, 'audience'> & { testTgUserId?: string },
) {
  if (!readiness.customerBotPush()) {
    throw AppError.serviceUnavailable(
      'CUSTOMER_BOT_TOKEN must be configured in backend/.env to send Telegram test broadcasts.',
      'CUSTOMER_BOT_UNCONFIGURED',
    );
  }

  const linkedAdmin = await TelegramAccount.findOne({ clerkUserId: actorClerkId }).lean();
  const targetTgUserId = input.testTgUserId?.trim() || linkedAdmin?.tgUserId;

  if (!targetTgUserId || !/^\d+$/.test(targetTgUserId)) {
    throw AppError.badRequest(
      'No verified Telegram ID found for your admin account. Link your Telegram account in Settings or provide a numeric test recipient ID.',
      'NO_TEST_RECIPIENT',
    );
  }

  const cleanButtons = sanitizeBroadcastButtons(input.buttons);
  const mediaUrl = input.mediaType === 'PHOTO' && input.mediaUrl ? validateSafeUrl(input.mediaUrl) : '';

  const sent = await sendTelegramStudioMessage(env.CUSTOMER_BOT_TOKEN, {
    chatId: targetTgUserId,
    text: input.message,
    parseMode: input.format,
    mediaType: input.mediaType ?? 'NONE',
    mediaUrl,
    buttons: cleanButtons,
  });

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    actorRole,
    action: 'bot.broadcast_test_sent',
    entityType: 'BroadcastJob',
    entityId: targetTgUserId,
    meta: { messageId: sent.messageId },
  });

  return {
    acceptedByTelegram: true,
    recipientTgUserId: targetTgUserId,
    messageId: sent.messageId,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const activeBroadcastRunners = new Set<string>();

export async function processBroadcastJob(jobId: string, throttleMs = 40): Promise<BroadcastJobDoc | null> {
  if (activeBroadcastRunners.has(jobId)) {
    return BroadcastJob.findById(jobId);
  }
  activeBroadcastRunners.add(jobId);

  try {
    const job = await BroadcastJob.findById(jobId);
    if (!job) return null;
    if (job.status === 'CANCELLED' || job.status === 'COMPLETED') return job;

    if (!readiness.customerBotPush()) {
      job.status = 'FAILED';
      job.completedAt = new Date();
      job.failures.push({
        tgUserId: 'SYSTEM',
        errorCode: 503,
        reason: 'CUSTOMER_BOT_TOKEN is not configured',
        at: new Date(),
      });
      await job.save();
      return job;
    }

    job.status = 'RUNNING';
    if (!job.startedAt) job.startedAt = new Date();
    await job.save();

    const dispatchedSet = new Set(job.dispatchedTgIds ?? []);

    for (const tgUserId of job.recipientTgIds) {
      // Check cancellation frequently before sending each recipient
      const freshState = await BroadcastJob.findById(job._id, { cancelRequested: 1 }).lean();
      if (freshState?.cancelRequested) {
        job.status = 'CANCELLED';
        job.completedAt = new Date();
        job.pendingCount = Math.max(
          0,
          job.totalRecipients - job.acceptedByTelegramCount - job.failedCount,
        );
        await job.save();
        return job;
      }

      if (dispatchedSet.has(tgUserId)) {
        continue;
      }

      let delivered = false;
      let lastError: TelegramApiError | null = null;

      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await sendTelegramStudioMessage(env.CUSTOMER_BOT_TOKEN, {
            chatId: tgUserId,
            text: job.message,
            parseMode: job.format as 'HTML' | 'Markdown',
            mediaType: (job.mediaType as 'NONE' | 'PHOTO') ?? 'NONE',
            mediaUrl: job.mediaUrl || undefined,
            buttons: job.buttons.map((b) => ({
              text: b.text,
              actionType: b.actionType as 'URL' | 'CALLBACK',
              value: b.value,
            })),
          });
          delivered = true;
          break;
        } catch (err) {
          if (err instanceof TelegramApiError) {
            lastError = err;
            if (err.errorCode === 429 && err.retryAfterSeconds) {
              const waitMs = Math.min(err.retryAfterSeconds * 1000, 30_000);
              await sleep(waitMs);
              continue;
            }
            if (err.errorCode === 403) {
              // Bot blocked by user or user deactivated — suppress future sends cleanly
              await BotSubscriber.updateOne(
                { tgUserId },
                { $set: { isBlockedByUser: true } },
              ).catch(() => undefined);
              break;
            }
            if (err.statusCode >= 500) {
              await sleep(300 * (attempt + 1));
              continue;
            }
            break;
          } else {
            lastError = new TelegramApiError(
              err instanceof Error ? err.message : 'Unknown error',
              { statusCode: 500 },
            );
            break;
          }
        }
      }

      dispatchedSet.add(tgUserId);
      job.dispatchedTgIds.push(tgUserId);

      if (delivered) {
        job.acceptedByTelegramCount += 1;
      } else {
        job.failedCount += 1;
        if (job.failures.length < 100) {
          job.failures.push({
            tgUserId,
            errorCode: lastError?.errorCode ?? 500,
            reason: (lastError?.message ?? 'Delivery rejected by Telegram').slice(0, 300),
            at: new Date(),
          });
        }
      }

      job.pendingCount = Math.max(
        0,
        job.totalRecipients - job.acceptedByTelegramCount - job.failedCount,
      );
      await job.save();

      if (throttleMs > 0) {
        await sleep(throttleMs);
      }
    }

    job.status = 'COMPLETED';
    job.completedAt = new Date();
    job.pendingCount = 0;
    await job.save();
    return job;
  } catch (err) {
    logger.error({ err, jobId }, 'Broadcast background runner failed');
    await BroadcastJob.updateOne(
      { _id: jobId },
      { $set: { status: 'FAILED', completedAt: new Date() } },
    ).catch(() => undefined);
    return null;
  } finally {
    activeBroadcastRunners.delete(jobId);
  }
}

export async function createBroadcastJob(
  actorClerkId: string,
  actorRole: string,
  input: BroadcastCreateInput & { runInline?: boolean },
): Promise<BroadcastJobDoc> {
  if (!readiness.customerBotPush()) {
    throw AppError.serviceUnavailable(
      'CUSTOMER_BOT_TOKEN must be configured in backend/.env before sending broadcasts.',
      'CUSTOMER_BOT_UNCONFIGURED',
    );
  }

  const recipientTgIds = await resolveAudienceRecipientIds(input.audience);
  if (recipientTgIds.length === 0) {
    throw AppError.badRequest(
      'There are 0 eligible recipients in the selected audience segment.',
      'EMPTY_BROADCAST_AUDIENCE',
    );
  }

  const cleanButtons = sanitizeBroadcastButtons(input.buttons);
  const mediaUrl = input.mediaType === 'PHOTO' && input.mediaUrl ? validateSafeUrl(input.mediaUrl) : '';
  const jobCode = `BC-${Date.now().toString(36).toUpperCase()}-${randomToken(3).toUpperCase()}`;

  const job = await BroadcastJob.create({
    jobCode,
    createdByClerkId: actorClerkId,
    format: input.format,
    message: input.message,
    mediaType: input.mediaType ?? 'NONE',
    mediaUrl,
    buttons: cleanButtons,
    audience: input.audience,
    status: 'PENDING',
    totalRecipients: recipientTgIds.length,
    acceptedByTelegramCount: 0,
    failedCount: 0,
    pendingCount: recipientTgIds.length,
    recipientTgIds,
    dispatchedTgIds: [],
  });

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    actorRole,
    action: 'bot.broadcast_started',
    entityType: 'BroadcastJob',
    entityId: jobCode,
    meta: { audience: input.audience, totalRecipients: recipientTgIds.length },
  });

  if (input.runInline) {
    await processBroadcastJob(job._id.toString(), 0);
    const updated = await BroadcastJob.findById(job._id);
    if (updated) return updated;
  } else {
    setImmediate(() => {
      processBroadcastJob(job._id.toString()).catch((err) => {
        logger.error({ err, jobCode }, 'Async broadcast job crashed');
      });
    });
  }

  return job;
}

export async function listBroadcastJobs(page = 1, limit = 15) {
  const safePage = Math.max(1, page);
  const safeLimit = Math.min(50, Math.max(1, limit));
  const skip = (safePage - 1) * safeLimit;

  const [items, total] = await Promise.all([
    BroadcastJob.find({}, { recipientTgIds: 0, dispatchedTgIds: 0 })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(safeLimit)
      .lean(),
    BroadcastJob.countDocuments(),
  ]);

  return {
    items,
    total,
    page: safePage,
    limit: safeLimit,
    hasMore: skip + items.length < total,
  };
}

export async function cancelBroadcastJob(
  actorClerkId: string,
  actorRole: string,
  jobCode: string,
) {
  const job = await BroadcastJob.findOne({ jobCode });
  if (!job) throw AppError.notFound('Broadcast job not found');
  if (job.status === 'COMPLETED' || job.status === 'CANCELLED') {
    return job;
  }

  job.cancelRequested = true;
  if (job.status === 'PENDING') {
    job.status = 'CANCELLED';
    job.completedAt = new Date();
  }
  await job.save();

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    actorRole,
    action: 'bot.broadcast_cancelled',
    entityType: 'BroadcastJob',
    entityId: job.jobCode,
  });

  return job;
}

// --- Bot Runtime Studio Sync & Customer Gatekeeper ---------------------------

export async function getRuntimeBotConfigSnapshot() {
  const config = await getBotConfig();
  const ucUsernameClean = (config.updatesChannel?.username || '').trim().replace(/^@+/, '');
  const ucJoinUrl =
    config.updatesChannel?.inviteLink?.trim() ||
    (ucUsernameClean ? `https://t.me/${encodeURIComponent(ucUsernameClean)}` : null);
  return {
    configVersion: config.configVersion,
    identity: {
      botFirstName: config.identity?.botFirstName || 'SSoma Store Bot',
      botUsername: config.identity?.botUsername || '',
    },
    menuLayout: {
      keyboardType: config.menuLayout?.keyboardType || 'INLINE',
      buttons: config.menuLayout?.buttons || [],
    },
    productBrowsing: config.productBrowsing,
    welcomeMessage: config.welcomeMessage,
    botCommands: config.botCommands || [],
    helpAndPolicy: config.helpAndPolicy,
    groupsAndChannels: config.groupsAndChannels,
    updatesChannel: {
      enabled: Boolean(config.updatesChannel?.enabled),
      title: config.updatesChannel?.title || config.updatesChannel?.username || 'SSoma Updates Channel',
      username: config.updatesChannel?.username || '',
      joinUrl: ucJoinUrl,
    },
    customerAccess: {
      requireMandatoryJoin: Boolean(config.customerAccess?.requireMandatoryJoin),
      requirePublicGroup: Boolean(config.customerAccess?.requirePublicGroup),
      requirePublicChannel: Boolean(config.customerAccess?.requirePublicChannel),
    },
  };
}

export async function recordSubscriberInteraction(params: {
  tgUserId: string;
  chatId?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  command?: string;
  language?: BotLocale;
  isStart?: boolean;
}) {
  const activeCycle = await UpdateCycle.findOne({ status: 'ACTIVE' }).sort({ refNumber: -1 }).lean();

  const existing = await BotSubscriber.findOne({ tgUserId: params.tgUserId });
  const now = new Date();

  let subscriberDoc;
  if (!existing) {
    subscriberDoc = await BotSubscriber.create({
      tgUserId: params.tgUserId,
      chatId: params.chatId || params.tgUserId,
      username: params.username?.trim() || '',
      firstName: params.firstName?.trim() || '',
      lastName: params.lastName?.trim() || '',
      language: params.language ?? 'en',
      startedAt: now,
      lastInteractionAt: now,
      lastCommand: params.command || '',
      isBlockedByUser: false,
      // New users joining mid-cycle are created onboarded to current version
      completedCycleRef: params.isStart && activeCycle ? activeCycle.refNumber : 0,
    });
  } else {
    const updateOps: Record<string, unknown> = {
      chatId: params.chatId || params.tgUserId,
      lastInteractionAt: now,
      isBlockedByUser: false,
    };
    if (params.username !== undefined) updateOps.username = params.username.trim();
    if (params.firstName !== undefined) updateOps.firstName = params.firstName.trim();
    if (params.lastName !== undefined) updateOps.lastName = params.lastName.trim();
    if (params.command) updateOps.lastCommand = params.command;
    if (params.language) updateOps.language = params.language;

    if (params.isStart && activeCycle && existing.completedCycleRef < activeCycle.refNumber) {
      // Atomically mark cycle restarted once per eligible subscriber
      const flipped = await BotSubscriber.findOneAndUpdate(
        { tgUserId: params.tgUserId, completedCycleRef: { $lt: activeCycle.refNumber } },
        { $set: { ...updateOps, completedCycleRef: activeCycle.refNumber } },
        { returnDocument: 'after' },
      );
      if (flipped && existing.startedAt <= activeCycle.startedAt) {
        const incCycle = await UpdateCycle.findOneAndUpdate(
          { refNumber: activeCycle.refNumber, status: 'ACTIVE' },
          { $inc: { restartedCount: 1 } },
          { returnDocument: 'after' },
        );
        if (incCycle && incCycle.eligibleCount > 0 && incCycle.restartedCount >= incCycle.eligibleCount) {
          incCycle.status = 'COMPLETED';
          incCycle.completedAt = new Date();
          await incCycle.save();
        }
      }
      subscriberDoc = flipped ?? existing;
    } else {
      subscriberDoc = await BotSubscriber.findOneAndUpdate(
        { tgUserId: params.tgUserId },
        { $set: updateOps },
        { returnDocument: 'after' },
      );
    }
  }

  // Automatically create or synchronize the SSoma customer profile using Telegram user ID
  // so customers can browse, order, pay, and receive deliveries without ever visiting the website.
  await ensureTelegramCustomer({
    tgUserId: params.tgUserId,
    chatId: params.chatId || params.tgUserId,
    username: params.username,
    firstName: params.firstName,
    lastName: params.lastName,
  }).catch((err: unknown) => {
    logger.warn(
      {
        tgUserId: params.tgUserId,
        err: err instanceof Error ? err.message : String(err),
      },
      'Skipped Telegram customer profile sync during interaction',
    );
  });

  // Safely increment BotConfig telemetry counters
  const incTelemetry: Record<string, number> = { 'telemetry.totalInteractions': 1 };
  if (params.command) {
    const cleanCmd = params.command.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 32);
    if (cleanCmd) {
      incTelemetry[`telemetry.commandCounts.${cleanCmd}`] = 1;
    }
  }
  await BotConfig.updateOne(
    { _id: '_ssoma_bot' },
    {
      $set: { 'telemetry.lastInteractionAt': now },
      $inc: incTelemetry,
    },
  ).catch(() => undefined);

  return subscriberDoc;
}

export async function evaluateCustomerBotAccess(params: {
  tgUserId: string;
  chatId?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  command?: string;
  isStart?: boolean;
}) {
  const subscriber = await recordSubscriberInteraction(params);
  const config = await getBotConfig();

  // 1. Check Mandatory Group & Channel Membership enforcement
  const requireGroup = Boolean(config.customerAccess?.requirePublicGroup);
  const requireChannel = Boolean(config.customerAccess?.requirePublicChannel);
  const mandatoryEnabled =
    Boolean(config.customerAccess?.requireMandatoryJoin) && (requireGroup || requireChannel);

  type RequirementCheck = {
    kind: 'group' | 'channel';
    title: string;
    joinUrl: string | null;
    joined: boolean;
    status: string;
    error?: string;
  };

  if (mandatoryEnabled && !readiness.customerBotPush()) {
    // Fail closed — never bypass mandatory join if bot token is unconfigured
    const unavailReqs: RequirementCheck[] = [];
    if (requireGroup) {
      unavailReqs.push({
        kind: 'group',
        title: config.groupsAndChannels?.publicGroup?.title || 'SSOMA Community Group',
        joinUrl: config.groupsAndChannels?.publicGroup?.inviteLink || null,
        joined: false,
        status: 'bot_token_missing',
        error: 'Bot verification service is temporarily unavailable.',
      });
    }
    if (requireChannel) {
      const chDest = resolveMandatoryChannelDestination(config);
      unavailReqs.push({
        kind: 'channel',
        title: chDest.title || 'SSOMA Updates Channel',
        joinUrl: chDest.inviteLink || null,
        joined: false,
        status: 'bot_token_missing',
        error: 'Bot verification service is temporarily unavailable.',
      });
    }

    return {
      allowed: false,
      reason: 'MANDATORY_JOIN_UNVERIFIABLE' as const,
      language: (subscriber?.language ?? config.welcomeMessage?.defaultLanguage ?? 'en') as BotLocale,
      mandatoryJoin: {
        required: true,
        requireGroup,
        requireChannel,
        allVerified: false,
        requirements: unavailReqs,
        missing: unavailReqs.map(({ joined: _j, ...rest }) => rest),
      },
      updateCycle: { active: false, refNumber: 0, needsRestart: false, promptMessage: '' },
    };
  }

  const requirements: RequirementCheck[] = [];

  if (mandatoryEnabled) {
    const channelDest = resolveMandatoryChannelDestination(config);
    const checks: Array<Promise<RequirementCheck>> = [];

    if (requireGroup) {
      checks.push(
        checkSubscriberDestinationMembership(
          env.CUSTOMER_BOT_TOKEN,
          config.groupsAndChannels?.publicGroup,
          params.tgUserId,
          'group',
        ).then((check) => ({
          kind: 'group' as const,
          title: check.chatTitle,
          joinUrl: check.joinUrl,
          joined: check.isMember,
          status: check.status,
          ...(check.error ? { error: check.error } : {}),
        })),
      );
    }

    if (requireChannel) {
      checks.push(
        checkSubscriberDestinationMembership(
          env.CUSTOMER_BOT_TOKEN,
          channelDest,
          params.tgUserId,
          'channel',
        ).then((check) => ({
          kind: 'channel' as const,
          title: check.chatTitle,
          joinUrl: check.joinUrl,
          joined: check.isMember,
          status: check.status,
          ...(check.error ? { error: check.error } : {}),
        })),
      );
    }

    // Verify Group and Channel memberships independently via Telegram getChatMember
    const results = await Promise.all(checks);
    requirements.push(...results);
  }

  const missingRequirements = requirements
    .filter((r) => !r.joined)
    .map(({ joined: _j, ...rest }) => rest);

  if (missingRequirements.length > 0) {
    return {
      allowed: false,
      reason: 'MANDATORY_JOIN_REQUIRED' as const,
      language: (subscriber?.language ?? config.welcomeMessage?.defaultLanguage ?? 'en') as BotLocale,
      mandatoryJoin: {
        required: true,
        requireGroup,
        requireChannel,
        allVerified: false,
        requirements,
        missing: missingRequirements,
      },
      updateCycle: { active: false, refNumber: 0, needsRestart: false, promptMessage: '' },
    };
  }

  // 2. Check active Update Cycle requirement (asks existing user to run /start before continuing)
  const activeCycle = await UpdateCycle.findOne({ status: 'ACTIVE' }).sort({ refNumber: -1 }).lean();
  const completedRef = subscriber?.completedCycleRef ?? 0;

  if (activeCycle && !params.isStart && completedRef < activeCycle.refNumber) {
    return {
      allowed: false,
      reason: 'UPDATE_CYCLE_RESTART_REQUIRED' as const,
      language: (subscriber?.language ?? config.welcomeMessage?.defaultLanguage ?? 'en') as BotLocale,
      mandatoryJoin: {
        required: mandatoryEnabled,
        requireGroup,
        requireChannel,
        allVerified: true,
        requirements,
        missing: [],
      },
      updateCycle: {
        active: true,
        refNumber: activeCycle.refNumber,
        needsRestart: true,
        promptMessage: activeCycle.promptMessage,
      },
    };
  }

  return {
    allowed: true,
    reason: null,
    language: (subscriber?.language ?? config.welcomeMessage?.defaultLanguage ?? 'en') as BotLocale,
    mandatoryJoin: {
      required: mandatoryEnabled,
      requireGroup,
      requireChannel,
      allVerified: true,
      requirements,
      missing: [],
    },
    updateCycle: {
      active: Boolean(activeCycle),
      refNumber: activeCycle?.refNumber ?? 0,
      needsRestart: false,
      promptMessage: '',
    },
  };
}
