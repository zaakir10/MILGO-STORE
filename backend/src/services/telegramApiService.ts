import { logger } from '../utils/logger.js';
import type {
  BotCommandConfig,
  DestinationVerifyDetail,
  TelegramDestinationConfig,
} from '../models/botConfig.js';

export type TelegramFetchFn = typeof fetch;

let telegramFetchImpl: TelegramFetchFn = fetch;

/** Test-only injection hook for deterministic Telegram Bot API testing. */
export function setTelegramApiFetchImpl(fn?: TelegramFetchFn): void {
  telegramFetchImpl = fn ?? fetch;
}

export class TelegramApiError extends Error {
  readonly statusCode: number;
  readonly errorCode: number;
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    opts: { statusCode: number; errorCode?: number; retryAfterSeconds?: number },
  ) {
    super(message);
    this.name = 'TelegramApiError';
    this.statusCode = opts.statusCode;
    this.errorCode = opts.errorCode ?? opts.statusCode;
    this.retryAfterSeconds = opts.retryAfterSeconds;
  }
}

interface TelegramApiEnvelope<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: {
    retry_after?: number;
    migrate_to_chat_id?: number;
  };
}

export async function callTelegramBotApi<T>(
  botToken: string,
  method: string,
  payload?: Record<string, unknown>,
  timeoutMs = 10_000,
): Promise<T> {
  const cleanToken = botToken.trim();
  if (!cleanToken) {
    throw new TelegramApiError('Customer Bot token is not configured in backend/.env', {
      statusCode: 503,
      errorCode: 503,
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await telegramFetchImpl(`https://api.telegram.org/bot${cleanToken}/${method}`, {
      method: payload !== undefined ? 'POST' : 'GET',
      headers: payload !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: payload !== undefined ? JSON.stringify(payload) : undefined,
      signal: controller.signal,
    });

    const parsed = (await res.json().catch(() => null)) as TelegramApiEnvelope<T> | null;
    if (!res.ok || !parsed?.ok) {
      const retryAfter = parsed?.parameters?.retry_after;
      const desc = parsed?.description || `Telegram API returned HTTP ${res.status}`;
      throw new TelegramApiError(desc, {
        statusCode: res.status,
        errorCode: parsed?.error_code ?? res.status,
        retryAfterSeconds: typeof retryAfter === 'number' ? retryAfter : undefined,
      });
    }

    return parsed.result as T;
  } catch (err) {
    if (err instanceof TelegramApiError) throw err;
    const isAbort = err instanceof Error && err.name === 'AbortError';
    throw new TelegramApiError(
      isAbort
        ? `Telegram API request (${method}) timed out`
        : err instanceof Error
          ? err.message
          : `Failed calling Telegram API (${method})`,
      { statusCode: 502, errorCode: 502 },
    );
  } finally {
    clearTimeout(timer);
  }
}

export interface TelegramBotMe {
  id: number;
  is_bot: boolean;
  first_name: string;
  username?: string;
}

export async function fetchTelegramBotIdentity(botToken: string): Promise<TelegramBotMe> {
  return callTelegramBotApi<TelegramBotMe>(botToken, 'getMe');
}

export async function syncBotCommandsToTelegram(
  botToken: string,
  commands: BotCommandConfig[],
): Promise<{ syncedCount: number }> {
  const defaultCommands = commands
    .filter((c) => c.enabled && c.visibleInMenu)
    .slice(0, 100)
    .map((c) => ({
      command: c.command.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 32),
      description: c.description.trim().slice(0, 256) || c.command,
    }))
    .filter((c) => c.command.length >= 1 && c.description.length >= 1);

  await callTelegramBotApi<boolean>(botToken, 'setMyCommands', {
    commands: defaultCommands,
  });

  // Also sync localized menus where translated descriptions exist
  const locales: Array<{ code: 'so' | 'ar'; key: 'descriptionSo' | 'descriptionAr' }> = [
    { code: 'so', key: 'descriptionSo' },
    { code: 'ar', key: 'descriptionAr' },
  ];

  for (const loc of locales) {
    const localized = commands
      .filter((c) => c.enabled && c.visibleInMenu)
      .slice(0, 100)
      .map((c) => ({
        command: c.command.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 32),
        description: (c[loc.key]?.trim() || c.description.trim() || c.command).slice(0, 256),
      }))
      .filter((c) => c.command.length >= 1 && c.description.length >= 1);

    if (localized.length > 0) {
      await callTelegramBotApi<boolean>(botToken, 'setMyCommands', {
        commands: localized,
        language_code: loc.code,
      }).catch((err) => {
        logger.warn({ err, locale: loc.code }, 'Optional localized setMyCommands call failed');
      });
    }
  }

  return { syncedCount: defaultCommands.length };
}

export async function syncBotDescriptionToTelegram(
  botToken: string,
  description: string,
): Promise<boolean> {
  return callTelegramBotApi<boolean>(botToken, 'setMyDescription', {
    description: description.trim().slice(0, 512),
  });
}

/**
 * Resolves a Telegram destination identifier from admin configuration (`chatId` or `@username`).
 * Rejects invite-link-only configs because invite links cannot authenticate admin privileges or target chat IDs.
 */
export function resolveChatTargetIdentifier(dest?: Partial<TelegramDestinationConfig> | null): string | null {
  if (!dest) return null;
  const rawChatId = dest.chatId?.trim();
  if (rawChatId) {
    return rawChatId;
  }
  const rawUsername = dest.username?.trim();
  if (rawUsername) {
    return rawUsername.startsWith('@') ? rawUsername : `@${rawUsername}`;
  }
  return null;
}

interface TelegramChatInfo {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
}

interface TelegramChatMemberInfo {
  status: 'creator' | 'administrator' | 'member' | 'restricted' | 'left' | 'kicked';
  is_member?: boolean;
  can_invite_users?: boolean;
  can_post_messages?: boolean;
  can_manage_chat?: boolean;
}

export async function verifyDestinationBotAdmin(
  botToken: string,
  botUserId: number,
  dest: Partial<TelegramDestinationConfig> | null | undefined,
  expectedKind: 'group' | 'channel',
  botUsername?: string,
): Promise<DestinationVerifyDetail> {
  const botTag = botUsername?.trim()
    ? `@${botUsername.trim().replace(/^@+/, '')}`
    : 'the store bot';
  const target = resolveChatTargetIdentifier(dest);
  if (!target) {
    const hasInviteOnly = Boolean(dest?.inviteLink?.trim());
    return {
      configured: false,
      botIsAdmin: false,
      missingPermissions: ['chat_target_identifier'],
      error: hasInviteOnly
        ? `Invite link alone cannot prove bot admin status for this ${expectedKind}. Enter the chat @username or numeric chat ID (-100...).`
        : `Public ${expectedKind} destination is incomplete.`,
    };
  }

  let chat: TelegramChatInfo;
  try {
    chat = await callTelegramBotApi<TelegramChatInfo>(botToken, 'getChat', {
      chat_id: target,
    });
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : `Unable to verify bot admin status in ${expectedKind}.`;
    const isChatNotFound = /chat not found/i.test(rawMsg);
    let friendlyError = rawMsg;

    if (isChatNotFound) {
      const rawUsername = dest?.username?.trim();
      const altTarget = rawUsername
        ? rawUsername.startsWith('@')
          ? rawUsername
          : `@${rawUsername}`
        : null;

      // If admin supplied BOTH a wrong numeric Chat ID and a public @username, inspect @username to give an exact diagnostic
      if (altTarget && altTarget !== target) {
        try {
          const altChat = await callTelegramBotApi<TelegramChatInfo>(botToken, 'getChat', {
            chat_id: altTarget,
          });
          const destHint =
            altChat.type === 'channel'
              ? 'Updates Channel or Optional Mandatory Access Channel'
              : 'Mandatory Community Group';
          friendlyError = `Chat ID ${target} was not found, while ${altTarget} resolved to Telegram ${altChat.type} "${altChat.title || altTarget}" (ID ${altChat.id}). Update the Chat ID to ${altChat.id} and place it under ${destHint}, then add ${botTag} as an Administrator.`;
        } catch {
          friendlyError = `Chat ${target} was not found. Make sure ${botTag} has been added to the ${expectedKind} as an Administrator and verify the numeric Chat ID (supergroups/channels start with -100; basic groups start with -).`;
        }
      } else {
        friendlyError = `Chat ${target} was not found. Make sure ${botTag} has been added to the ${expectedKind} as an Administrator and verify the numeric Chat ID (supergroups/channels start with -100; basic groups start with -).`;
      }
    }

    return {
      configured: true,
      chatId: dest?.chatId || null,
      username: dest?.username || null,
      title: dest?.title || target,
      botIsAdmin: false,
      botStatus: 'unknown',
      missingPermissions: ['chat_access'],
      error: friendlyError,
    };
  }

  const typeMismatch =
    expectedKind === 'channel'
      ? chat.type !== 'channel'
      : chat.type !== 'group' && chat.type !== 'supergroup';

  if (typeMismatch) {
    const suggestedPlace =
      chat.type === 'channel'
        ? 'Updates Channel or Optional Mandatory Access Channel'
        : 'Mandatory Community Group';
    return {
      configured: true,
      chatId: String(chat.id),
      username: chat.username ? `@${chat.username}` : dest?.username || null,
      title: chat.title || dest?.title || target,
      chatType: chat.type,
      botIsAdmin: false,
      botStatus: 'type_mismatch',
      missingPermissions: [expectedKind === 'group' ? 'group_chat_type' : 'channel_chat_type'],
      error: `Expected a Telegram ${expectedKind}, but "${chat.title || target}" (${chat.id}) is a Telegram ${chat.type}. Configure it under ${suggestedPlace} instead.`,
    };
  }

  try {
    const member = await callTelegramBotApi<TelegramChatMemberInfo>(botToken, 'getChatMember', {
      chat_id: chat.id,
      user_id: botUserId,
    });

    const isAdmin = member.status === 'administrator' || member.status === 'creator';
    const missingPermissions: string[] = [];

    if (!isAdmin) {
      missingPermissions.push('administrator');
    } else if (expectedKind === 'channel' && member.status === 'administrator') {
      if (member.can_post_messages === false) {
        missingPermissions.push('can_post_messages');
      }
    }

    let error: string | null = null;
    if (!isAdmin) {
      error = `${botTag} is currently "${member.status}" in "${chat.title || target}" (${chat.id}), not an Administrator. Promote ${botTag} to Administrator in Telegram.`;
    } else if (missingPermissions.includes('can_post_messages')) {
      error = `${botTag} is an administrator in "${chat.title || target}", but lacks the "Post Messages" permission required for channel publishing.`;
    }

    return {
      configured: true,
      chatId: String(chat.id),
      username: chat.username ? `@${chat.username}` : dest?.username || null,
      title: chat.title || dest?.title || target,
      chatType: chat.type,
      botIsAdmin: isAdmin && missingPermissions.length === 0,
      botStatus: member.status,
      missingPermissions,
      error,
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : `Unable to check ${botTag} administrator status.`;
    const isInaccessible = /member list is inaccessible|not enough rights|forbidden/i.test(rawMsg);
    return {
      configured: true,
      chatId: String(chat.id),
      username: chat.username ? `@${chat.username}` : dest?.username || null,
      title: chat.title || dest?.title || target,
      chatType: chat.type,
      botIsAdmin: false,
      botStatus: isInaccessible ? 'not_admin' : 'unknown',
      missingPermissions: ['administrator'],
      error: isInaccessible
        ? `${botTag} is not an Administrator in "${chat.title || target}" (${chat.id}). Open the ${chat.type} in Telegram → Administrators → Add ${botTag} as Administrator.`
        : rawMsg,
    };
  }
}

export async function checkSubscriberDestinationMembership(
  botToken: string,
  dest: Partial<TelegramDestinationConfig> | null | undefined,
  tgUserId: string,
  kind: 'group' | 'channel' = 'group',
): Promise<{
  isMember: boolean;
  status: string;
  chatTitle: string;
  joinUrl: string | null;
  error?: string;
}> {
  const defaultLabel = kind === 'channel' ? 'SSOMA Updates Channel' : 'SSOMA Community Group';
  const target = resolveChatTargetIdentifier(dest);
  const label = dest?.title?.trim() || dest?.username?.trim() || defaultLabel;
  const usernameClean = dest?.username?.trim().replace(/^@/, '');
  const joinUrl =
    dest?.inviteLink?.trim() ||
    (usernameClean ? `https://t.me/${encodeURIComponent(usernameClean)}` : null);

  if (!target) {
    return {
      isMember: false,
      status: 'unconfigured',
      chatTitle: label,
      joinUrl,
      error: `${defaultLabel} ID or @username is not configured in Admin Bot Settings.`,
    };
  }

  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const member = await callTelegramBotApi<TelegramChatMemberInfo>(botToken, 'getChatMember', {
        chat_id: target,
        user_id: Number(tgUserId),
      });

      const status = String(member.status || 'unknown');
      // Valid Telegram membership statuses:
      // - creator, administrator, member => joined
      // - restricted => joined ONLY when is_member === true
      // - left, kicked, or anything else => NOT joined
      const isMember =
        status === 'creator' ||
        status === 'administrator' ||
        status === 'member' ||
        (status === 'restricted' && member.is_member === true);

      return {
        isMember,
        status,
        chatTitle: label,
        joinUrl,
      };
    } catch (err) {
      // Handle Telegram HTTP 429 rate limits gracefully with a short bounded retry
      if (err instanceof TelegramApiError && err.errorCode === 429 && attempt < maxAttempts) {
        const retrySec = Math.max(0.05, Math.min(2, err.retryAfterSeconds ?? 1));
        const delayMs = process.env.NODE_ENV === 'test' ? 10 : Math.round(retrySec * 1000);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      // Fail closed — never treat Telegram API errors, timeouts, or rate limits as valid membership
      return {
        isMember: false,
        status:
          err instanceof TelegramApiError && err.errorCode === 429
            ? 'rate_limited'
            : 'verification_error',
        chatTitle: label,
        joinUrl,
        error:
          err instanceof Error
            ? err.message
            : `Unable to verify ${defaultLabel} membership with Telegram API.`,
      };
    }
  }

  return {
    isMember: false,
    status: 'verification_error',
    chatTitle: label,
    joinUrl,
    error: `Unable to verify ${defaultLabel} membership right now.`,
  };
}

export interface TelegramSendOptions {
  chatId: string;
  text: string;
  parseMode?: 'HTML' | 'Markdown';
  mediaType?: 'NONE' | 'PHOTO';
  mediaUrl?: string;
  mediaBuffer?: { buffer: Buffer; filename: string; mimeType: string };
  buttons?: Array<{ text: string; actionType: 'URL' | 'CALLBACK'; value: string }>;
  disableWebPagePreview?: boolean;
}

export async function callTelegramBotApiMultipart<T>(
  botToken: string,
  method: string,
  fields: Record<string, string>,
  fileField: { name: string; buffer: Buffer; filename: string; mimeType: string },
  timeoutMs = 15_000,
): Promise<T> {
  const cleanToken = botToken.trim();
  if (!cleanToken) {
    throw new TelegramApiError('Customer Bot token is not configured in backend/.env', {
      statusCode: 503,
      errorCode: 503,
    });
  }

  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    form.append(k, v);
  }
  const bytes = new Uint8Array(fileField.buffer);
  form.append(
    fileField.name,
    new Blob([bytes], { type: fileField.mimeType || 'image/jpeg' }),
    fileField.filename || 'product.jpg',
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await telegramFetchImpl(`https://api.telegram.org/bot${cleanToken}/${method}`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });

    const parsed = (await res.json().catch(() => null)) as TelegramApiEnvelope<T> | null;
    if (!res.ok || !parsed?.ok) {
      const retryAfter = parsed?.parameters?.retry_after;
      const desc = parsed?.description || `Telegram API returned HTTP ${res.status}`;
      throw new TelegramApiError(desc, {
        statusCode: res.status,
        errorCode: parsed?.error_code ?? res.status,
        retryAfterSeconds: typeof retryAfter === 'number' ? retryAfter : undefined,
      });
    }

    return parsed.result as T;
  } catch (err) {
    if (err instanceof TelegramApiError) throw err;
    const isAbort = err instanceof Error && err.name === 'AbortError';
    throw new TelegramApiError(
      isAbort
        ? `Telegram API multipart request (${method}) timed out`
        : err instanceof Error
          ? err.message
          : `Failed calling Telegram API (${method})`,
      { statusCode: 502, errorCode: 502 },
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function sendTelegramStudioMessage(
  botToken: string,
  opts: TelegramSendOptions,
): Promise<{ messageId: number }> {
  const inlineKeyboard =
    opts.buttons && opts.buttons.length > 0
      ? opts.buttons.map((b) => [
          b.actionType === 'URL'
            ? { text: b.text, url: b.value }
            : { text: b.text, callback_data: b.value },
        ])
      : undefined;

  const replyMarkup = inlineKeyboard ? { inline_keyboard: inlineKeyboard } : undefined;

  if (opts.mediaType === 'PHOTO' && opts.mediaBuffer) {
    const fields: Record<string, string> = {
      chat_id: opts.chatId,
      caption: opts.text.slice(0, 1024),
      parse_mode: opts.parseMode ?? 'HTML',
    };
    if (replyMarkup) {
      fields.reply_markup = JSON.stringify(replyMarkup);
    }
    const result = await callTelegramBotApiMultipart<{ message_id: number }>(
      botToken,
      'sendPhoto',
      fields,
      {
        name: 'photo',
        buffer: opts.mediaBuffer.buffer,
        filename: opts.mediaBuffer.filename,
        mimeType: opts.mediaBuffer.mimeType,
      },
    );
    return { messageId: result.message_id };
  }

  if (opts.mediaType === 'PHOTO' && opts.mediaUrl?.trim()) {
    const result = await callTelegramBotApi<{ message_id: number }>(botToken, 'sendPhoto', {
      chat_id: opts.chatId,
      photo: opts.mediaUrl.trim(),
      caption: opts.text.slice(0, 1024),
      parse_mode: opts.parseMode ?? 'HTML',
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
    return { messageId: result.message_id };
  }

  const result = await callTelegramBotApi<{ message_id: number }>(botToken, 'sendMessage', {
    chat_id: opts.chatId,
    text: opts.text,
    parse_mode: opts.parseMode ?? 'HTML',
    disable_web_page_preview: opts.disableWebPagePreview ?? false,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
  return { messageId: result.message_id };
}
