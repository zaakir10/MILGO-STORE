import { env, readiness } from '../config/env.js';
import { isDbConnected } from '../config/db.js';
import {
  BotConfig,
  Category,
  DEFAULT_PURCHASE_NOTIFICATION_TEMPLATE,
  getBotConfig,
  Order,
  Product,
  TelegramAccount,
  TelegramAnnouncementLog,
  User,
  type BotConfigDoc,
  type ProductDoc,
} from '../models/index.js';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { fromMinor } from '../utils/money.js';
import { recordAudit } from './auditService.js';
import { readUploadedProductImage } from './uploadService.js';
import {
  fetchTelegramBotIdentity,
  resolveChatTargetIdentifier,
  sendTelegramStudioMessage,
  TelegramApiError,
  verifyDestinationBotAdmin,
  type TelegramSendOptions,
} from './telegramApiService.js';

function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripHtmlBasic(input: string): string {
  return input
    .replace(/<tg-emoji\b[^>]*>([\s\S]*?)<\/tg-emoji>/gi, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function formatTelegramCurrency(amountMinor: number, currency = 'USD'): string {
  const cur = (currency || 'USD').toUpperCase();
  const major = fromMinor(Math.max(0, Math.round(amountMinor)), 2);
  if (cur === 'USD') return `$${major}`;
  if (cur === 'USDT') return `${major} USDT`;
  return `${cur} ${major}`;
}

function formatDeliveryTypeLabel(deliveryType?: string | null): string {
  switch (deliveryType) {
    case 'READY_ACCOUNT':
      return 'Ready Account';
    case 'COUPON':
      return 'Redeem Code / Voucher';
    case 'LINK':
      return 'Direct Activation Link';
    default:
      return 'Instant Digital';
  }
}

function isPublicHttpsUrl(raw?: string | null): boolean {
  const clean = String(raw ?? '').trim();
  if (!clean) return false;
  try {
    const u = new URL(clean);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (!host.includes('.') || host === 'localhost' || host.endsWith('.local')) return false;
    return true;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendTelegramRateLimited(
  botToken: string,
  opts: TelegramSendOptions,
): Promise<{ messageId: number }> {
  const maxRetries = 2;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await sendTelegramStudioMessage(botToken, opts);
    } catch (err) {
      if (err instanceof TelegramApiError && err.errorCode === 429 && attempt < maxRetries) {
        const waitSec = Math.max(1, Math.min(30, err.retryAfterSeconds ?? 2));
        const waitMs = env.NODE_ENV === 'test' ? 10 : waitSec * 1000;
        await sleep(waitMs);
        continue;
      }
      throw err;
    }
  }
  throw new TelegramApiError('Failed sending Telegram message after rate-limit retries', {
    statusCode: 429,
    errorCode: 429,
  });
}

function resolveUpdatesChannelTarget(config: BotConfigDoc): string | null {
  return resolveChatTargetIdentifier({
    chatId: config.updatesChannel?.chatId || '',
    username: config.updatesChannel?.username || '',
    title: config.updatesChannel?.title || '',
    inviteLink: config.updatesChannel?.inviteLink || '',
  });
}

function resolvePurchaseGroupTarget(config: BotConfigDoc): string | null {
  if (config.purchaseNotifications?.usePublicGroup === false) {
    const custom = config.purchaseNotifications?.targetChatId?.trim();
    return custom || null;
  }
  const explicit = config.purchaseNotifications?.targetChatId?.trim();
  if (explicit && !config.purchaseNotifications?.usePublicGroup) {
    return explicit;
  }
  return resolveChatTargetIdentifier(config.groupsAndChannels?.publicGroup) || explicit || null;
}

export function buildBotProductDeepLink(config: BotConfigDoc, product: Pick<ProductDoc, '_id' | 'slug'>): string | null {
  const botHandle = (config.identity?.botUsername ?? '').trim().replace(/^@+/, '');
  if (botHandle) {
    return `https://t.me/${encodeURIComponent(botHandle)}?start=prd_${String(product._id)}`;
  }
  const frontendBase = env.FRONTEND_URL.replace(/\/+$/, '');
  const webUrl = `${frontendBase}/products/${encodeURIComponent(product.slug)}`;
  return isPublicHttpsUrl(webUrl) ? webUrl : null;
}

export function buildBotStoreUrl(config: BotConfigDoc): string | null {
  const botHandle = (config.identity?.botUsername ?? '').trim().replace(/^@+/, '');
  if (botHandle) {
    return `https://t.me/${encodeURIComponent(botHandle)}`;
  }
  const frontendBase = env.FRONTEND_URL.replace(/\/+$/, '');
  return isPublicHttpsUrl(frontendBase) ? frontendBase : null;
}

/**
 * Masks customer identifiers so group purchase alerts NEVER leak personal emails,
 * full Telegram IDs, phone numbers, or private account details.
 */
export function maskCustomerIdentifier(params: {
  telegramUsername?: string | null;
  fullName?: string | null;
  email?: string | null;
  telegramUserId?: string | null;
  clerkUserId?: string | null;
}): string {
  const maskToken = (raw: string): string => {
    const clean = raw.trim();
    if (clean.length <= 2) return `${clean[0] ?? '*'}***`;
    if (clean.length <= 4) return `${clean.slice(0, 1)}***${clean.slice(-1)}`;
    return `${clean.slice(0, 2)}***${clean.slice(-2)}`;
  };

  if (params.telegramUsername?.trim()) {
    const handle = params.telegramUsername.trim().replace(/^@+/, '');
    return `@${maskToken(handle)}`;
  }
  if (params.fullName?.trim() && !params.fullName.trim().startsWith('Telegram User ')) {
    const firstWord = params.fullName.trim().split(/\s+/)[0] || '';
    if (firstWord.length >= 2) {
      return `${firstWord.slice(0, 2)}***`;
    }
  }
  if (params.telegramUserId?.trim()) {
    return `TG ${maskToken(params.telegramUserId.trim())}`;
  }
  if (params.email?.trim()) {
    const [local, domain] = params.email.trim().split('@');
    if (local && domain) {
      return `${maskToken(local)}@${domain.slice(0, 2)}***`;
    }
  }
  if (params.clerkUserId?.trim()) {
    const raw = params.clerkUserId.trim().replace(/^tg:/, '');
    return `ID ${maskToken(raw)}`;
  }
  return 'SSoma Customer';
}

function resolveProductMediaForTelegram(
  product: Pick<ProductDoc, 'image' | 'imageUrl' | 'localImage'>,
): { mediaType: 'NONE' | 'PHOTO'; mediaUrl?: string; mediaBuffer?: { buffer: Buffer; filename: string; mimeType: string } } {
  const localPath = (product.localImage || product.image || '').trim();
  if (localPath.startsWith('/uploads/products/')) {
    const filename = localPath.split('/').pop()?.split('?')[0];
    if (filename) {
      try {
        const media = readUploadedProductImage(filename);
        return {
          mediaType: 'PHOTO',
          mediaBuffer: { buffer: media.buffer, filename, mimeType: media.mimeType },
        };
      } catch {
        // Fall through cleanly if local file unavailable
      }
    }
  }

  const remoteCandidate = (product.imageUrl || product.image || '').trim();
  if (isPublicHttpsUrl(remoteCandidate)) {
    return { mediaType: 'PHOTO', mediaUrl: remoteCandidate };
  }

  return { mediaType: 'NONE' };
}

// --- 1. Dedicated Group & Updates Channel Connection Tests ------------------

export async function testMandatoryGroupConnection(actorClerkId: string, actorRole: string) {
  const config = await getBotConfig();
  if (!readiness.customerBotPush()) {
    throw AppError.serviceUnavailable(
      'CUSTOMER_BOT_TOKEN must be configured in backend/.env before testing group connection.',
      'CUSTOMER_BOT_UNCONFIGURED',
    );
  }

  const me = await fetchTelegramBotIdentity(env.CUSTOMER_BOT_TOKEN);
  const result = await verifyDestinationBotAdmin(
    env.CUSTOMER_BOT_TOKEN,
    me.id,
    config.groupsAndChannels?.publicGroup,
    'group',
    me.username,
  );

  const now = new Date();
  await BotConfig.updateOne(
    { _id: '_ssoma_bot' },
    {
      $set: {
        'identity.botId': String(me.id),
        'identity.botUsername': me.username ? `@${me.username}` : config.identity?.botUsername || '',
        'identity.botFirstName': me.first_name || 'SSoma Store Bot',
        'identity.connectionStatus': 'CONNECTED',
        'identity.lastHealthCheckAt': now,
        'customerAccess.verification.group': result,
        'customerAccess.verification.checkedAt': now,
        'customerAccess.verification.status': result.botIsAdmin ? 'VERIFIED' : 'FAILED',
        'customerAccess.verification.summaryError': result.error ?? null,
        ...(result.botIsAdmin && result.chatId
          ? { 'groupsAndChannels.publicGroup.chatId': result.chatId }
          : {}),
        ...(result.title && !config.groupsAndChannels?.publicGroup?.title
          ? { 'groupsAndChannels.publicGroup.title': result.title }
          : {}),
      },
    },
  );

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    actorRole,
    action: 'bot.group_connection_tested',
    entityType: 'BotConfig',
    entityId: '_ssoma_bot',
    meta: { botIsAdmin: result.botIsAdmin, chatId: result.chatId, error: result.error },
  });

  return {
    ok: result.botIsAdmin,
    detail: result,
  };
}

export async function testUpdatesChannelConnection(actorClerkId: string, actorRole: string) {
  const config = await getBotConfig();
  if (!readiness.customerBotPush()) {
    throw AppError.serviceUnavailable(
      'CUSTOMER_BOT_TOKEN must be configured in backend/.env before testing channel connection.',
      'CUSTOMER_BOT_UNCONFIGURED',
    );
  }

  const me = await fetchTelegramBotIdentity(env.CUSTOMER_BOT_TOKEN);
  const result = await verifyDestinationBotAdmin(
    env.CUSTOMER_BOT_TOKEN,
    me.id,
    {
      chatId: config.updatesChannel?.chatId || '',
      username: config.updatesChannel?.username || '',
      title: config.updatesChannel?.title || '',
      inviteLink: config.updatesChannel?.inviteLink || '',
    },
    'channel',
    me.username,
  );

  const now = new Date();
  await BotConfig.updateOne(
    { _id: '_ssoma_bot' },
    {
      $set: {
        'identity.botId': String(me.id),
        'identity.botUsername': me.username ? `@${me.username}` : config.identity?.botUsername || '',
        'identity.botFirstName': me.first_name || 'SSoma Store Bot',
        'identity.connectionStatus': 'CONNECTED',
        'identity.lastHealthCheckAt': now,
        'updatesChannel.verification': result,
        'updatesChannel.verificationCheckedAt': now,
        ...(result.botIsAdmin && result.chatId ? { 'updatesChannel.chatId': result.chatId } : {}),
        ...(result.title && !config.updatesChannel?.title
          ? { 'updatesChannel.title': result.title }
          : {}),
      },
    },
  );

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    actorRole,
    action: 'bot.updates_channel_tested',
    entityType: 'BotConfig',
    entityId: '_ssoma_bot',
    meta: { botIsAdmin: result.botIsAdmin, chatId: result.chatId, error: result.error },
  });

  return {
    ok: result.botIsAdmin,
    detail: result,
  };
}

// --- 2. Automatic Purchase Notifications (Group) ----------------------------

export function renderPurchaseNotificationTemplate(
  template: string,
  vars: {
    providerName: string;
    maskedCustomerIdentifier: string;
    productName: string;
    orderNumber: string;
    quantity: number;
    formattedTotal: string;
  },
): string {
  const base = (template || DEFAULT_PURCHASE_NOTIFICATION_TEMPLATE).trim();
  return base
    .replace(/\{providerName\}/g, escapeHtml(vars.providerName))
    .replace(/\{maskedCustomerIdentifier\}/g, escapeHtml(vars.maskedCustomerIdentifier))
    .replace(/\{productName\}/g, escapeHtml(vars.productName))
    .replace(/\{orderNumber\}/g, escapeHtml(vars.orderNumber))
    .replace(/\{quantity\}/g, escapeHtml(String(vars.quantity)))
    .replace(/\{formattedTotal\}/g, escapeHtml(vars.formattedTotal));
}

/**
 * Publishes an idempotent purchase confirmation alert to the configured Telegram group.
 * SECURITY & RELIABILITY INVARIANTS:
 * - Only runs when Order is confirmed PAID / PROCESSING / DELIVERED.
 * - Atomically reserves `dedupeKey: purchase_notify:<orderCode>` so duplicates are impossible.
 * - Strictly masks customer identity and NEVER accesses or embeds delivery payloads/secrets.
 */
export async function publishPurchaseNotificationForOrder(orderCode: string): Promise<{
  sent: boolean;
  reason?: string;
  messageId?: number;
}> {
  if (!isDbConnected() || !readiness.customerBotPush()) {
    return { sent: false, reason: 'bot_or_db_unconfigured' };
  }

  const config = await getBotConfig();
  if (!config.purchaseNotifications?.enabled) {
    return { sent: false, reason: 'disabled' };
  }

  const targetChatId = resolvePurchaseGroupTarget(config);
  if (!targetChatId) {
    return { sent: false, reason: 'group_target_unconfigured' };
  }

  const order = await Order.findOne({ orderCode: orderCode.trim() });
  if (!order) {
    return { sent: false, reason: 'order_not_found' };
  }

  // Strictly refuse to notify on pending, review, failed, cancelled, or refunded orders
  if (!['PAID', 'PROCESSING', 'DELIVERED', 'COMPLETED'].includes(order.status)) {
    return { sent: false, reason: `order_not_confirmed:${order.status}` };
  }

  const dedupeKey = `purchase_notify:${order.orderCode}`;
  let logDoc;
  try {
    logDoc = await TelegramAnnouncementLog.create({
      type: 'PURCHASE_NOTIFICATION',
      dedupeKey,
      orderCode: order.orderCode,
      productId: order.product,
      targetChatId,
      status: 'RUNNING',
      createdByClerkId: 'system:payment_verified',
    });
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
      return { sent: false, reason: 'already_notified' };
    }
    throw err;
  }

  try {
    const [product, user, tgAcc] = await Promise.all([
      Product.findById(order.product).select('providerName categorySlug').lean().catch(() => null),
      User.findOne({ clerkUserId: order.userClerkId })
        .select('fullName email telegramUserId telegramUsername')
        .lean(),
      TelegramAccount.findOne({ clerkUserId: order.userClerkId })
        .select('tgUserId tgUsername')
        .lean(),
    ]);

    let providerName = product?.providerName?.trim() || '';
    if (!providerName && product?.categorySlug) {
      const cat = await Category.findOne({ slug: product.categorySlug }).select('name').lean();
      providerName = cat?.name || '';
    }
    if (!providerName) {
      providerName = 'SSoma Digital';
    }

    const maskedCustomerIdentifier = maskCustomerIdentifier({
      telegramUsername: order.telegramUsername || tgAcc?.tgUsername || user?.telegramUsername,
      fullName: user?.fullName,
      email: order.customerEmail || user?.email,
      telegramUserId: order.telegramUserId || tgAcc?.tgUserId || user?.telegramUserId,
      clerkUserId: order.userClerkId,
    });

    const formattedTotal = formatTelegramCurrency(order.amount, order.currency || 'USD');
    const text = renderPurchaseNotificationTemplate(
      config.purchaseNotifications?.template || DEFAULT_PURCHASE_NOTIFICATION_TEMPLATE,
      {
        providerName,
        maskedCustomerIdentifier,
        productName: order.productName,
        orderNumber: order.orderCode,
        quantity: order.quantity,
        formattedTotal,
      },
    );

    const storeUrl = buildBotStoreUrl(config);
    const res = await sendTelegramRateLimited(env.CUSTOMER_BOT_TOKEN, {
      chatId: targetChatId,
      text,
      parseMode: 'HTML',
      disableWebPagePreview: true,
      ...(storeUrl
        ? {
            buttons: [{ text: '🛍 Open SSoma Store', actionType: 'URL', value: storeUrl }],
          }
        : {}),
    });

    const now = new Date();
    logDoc.status = 'COMPLETED';
    logDoc.messageIds = [res.messageId];
    logDoc.messageCount = 1;
    logDoc.summary = `${order.orderCode} (${order.productName}) -> ${targetChatId}`;
    logDoc.completedAt = now;
    await logDoc.save();

    await BotConfig.updateOne(
      { _id: '_ssoma_bot' },
      {
        $set: { 'purchaseNotifications.lastSentAt': now },
        $inc: { 'purchaseNotifications.totalSentCount': 1 },
      },
    );

    return { sent: true, messageId: res.messageId };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Failed to send group purchase notification';
    logDoc.status = 'FAILED';
    logDoc.errorMessage = errMsg.slice(0, 480);
    await logDoc.save().catch(() => undefined);
    logger.warn({ orderCode: order.orderCode, targetChatId, err: errMsg }, 'Group purchase notification failed');
    return { sent: false, reason: errMsg };
  }
}

export async function sendTestPurchaseNotification(
  actorClerkId: string,
  actorRole: string,
  customTemplate?: string,
) {
  const config = await getBotConfig();
  if (!readiness.customerBotPush()) {
    throw AppError.serviceUnavailable(
      'CUSTOMER_BOT_TOKEN is not configured in backend/.env',
      'CUSTOMER_BOT_UNCONFIGURED',
    );
  }
  const targetChatId = resolvePurchaseGroupTarget(config);
  if (!targetChatId) {
    throw AppError.badRequest(
      'Configure a Mandatory Group or Purchase Notification Group Chat ID first.',
      'GROUP_DESTINATION_INCOMPLETE',
    );
  }

  const sampleText = renderPurchaseNotificationTemplate(
    customTemplate?.trim() ||
      config.purchaseNotifications?.template ||
      DEFAULT_PURCHASE_NOTIFICATION_TEMPLATE,
    {
      providerName: 'SSoma Verified',
      maskedCustomerIdentifier: '@ah***06',
      productName: 'Sample Digital Plan (Test)',
      orderNumber: 'SSM-TEST-0001',
      quantity: 1,
      formattedTotal: '$5.00',
    },
  );

  const res = await sendTelegramRateLimited(env.CUSTOMER_BOT_TOKEN, {
    chatId: targetChatId,
    text: `${sampleText}\n\n<i>[Admin Test Notification]</i>`,
    parseMode: 'HTML',
    disableWebPagePreview: true,
  });

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    actorRole,
    action: 'bot.purchase_notification_test_sent',
    entityType: 'BotConfig',
    entityId: '_ssoma_bot',
    meta: { targetChatId, messageId: res.messageId },
  });

  return {
    sent: true,
    targetChatId,
    messageId: res.messageId,
  };
}

// --- 3. Updates Channel: New Product & Stock Announcements ------------------

export async function announceNewProductToChannel(productId: string): Promise<{
  sent: boolean;
  reason?: string;
  messageId?: number;
}> {
  if (!isDbConnected() || !readiness.customerBotPush()) {
    return { sent: false, reason: 'bot_or_db_unconfigured' };
  }

  const config = await getBotConfig();
  if (!config.updatesChannel?.enabled || !config.updatesChannel?.autoAnnounceNewProducts) {
    return { sent: false, reason: 'disabled' };
  }

  const targetChatId = resolveUpdatesChannelTarget(config);
  if (!targetChatId) {
    return { sent: false, reason: 'channel_unconfigured' };
  }

  const product = await Product.findById(productId);
  if (
    !product ||
    !product.isPublished ||
    product.isActive === false ||
    product.telegramVisible === false ||
    product.isAvailable === false ||
    product.availability === 'OUT_OF_STOCK'
  ) {
    return { sent: false, reason: 'product_not_eligible' };
  }

  const dedupeKey = `channel_new_product:${String(product._id)}`;
  let logDoc;
  try {
    logDoc = await TelegramAnnouncementLog.create({
      type: 'NEW_PRODUCT',
      dedupeKey,
      productId: String(product._id),
      targetChatId,
      status: 'RUNNING',
      createdByClerkId: 'system:catalog_sync',
    });
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
      return { sent: false, reason: 'already_announced' };
    }
    throw err;
  }

  try {
    const cleanDesc = stripHtmlBasic(product.shortDescription || product.description || '').slice(0, 320);
    const stockStr =
      typeof product.stockCount === 'number' && product.stockCount > 0
        ? `In Stock (${product.stockCount} available)`
        : 'In Stock';
    const priceStr = formatTelegramCurrency(product.price, product.currency || 'USD');

    const lines = [
      `🆕 <b>New Product Available!</b>`,
      '',
      `🛍 <b>${escapeHtml(product.name)}</b>`,
      ...(product.providerName ? [`▪️ Provider: <b>${escapeHtml(product.providerName)}</b>`] : []),
      `💰 Price: <b>${escapeHtml(priceStr)}</b>`,
      `📦 Delivery: <b>${escapeHtml(formatDeliveryTypeLabel(product.deliveryType))}</b>`,
      `✅ Availability: <b>${escapeHtml(stockStr)}</b>`,
      ...(cleanDesc ? ['', escapeHtml(cleanDesc)] : []),
    ];

    const productLink = buildBotProductDeepLink(config, product);
    const buttons = productLink
      ? [{ text: '🛒 View Product / Buy Now', actionType: 'URL' as const, value: productLink }]
      : undefined;

    const media = resolveProductMediaForTelegram(product);
    let res: { messageId: number };
    try {
      res = await sendTelegramRateLimited(env.CUSTOMER_BOT_TOKEN, {
        chatId: targetChatId,
        text: lines.join('\n'),
        parseMode: 'HTML',
        mediaType: media.mediaType,
        mediaUrl: media.mediaUrl,
        mediaBuffer: media.mediaBuffer,
        buttons,
        disableWebPagePreview: true,
      });
    } catch (photoErr) {
      // Fall back gracefully to text announcement if Telegram rejects an external image URL
      if (media.mediaType === 'PHOTO') {
        res = await sendTelegramRateLimited(env.CUSTOMER_BOT_TOKEN, {
          chatId: targetChatId,
          text: lines.join('\n'),
          parseMode: 'HTML',
          buttons,
          disableWebPagePreview: true,
        });
      } else {
        throw photoErr;
      }
    }

    logDoc.status = 'COMPLETED';
    logDoc.messageIds = [res.messageId];
    logDoc.messageCount = 1;
    logDoc.productCount = 1;
    logDoc.summary = `Announced new product: ${product.name}`;
    logDoc.completedAt = new Date();
    await logDoc.save();

    return { sent: true, messageId: res.messageId };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Failed to announce new product';
    logDoc.status = 'FAILED';
    logDoc.errorMessage = errMsg.slice(0, 480);
    await logDoc.save().catch(() => undefined);
    logger.warn({ productId, targetChatId, err: errMsg }, 'New product channel announcement failed');
    return { sent: false, reason: errMsg };
  }
}

export async function announceStockChangeToChannel(
  productId: string,
  kind: 'RESTOCK' | 'SOLD_OUT',
): Promise<{ sent: boolean; reason?: string; messageId?: number }> {
  if (!isDbConnected() || !readiness.customerBotPush()) {
    return { sent: false, reason: 'bot_or_db_unconfigured' };
  }

  const config = await getBotConfig();
  if (!config.updatesChannel?.enabled) {
    return { sent: false, reason: 'channel_disabled' };
  }
  if (kind === 'RESTOCK' && !config.updatesChannel?.autoAnnounceRestock) {
    return { sent: false, reason: 'restock_disabled' };
  }
  if (kind === 'SOLD_OUT' && !config.updatesChannel?.autoAnnounceSoldOut) {
    return { sent: false, reason: 'sold_out_disabled' };
  }

  const targetChatId = resolveUpdatesChannelTarget(config);
  if (!targetChatId) {
    return { sent: false, reason: 'channel_unconfigured' };
  }

  const product = await Product.findById(productId);
  if (!product || !product.isPublished || product.isActive === false || product.telegramVisible === false) {
    return { sent: false, reason: 'product_not_eligible' };
  }

  // Prevent repeatedly publishing identical stock transitions for the same product
  const latestStockLog = await TelegramAnnouncementLog.findOne({
    productId: String(product._id),
    type: { $in: ['RESTOCK', 'SOLD_OUT'] },
    status: 'COMPLETED',
  })
    .sort({ createdAt: -1 })
    .lean();

  if (latestStockLog && latestStockLog.type === kind) {
    return { sent: false, reason: 'duplicate_stock_state_suppressed' };
  }

  const logDoc = await TelegramAnnouncementLog.create({
    type: kind,
    productId: String(product._id),
    targetChatId,
    status: 'RUNNING',
    createdByClerkId: 'system:stock_sync',
  });

  try {
    const priceStr = formatTelegramCurrency(product.price, product.currency || 'USD');
    const stockQty = typeof product.stockCount === 'number' ? product.stockCount : 0;

    const lines =
      kind === 'RESTOCK'
        ? [
            `✅ <b>Back in Stock!</b>`,
            '',
            `🛍 <b>${escapeHtml(product.name)}</b>`,
            `💰 Price: <b>${escapeHtml(priceStr)}</b>`,
            `📦 Stock: <b>${stockQty > 0 ? `${stockQty} available` : 'In Stock'}</b>`,
            `⚡ Delivery: <b>${escapeHtml(formatDeliveryTypeLabel(product.deliveryType))}</b>`,
          ]
        : [
            `⏳ <b>Temporarily Sold Out</b>`,
            '',
            `🛍 <b>${escapeHtml(product.name)}</b>`,
            `Stock is currently depleted. Stay tuned here for automatic restock alerts.`,
          ];

    const productLink = kind === 'RESTOCK' ? buildBotProductDeepLink(config, product) : null;
    const buttons = productLink
      ? [{ text: '🛒 Buy Now', actionType: 'URL' as const, value: productLink }]
      : undefined;

    const res = await sendTelegramRateLimited(env.CUSTOMER_BOT_TOKEN, {
      chatId: targetChatId,
      text: lines.join('\n'),
      parseMode: 'HTML',
      buttons,
      disableWebPagePreview: true,
    });

    logDoc.status = 'COMPLETED';
    logDoc.messageIds = [res.messageId];
    logDoc.messageCount = 1;
    logDoc.productCount = 1;
    logDoc.summary = `${kind}: ${product.name}`;
    logDoc.completedAt = new Date();
    await logDoc.save();

    return { sent: true, messageId: res.messageId };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Failed to publish stock update';
    logDoc.status = 'FAILED';
    logDoc.errorMessage = errMsg.slice(0, 480);
    await logDoc.save().catch(() => undefined);
    return { sent: false, reason: errMsg };
  }
}

// --- 4. Available Products Channel Catalog Publisher ------------------------

function padRowColumn(value: string, width: number, align: 'left' | 'right' = 'left'): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  const clipped = clean.length > width ? `${clean.slice(0, Math.max(1, width - 1))}…` : clean;
  if (align === 'right') {
    return clipped.padStart(width, ' ');
  }
  return clipped.padEnd(width, ' ');
}

export interface AvailableCatalogPreviewResult {
  totalProducts: number;
  categoryCount: number;
  messages: string[];
  generatedAt: string;
}

/**
 * Generates clean, category-organized, aligned Telegram messages listing ONLY real
 * published, active, in-stock products from MongoDB (never unavailable items or invented data).
 * Automatically splits into multiple messages respecting Telegram's 4096-character limit.
 */
export async function buildAvailableProductsCatalogMessages(): Promise<AvailableCatalogPreviewResult> {
  const [config, categories, products] = await Promise.all([
    getBotConfig(),
    Category.find({
      isPublished: true,
      isActive: { $ne: false },
      telegramVisible: { $ne: false },
    })
      .sort({ sortOrder: 1, name: 1 })
      .lean(),
    Product.find({
      isPublished: true,
      isActive: { $ne: false },
      isAvailable: { $ne: false },
      telegramVisible: { $ne: false },
      visibleOnTelegram: { $ne: false },
      availability: { $ne: 'OUT_OF_STOCK' },
      stockStatus: { $ne: 'OUT_OF_STOCK' },
      supplierActive: { $ne: false },
    })
      .sort({ categorySlug: 1, name: 1 })
      .lean(),
  ]);

  // Filter strictly to items with real available stock (>0 for supplier/tracked items, or manual stock > 0)
  const availableProducts = products.filter((p) => {
    if (p.source === 'MANUAL') {
      const manualLen = Array.isArray(p.manualStock) ? p.manualStock.length : p.stockCount ?? 0;
      return manualLen > 0;
    }
    if (typeof p.stockCount === 'number' && p.stockCount <= 0) {
      return false;
    }
    return true;
  });

  const catNameBySlug = new Map<string, string>();
  const catOrderBySlug = new Map<string, number>();
  const configuredOrder = config.productBrowsing?.categoryOrder ?? [];
  configuredOrder.forEach((slug, idx) => catOrderBySlug.set(slug, idx));
  categories.forEach((c, idx) => {
    catNameBySlug.set(c.slug, c.name);
    if (!catOrderBySlug.has(c.slug)) {
      catOrderBySlug.set(c.slug, 1000 + (c.sortOrder ?? idx));
    }
  });

  const grouped = new Map<string, { title: string; sortKey: number; items: typeof availableProducts }>();
  for (const prod of availableProducts) {
    const slug = (prod.categorySlug || prod.providerKey || 'other-digital-products').trim();
    const title =
      catNameBySlug.get(slug) ||
      prod.providerName?.trim() ||
      slug.replace(/-/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
    const sortKey = catOrderBySlug.get(slug) ?? 9999;
    const bucket = grouped.get(slug) ?? { title, sortKey, items: [] };
    bucket.items.push(prod);
    grouped.set(slug, bucket);
  }

  const orderedGroups = Array.from(grouped.values()).sort((a, b) =>
    a.sortKey !== b.sortKey ? a.sortKey - b.sortKey : a.title.localeCompare(b.title),
  );

  const headerTitle = config.updatesChannel?.catalogHeaderTitle?.trim() || '📦 Available Products';
  const totalProducts = availableProducts.length;

  if (totalProducts === 0) {
    return {
      totalProducts: 0,
      categoryCount: 0,
      messages: [
        `<b>${escapeHtml(headerTitle)}</b>\n0 products currently in stock.\n\nCheck back shortly for automatic restock updates.`,
      ],
      generatedAt: new Date().toISOString(),
    };
  }

  const headerBlock = `<b>${escapeHtml(headerTitle)}</b>\n${totalProducts} product${totalProducts === 1 ? '' : 's'}`;
  const MAX_LEN = 3650;
  const messages: string[] = [];
  let current = headerBlock;

  const formatRow = (p: (typeof availableProducts)[number]): string => {
    const stockVal =
      p.source === 'MANUAL'
        ? Array.isArray(p.manualStock)
          ? p.manualStock.length
          : (p.stockCount ?? 0)
        : (p.stockCount ?? 0);
    const stockText = stockVal > 0 ? String(stockVal) : 'In';
    const priceText = formatTelegramCurrency(p.price, p.currency || 'USD');
    return `${padRowColumn(p.name, 20, 'left')} ${padRowColumn(stockText, 5, 'right')} ${padRowColumn(priceText, 12, 'right')}`;
  };

  const tableHeader = `${padRowColumn('PRODUCT', 20, 'left')} ${padRowColumn('STOCK', 5, 'right')} ${padRowColumn('PRICE', 12, 'right')}`;

  for (const group of orderedGroups) {
    const groupTitleHtml = `\n\n<b>▸ ${escapeHtml(group.title)} (${group.items.length})</b>`;
    const rows = group.items.map(formatRow);

    let rowIdx = 0;
    let firstPartForGroup = true;

    while (rowIdx < rows.length) {
      const titlePrefix = firstPartForGroup
        ? groupTitleHtml
        : `\n\n<b>▸ ${escapeHtml(group.title)} (cont.)</b>`;
      const chunkRows: string[] = [tableHeader];

      while (rowIdx < rows.length) {
        const candidateRows = [...chunkRows, rows[rowIdx]!];
        const block = `${titlePrefix}\n<pre>${escapeHtml(candidateRows.join('\n'))}</pre>`;
        if (current.length + block.length <= MAX_LEN) {
          chunkRows.push(rows[rowIdx]!);
          rowIdx++;
        } else {
          break;
        }
      }

      if (chunkRows.length === 1) {
        // Current message is full; flush it and start a continuation message
        messages.push(current);
        current = `<b>${escapeHtml(headerTitle)} (Part ${messages.length + 1})</b>`;
        continue;
      }

      const block = `${titlePrefix}\n<pre>${escapeHtml(chunkRows.join('\n'))}</pre>`;
      current += block;
      firstPartForGroup = false;
    }
  }

  if (current.trim()) {
    messages.push(current);
  }

  return {
    totalProducts,
    categoryCount: orderedGroups.length,
    messages,
    generatedAt: new Date().toISOString(),
  };
}

async function executeCatalogPublishJob(
  logId: string,
  targetChatId: string,
  config: BotConfigDoc,
  preview: AvailableCatalogPreviewResult,
) {
  const messageIds: number[] = [];
  const storeUrl = buildBotStoreUrl(config);
  try {
    for (let i = 0; i < preview.messages.length; i++) {
      const isLast = i === preview.messages.length - 1;
      const res = await sendTelegramRateLimited(env.CUSTOMER_BOT_TOKEN, {
        chatId: targetChatId,
        text: preview.messages[i]!,
        parseMode: 'HTML',
        disableWebPagePreview: true,
        ...(isLast && storeUrl
          ? {
              buttons: [{ text: '🛍 Open SSoma Store Bot', actionType: 'URL', value: storeUrl }],
            }
          : {}),
      });
      messageIds.push(res.messageId);
      if (i < preview.messages.length - 1) {
        await sleep(env.NODE_ENV === 'test' ? 5 : 350);
      }
    }

    const now = new Date();
    await TelegramAnnouncementLog.updateOne(
      { _id: logId },
      {
        $set: {
          status: 'COMPLETED',
          messageIds,
          messageCount: messageIds.length,
          productCount: preview.totalProducts,
          summary: `Published ${preview.totalProducts} available product(s) in ${messageIds.length} message(s)`,
          completedAt: now,
        },
      },
    );

    await BotConfig.updateOne(
      { _id: '_ssoma_bot' },
      {
        $set: {
          'updatesChannel.lastCatalogPublishedAt': now,
          'updatesChannel.lastCatalogMessageIds': messageIds,
          'updatesChannel.lastCatalogProductCount': preview.totalProducts,
        },
      },
    );
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Catalog publish failed';
    await TelegramAnnouncementLog.updateOne(
      { _id: logId },
      {
        $set: {
          status: 'FAILED',
          messageIds,
          messageCount: messageIds.length,
          errorMessage: errMsg.slice(0, 480),
        },
      },
    );
    logger.error({ logId, targetChatId, err: errMsg }, 'Available Products channel publish failed');
  }
}

export async function publishAvailableProductsCatalog(params: {
  actorClerkId: string;
  actorRole: string;
  trigger: 'MANUAL' | 'POST_SYNC';
  waitForCompletion?: boolean;
}) {
  const config = await getBotConfig();
  if (!readiness.customerBotPush()) {
    throw AppError.serviceUnavailable(
      'CUSTOMER_BOT_TOKEN is not configured in backend/.env',
      'CUSTOMER_BOT_UNCONFIGURED',
    );
  }
  if (params.trigger === 'POST_SYNC' && (!config.updatesChannel?.enabled || !config.updatesChannel?.autoPublishCatalogAfterSync)) {
    return { skipped: true, reason: 'auto_publish_disabled' };
  }

  const targetChatId = resolveUpdatesChannelTarget(config);
  if (!targetChatId) {
    if (params.trigger === 'POST_SYNC') {
      return { skipped: true, reason: 'channel_unconfigured' };
    }
    throw AppError.badRequest(
      'Configure an Updates Channel ID or @username before publishing the catalog.',
      'CHANNEL_DESTINATION_INCOMPLETE',
    );
  }

  const preview = await buildAvailableProductsCatalogMessages();
  const logDoc = await TelegramAnnouncementLog.create({
    type: 'AVAILABLE_CATALOG',
    targetChatId,
    status: 'RUNNING',
    productCount: preview.totalProducts,
    messageCount: 0,
    createdByClerkId: params.actorClerkId,
  });

  await recordAudit({
    actor:
      params.trigger === 'POST_SYNC' ? 'system:catalog_sync' : `admin:${params.actorClerkId}`,
    actorRole: params.actorRole,
    action: 'bot.channel_catalog_publish_started',
    entityType: 'TelegramAnnouncementLog',
    entityId: String(logDoc._id),
    meta: {
      trigger: params.trigger,
      targetChatId,
      totalProducts: preview.totalProducts,
      chunks: preview.messages.length,
    },
  });

  // Bulk multi-message catalog publishes execute as a background job in production,
  // while single-chunk or explicit wait/test runs settle deterministically.
  const runInline =
    params.waitForCompletion === true ||
    env.NODE_ENV === 'test' ||
    preview.messages.length <= 2;

  if (runInline) {
    await executeCatalogPublishJob(String(logDoc._id), targetChatId, config, preview);
    const done = await TelegramAnnouncementLog.findById(logDoc._id).lean();
    return {
      skipped: false,
      job: done,
      totalProducts: preview.totalProducts,
      chunks: preview.messages.length,
    };
  }

  setImmediate(() => {
    void executeCatalogPublishJob(String(logDoc._id), targetChatId, config, preview);
  });

  return {
    skipped: false,
    job: logDoc.toObject(),
    totalProducts: preview.totalProducts,
    chunks: preview.messages.length,
    queuedInBackground: true,
  };
}

// --- 5. Custom Admin Channel Announcement -----------------------------------

export async function publishCustomChannelAnnouncement(
  actorClerkId: string,
  actorRole: string,
  input: {
    format?: 'HTML' | 'Markdown';
    message: string;
    mediaType?: 'NONE' | 'PHOTO';
    mediaUrl?: string;
    buttons?: Array<{ text: string; url: string }>;
  },
) {
  const config = await getBotConfig();
  if (!readiness.customerBotPush()) {
    throw AppError.serviceUnavailable(
      'CUSTOMER_BOT_TOKEN is not configured in backend/.env',
      'CUSTOMER_BOT_UNCONFIGURED',
    );
  }
  const targetChatId = resolveUpdatesChannelTarget(config);
  if (!targetChatId) {
    throw AppError.badRequest(
      'Configure an Updates Channel ID or @username before publishing an announcement.',
      'CHANNEL_DESTINATION_INCOMPLETE',
    );
  }

  const cleanButtons = (input.buttons ?? [])
    .filter((b) => b.text.trim() && isPublicHttpsUrl(b.url))
    .slice(0, 6)
    .map((b) => ({
      text: b.text.trim().slice(0, 64),
      actionType: 'URL' as const,
      value: b.url.trim(),
    }));

  const mediaType = input.mediaType === 'PHOTO' && input.mediaUrl?.trim() ? 'PHOTO' : 'NONE';
  if (mediaType === 'PHOTO' && !isPublicHttpsUrl(input.mediaUrl)) {
    throw AppError.badRequest(
      'Announcement photo URL must be a valid public HTTPS image URL.',
      'INVALID_MEDIA_URL',
    );
  }

  const logDoc = await TelegramAnnouncementLog.create({
    type: 'CUSTOM_ANNOUNCEMENT',
    targetChatId,
    status: 'RUNNING',
    summary: stripHtmlBasic(input.message).slice(0, 200),
    createdByClerkId: actorClerkId,
  });

  try {
    const res = await sendTelegramRateLimited(env.CUSTOMER_BOT_TOKEN, {
      chatId: targetChatId,
      text: input.message.trim(),
      parseMode: input.format ?? 'HTML',
      mediaType,
      mediaUrl: mediaType === 'PHOTO' ? input.mediaUrl?.trim() : undefined,
      buttons: cleanButtons,
      disableWebPagePreview: false,
    });

    logDoc.status = 'COMPLETED';
    logDoc.messageIds = [res.messageId];
    logDoc.messageCount = 1;
    logDoc.completedAt = new Date();
    await logDoc.save();

    await recordAudit({
      actor: `admin:${actorClerkId}`,
      actorRole,
      action: 'bot.channel_announcement_published',
      entityType: 'TelegramAnnouncementLog',
      entityId: String(logDoc._id),
      meta: { targetChatId, messageId: res.messageId, mediaType },
    });

    return {
      sent: true,
      targetChatId,
      messageId: res.messageId,
      log: logDoc.toObject(),
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Failed to publish channel announcement';
    logDoc.status = 'FAILED';
    logDoc.errorMessage = errMsg.slice(0, 480);
    await logDoc.save().catch(() => undefined);
    throw AppError.serviceUnavailable(errMsg, 'CHANNEL_PUBLISH_FAILED');
  }
}

export async function listRecentTelegramAnnouncements(limit = 20) {
  if (!isDbConnected()) return [];
  return TelegramAnnouncementLog.find()
    .sort({ createdAt: -1 })
    .limit(Math.min(50, Math.max(1, limit)))
    .lean();
}
