import { createHash } from 'node:crypto';
import { env } from '../config/env.js';
import type { GgSomaProduct, GgSomaProvider } from '../integrations/gg-soma/client.js';
import { logger } from '../utils/logger.js';
import { findCachedSupplierAssetUrl, saveSupplierAssetImage } from './uploadService.js';

const TELEGRAM_API_TIMEOUT_MS = 8000;
const ASSET_FETCH_TIMEOUT_MS = 8000;
const MAX_CONCURRENT_DOWNLOADS = 8;

interface TelegramStickerItem {
  custom_emoji_id: string;
  is_animated?: boolean;
  is_video?: boolean;
  file_id?: string;
  thumbnail?: { file_id?: string };
}

function getOriginSafe(urlStr: string): string {
  try {
    return new URL(urlStr).origin;
  } catch {
    return 'https://ggsoma.store';
  }
}

/**
 * Resolves either an absolute `http(s)://` URL or a supplier-relative image path
 * (e.g. `/uploads/item.png` or `assets/item.webp`) against `baseUrl`'s origin.
 */
export function resolveSupplierHttpUrl(raw: unknown, baseUrl: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Reject unsafe schemes immediately
  if (/^(javascript:|data:|vbscript:|file:)/i.test(trimmed)) {
    return '';
  }

  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const u = new URL(trimmed);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
    }
    if (trimmed.startsWith('//')) {
      const u = new URL(`https:${trimmed}`);
      return u.toString();
    }
    const baseOrigin = getOriginSafe(baseUrl);
    const resolved = trimmed.startsWith('/')
      ? new URL(trimmed, baseOrigin)
      : new URL(`/${trimmed}`, baseOrigin);
    if (resolved.protocol === 'https:' || resolved.protocol === 'http:') {
      return resolved.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function pushUniqueUrl(target: string[], candidate: unknown, baseUrl: string): void {
  const url = resolveSupplierHttpUrl(candidate, baseUrl);
  if (url && !target.includes(url)) {
    target.push(url);
  }
}

function extractUrlsFromImageArray(rawImages: unknown, baseUrl: string): string[] {
  const fullRes: string[] = [];
  const thumbFallbacks: string[] = [];
  if (!Array.isArray(rawImages)) return fullRes;

  for (const item of rawImages) {
    if (typeof item === 'string') {
      pushUniqueUrl(fullRes, item, baseUrl);
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      for (const k of [
        'original',
        'originalUrl',
        'full',
        'highRes',
        'url',
        'src',
        'image',
        'imageUrl',
        'image_url',
      ]) {
        if (typeof obj[k] === 'string') {
          pushUniqueUrl(fullRes, obj[k], baseUrl);
        }
      }
      for (const tk of ['thumbnail', 'thumbnailUrl', 'thumbnail_url', 'thumb']) {
        if (typeof obj[tk] === 'string') {
          pushUniqueUrl(thumbFallbacks, obj[tk], baseUrl);
        }
      }
    }
  }

  for (const u of thumbFallbacks) {
    if (!fullRes.includes(u)) fullRes.push(u);
  }
  return fullRes;
}

export function extractExplicitProviderImage(
  prov: GgSomaProvider | null | undefined,
  baseUrl: string,
): string {
  if (!prov || typeof prov !== 'object') return '';
  const rec = prov as Record<string, unknown>;
  for (const k of ['image', 'imageUrl', 'image_url', 'logo', 'thumbnail', 'icon']) {
    const resolved = resolveSupplierHttpUrl(rec[k], baseUrl);
    if (resolved) return resolved;
  }
  return '';
}

export function extractExplicitSupplierImages(
  sp: GgSomaProduct,
  baseUrl: string,
): {
  primaryUrl: string;
  images: string[];
  hasProductLevelImage: boolean;
  hasFullResImage: boolean;
} {
  const highResUrls: string[] = [];
  const lowResFallbackUrls: string[] = [];
  const rec = sp as Record<string, unknown>;

  // Always prioritize full-resolution product image fields BEFORE thumbnails/icons
  for (const k of [
    'originalImage',
    'original_image',
    'highResImage',
    'high_res_image',
    'fullImage',
    'full_image',
    'imageUrl',
    'image_url',
    'image',
    'photo',
    'mediaUrl',
    'media_url',
    'cover',
    'coverUrl',
    'banner',
    'bannerUrl',
  ]) {
    pushUniqueUrl(highResUrls, rec[k], baseUrl);
  }
  for (const u of extractUrlsFromImageArray(sp.images, baseUrl)) {
    if (!highResUrls.includes(u)) highResUrls.push(u);
  }

  for (const k of ['thumbnail', 'thumbnailUrl', 'thumbnail_url', 'icon', 'logo']) {
    const candidate = resolveSupplierHttpUrl(rec[k], baseUrl);
    if (candidate && !highResUrls.includes(candidate) && !lowResFallbackUrls.includes(candidate)) {
      lowResFallbackUrls.push(candidate);
    }
  }

  const productUrls = [...highResUrls, ...lowResFallbackUrls];

  const providerUrls: string[] = [];
  if (sp.provider && typeof sp.provider === 'object') {
    const provUrl = extractExplicitProviderImage(sp.provider, baseUrl);
    if (provUrl && !productUrls.includes(provUrl)) providerUrls.push(provUrl);
  }

  const combined = [...productUrls, ...providerUrls];

  return {
    primaryUrl: combined[0] ?? '',
    images: combined,
    hasProductLevelImage: productUrls.length > 0,
    hasFullResImage: highResUrls.length > 0,
  };
}

export function extractEmojiIdsFromSupplierProduct(sp: GgSomaProduct): {
  productEmojiId: string;
  providerEmojiId: string;
  preferredEmojiId: string;
} {
  const productEmojiId =
    typeof sp.emoji?.customTelegramId === 'string' ? sp.emoji.customTelegramId.trim() : '';
  const providerEmojiId =
    sp.provider && typeof sp.provider === 'object' && typeof sp.provider.emoji?.customTelegramId === 'string'
      ? sp.provider.emoji.customTelegramId.trim()
      : '';
  return {
    productEmojiId,
    providerEmojiId,
    preferredEmojiId: productEmojiId || providerEmojiId,
  };
}

/**
 * If an explicit image URL targets a protected supplier endpoint (e.g. inside `baseUrl` `/api/partner/`),
 * downloads the asset securely server-side with `Authorization: Bearer <apiKey>` and saves it locally so
 * partner API keys are never exposed in frontend markup.
 */
export async function resolveProtectedOrPublicSupplierImages(
  urls: string[],
  opts: {
    baseUrl: string;
    apiKey?: string;
    fetchImpl?: typeof fetch;
  },
): Promise<string[]> {
  if (urls.length === 0) return [];
  const fetcher = opts.fetchImpl ?? fetch;
  const baseOrigin = getOriginSafe(opts.baseUrl);

  const resolved: string[] = [];
  for (const url of urls) {
    const isPartnerProtected =
      url.startsWith(opts.baseUrl) ||
      (url.startsWith(baseOrigin) && url.includes('/api/partner/'));

    if (!isPartnerProtected) {
      resolved.push(url);
      continue;
    }

    const stem = `ggsoma-url-${createHash('sha256').update(url).digest('hex').slice(0, 16)}`;
    const cached = findCachedSupplierAssetUrl(stem);
    if (cached) {
      resolved.push(cached);
      continue;
    }

    if (!opts.apiKey || env.NODE_ENV === 'test') {
      continue;
    }

    try {
      const res = await fetcher(url, {
        headers: { Authorization: `Bearer ${opts.apiKey}` },
        signal: AbortSignal.timeout(ASSET_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      const saved = saveSupplierAssetImage(stem, buf);
      if (saved) {
        resolved.push(saved.urlPath);
      }
    } catch {
      // Leave uncached if temporary network error
    }
  }
  return resolved;
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      await worker(items[current]!);
    }
  });
  await Promise.all(runners);
}

/**
 * Resolves GGSoma `emoji.customTelegramId` (and `provider.emoji.customTelegramId`) values
 * into verified local static assets (`/uploads/products/ggsoma-emoji-<id>.<ext>`).
 *
 * Strategy:
 *  1. Check deterministic disk cache first (`ggsoma-emoji-<id>.{webp,png,jpg}`).
 *  2. Query Telegram Bot API `getCustomEmojiStickers` in batches of 100 and download static raster
 *     assets (`file_id` for static stickers or `thumbnail.file_id` for animated/video stickers)
 *     purely server-side without ever leaking the bot token.
 *  3. Fall back to GGSoma's public storefront asset route `/api/customer/catalog/:id/emoji/:emojiId`
 *     if Telegram resolution is unavailable for an item.
 */
export async function batchResolveGgSomaEmojiImages(
  requests: Array<{ externalProductId: string; emojiId: string }>,
  opts?: {
    baseUrl?: string;
    botToken?: string;
    fetchImpl?: typeof fetch;
  },
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const uniqueByEmoji = new Map<string, string>(); // emojiId -> representative externalProductId

  for (const req of requests) {
    const emojiId = req.emojiId.trim();
    if (!emojiId || !/^[0-9a-zA-Z_-]+$/.test(emojiId)) continue;

    const cached = findCachedSupplierAssetUrl(`ggsoma-emoji-${emojiId}`);
    if (cached) {
      result.set(emojiId, cached);
    } else if (!uniqueByEmoji.has(emojiId)) {
      uniqueByEmoji.set(emojiId, req.externalProductId);
    }
  }

  const missingIds = Array.from(uniqueByEmoji.keys());
  if (missingIds.length === 0) return result;

  // Keep unit tests completely hermetic unless an explicit fetchImpl override is supplied
  if (env.NODE_ENV === 'test' && !opts?.fetchImpl) {
    return result;
  }

  const fetcher = opts?.fetchImpl ?? fetch;
  const token = (opts?.botToken ?? env.CUSTOMER_BOT_TOKEN ?? env.ADMIN_BOT_TOKEN ?? '').trim();
  const baseOrigin = getOriginSafe(opts?.baseUrl || env.GG_SOMA_BASE_URL);

  // 1. Batch resolve via Telegram Bot API `getCustomEmojiStickers` + `getFile`
  if (token) {
    const stickerTargets: Array<{ emojiId: string; fileId: string }> = [];

    for (let i = 0; i < missingIds.length; i += 100) {
      const batch = missingIds.slice(i, i + 100);
      try {
        const res = await fetcher(`https://api.telegram.org/bot${token}/getCustomEmojiStickers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ custom_emoji_ids: batch }),
          signal: AbortSignal.timeout(TELEGRAM_API_TIMEOUT_MS),
        });
        if (!res.ok) continue;
        const json = (await res.json()) as { ok?: boolean; result?: TelegramStickerItem[] };
        if (!json.ok || !Array.isArray(json.result)) continue;

        for (const st of json.result) {
          const eid = String(st.custom_emoji_id ?? '').trim();
          const chosenFileId =
            !st.is_animated && !st.is_video
              ? st.file_id || st.thumbnail?.file_id
              : st.thumbnail?.file_id;
          if (eid && chosenFileId) {
            stickerTargets.push({ emojiId: eid, fileId: chosenFileId });
          }
        }
      } catch (err) {
        logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Telegram getCustomEmojiStickers batch failed; continuing with fallback',
        );
      }
    }

    await runWithConcurrency(stickerTargets, MAX_CONCURRENT_DOWNLOADS, async (item) => {
      try {
        const metaRes = await fetcher(
          `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(item.fileId)}`,
          { signal: AbortSignal.timeout(TELEGRAM_API_TIMEOUT_MS) },
        );
        if (!metaRes.ok) return;
        const meta = (await metaRes.json()) as {
          ok?: boolean;
          result?: { file_path?: string };
        };
        const filePath = meta.result?.file_path?.trim();
        if (!meta.ok || !filePath) return;

        const fileRes = await fetcher(`https://api.telegram.org/file/bot${token}/${filePath}`, {
          signal: AbortSignal.timeout(ASSET_FETCH_TIMEOUT_MS),
        });
        if (!fileRes.ok) return;
        const buf = Buffer.from(await fileRes.arrayBuffer());
        const saved = saveSupplierAssetImage(`ggsoma-emoji-${item.emojiId}`, buf);
        if (saved) {
          result.set(item.emojiId, saved.urlPath);
        }
      } catch {
        // Defer cleanly to public storefront asset fallback if still unresolved
      }
    });
  }

  // 2. Fallback to GGSoma public storefront catalog icon endpoint for any remaining misses
  const stillMissing = missingIds
    .filter((id) => !result.has(id) && uniqueByEmoji.get(id))
    .map((id) => ({ emojiId: id, externalProductId: uniqueByEmoji.get(id)! }));

  await runWithConcurrency(stillMissing, MAX_CONCURRENT_DOWNLOADS, async (item) => {
    try {
      const publicUrl = `${baseOrigin}/api/customer/catalog/${encodeURIComponent(item.externalProductId)}/emoji/${encodeURIComponent(item.emojiId)}`;
      const res = await fetcher(publicUrl, {
        signal: AbortSignal.timeout(ASSET_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return;
      const buf = Buffer.from(await res.arrayBuffer());
      const saved = saveSupplierAssetImage(`ggsoma-emoji-${item.emojiId}`, buf);
      if (saved) {
        result.set(item.emojiId, saved.urlPath);
      }
    } catch {
      // Missing image falls back gracefully on frontend & bot
    }
  });

  return result;
}
