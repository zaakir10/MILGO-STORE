export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const PRIVATE_IPV4_RX =
  /^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/**
 * Validates whether a URL is accepted by Telegram Bot API inside an inline keyboard URL button.
 * Telegram rejects localhost, loopback, private LAN IPs, single-label hosts, and non-http(s) URLs
 * with `400 Bad Request: BUTTON_URL_INVALID`.
 */
export function isTelegramSafeButtonUrl(rawUrl: string | null | undefined): boolean {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (
      host === 'localhost' ||
      host === '::1' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      !host.includes('.')
    ) {
      return false;
    }
    if (PRIVATE_IPV4_RX.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds a callback_data string for viewing a product that strictly fits within Telegram's
 * 64-byte limit without truncating a long slug into an invalid nonexistent lookup key.
 */
export function buildTelegramProductViewCallback(product: { id: string; slug: string }): string {
  const slugCandidate = `prd:view:${product.slug}`;
  if (product.slug && product.slug.length <= 48 && Buffer.byteLength(slugCandidate, 'utf8') <= 64) {
    return slugCandidate;
  }
  return `prd:view:${product.id}`;
}

export function decodeBasicEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

export function stripHtmlToPlainText(input: string): string {
  if (!input) return '';
  const noTags = input
    .replace(/<tg-emoji\b[^>]*>([\s\S]*?)<\/tg-emoji>/gi, '$1')
    .replace(/<(script|style|iframe|svg)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(p|div|blockquote|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeBasicEntities(noTags)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const TELEGRAM_ALLOWED_TAGS = new Set([
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'del',
  'code',
  'pre',
  'blockquote',
  'a',
]);

/**
 * Formats stored product HTML (which may contain `<tg-emoji>`, `<p>`, `<ul>/<li>`, `<br>`)
 * into clean, valid Telegram Bot API HTML subset.
 */
export function formatTelegramProductHtml(raw: string, format?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  if ((format ?? 'TEXT').toUpperCase() !== 'HTML') {
    return escapeHtml(raw.trim());
  }

  let out = raw
    // Unwrap Telegram custom emoji tags cleanly to fallback unicode char
    .replace(/<tg-emoji\b[^>]*>([\s\S]*?)<\/tg-emoji>/gi, '$1')
    // Remove script/style blocks defensively
    .replace(/<(script|style|iframe|svg)[^>]*>[\s\S]*?<\/\1>/gi, '')
    // Convert block elements not supported by Telegram HTML into line breaks/bullets
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n────────────\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<\/(li|p|div|ul|ol)>/gi, '\n')
    .replace(/<h[1-6]\b[^>]*>/gi, '<b>')
    .replace(/<\/h[1-6]>/gi, '</b>\n')
    .replace(/<(p|div|ul|ol)\b[^>]*>/gi, '');

  // Keep strictly Telegram-supported HTML tags
  out = out.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (full, tagRaw: string, attrs: string) => {
    const tag = tagRaw.toLowerCase();
    if (!TELEGRAM_ALLOWED_TAGS.has(tag)) return '';
    if (full.startsWith('</')) return `</${tag}>`;
    if (tag === 'a') {
      const hrefMatch =
        attrs.match(/\bhref\s*=\s*"([^"]*)"/i) ?? attrs.match(/\bhref\s*=\s*'([^']*)'/i);
      const href = hrefMatch?.[1] ? decodeBasicEntities(hrefMatch[1]).trim() : '';
      if (!/^https?:\/\//i.test(href)) return '';
      return `<a href="${escapeHtml(href)}">`;
    }
    return `<${tag}>`;
  });

  // Ensure open blockquotes/bold/code stay balanced per line/chunk edge later
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Splits a Telegram HTML string into valid chunks (`<= maxLen`) without leaving
 * unclosed formatting tags across message boundaries.
 */
export function splitTelegramHtml(html: string, maxLen = 3600): string[] {
  const clean = html.trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const blocks = clean.split('\n');
  const chunks: string[] = [];
  let current = '';

  const openTagStack = (str: string): string[] => {
    const stack: string[] = [];
    const rx = /<\/?([a-zA-Z0-9-]+)(?:\s+[^>]*)?>/g;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(str)) !== null) {
      const full = m[0];
      const tag = m[1]!.toLowerCase();
      if (!TELEGRAM_ALLOWED_TAGS.has(tag)) continue;
      if (full.startsWith('</')) {
        const idx = stack.lastIndexOf(tag);
        if (idx !== -1) stack.splice(idx, 1);
      } else {
        stack.push(tag);
      }
    }
    return stack;
  };

  const closeOpenTags = (str: string): { closed: string; reopenPrefix: string } => {
    const stack = openTagStack(str);
    if (stack.length === 0) return { closed: str, reopenPrefix: '' };
    const closingTags = [...stack].reverse().map((t) => `</${t}>`).join('');
    // Skip re-opening <a> anchors without href across chunks
    const reopen = stack.filter((t) => t !== 'a').map((t) => `<${t}>`).join('');
    return { closed: str + closingTags, reopenPrefix: reopen };
  };

  for (const line of blocks) {
    const sep = current ? '\n' : '';
    if (current.length + sep.length + line.length <= maxLen - 64) {
      current += sep + line;
      continue;
    }

    if (current) {
      const { closed, reopenPrefix } = closeOpenTags(current);
      chunks.push(closed);
      current = reopenPrefix ? `${reopenPrefix}${line}` : line;
    } else {
      current = line;
    }

    // If single line alone still exceeds maxLen, hard-split cleanly via plain fallback
    while (current.length > maxLen) {
      const slicePoint = Math.max(200, current.lastIndexOf(' ', maxLen - 64));
      const head = current.slice(0, slicePoint);
      const { closed, reopenPrefix } = closeOpenTags(head);
      chunks.push(closed);
      current = reopenPrefix + current.slice(slicePoint).trimStart();
    }
  }

  if (current.trim()) {
    const { closed } = closeOpenTags(current);
    chunks.push(closed);
  }

  return chunks;
}

export function formatUsd(amountMinor: number, currency = 'USD'): string {
  const fixed = (Math.round(amountMinor) / 100).toFixed(2);
  return currency === 'USD' ? `$${fixed}` : `${currency} ${fixed}`;
}

export function formatDurationLabel(days?: number | null): string {
  if (days === undefined || days === null || days <= 0) return '';
  if (days === 30) return '30 days (1 mo)';
  if (days === 60) return '60 days (2 mo)';
  if (days === 90) return '90 days (3 mo)';
  if (days === 180) return '180 days (6 mo)';
  if (days === 360 || days === 365) return `${days} days (12 mo)`;
  return `${days} days`;
}

export function formatDeliveryLabel(deliveryType?: string | null): string {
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

export function formatOrderStatus(status: string): string {
  switch (status) {
    case 'PAYMENT_PENDING':
      return 'Awaiting Payment';
    case 'PAYMENT_REVIEW':
      return 'Payment Under Verification';
    case 'PAID':
      return 'Paid / Awaiting Fulfillment';
    case 'PROCESSING':
      return 'Processing';
    case 'DELIVERED':
    case 'COMPLETED':
      return 'Completed';
    case 'SUPPLIER_FAILED':
    case 'FAILED':
      return 'Failed / Refund Eligible';
    case 'MANUAL_REVIEW':
    case 'MANUAL_FULFILLING':
      return 'Manual Processing';
    case 'REFUND_PENDING':
      return 'Refund Pending';
    case 'CANCELLED':
      return 'Cancelled';
    case 'REFUNDED':
      return 'Refunded';
    default:
      return status;
  }
}

export function formatDeliveredPayloadHtml(deliveryWrapper: unknown): string {
  if (!deliveryWrapper || typeof deliveryWrapper !== 'object') {
    return `<code>${escapeHtml(deliveryWrapper)}</code>`;
  }
  const obj = deliveryWrapper as Record<string, unknown>;
  const inner = obj.payload ?? obj.items ?? obj;
  const instructions = typeof obj.instructions === 'string' ? obj.instructions : '';

  const lines: string[] = [];
  if (typeof inner === 'string') {
    lines.push(`<b>Delivery Value:</b>\n<code>${escapeHtml(inner)}</code>`);
  } else if (typeof inner === 'object' && inner !== null) {
    for (const [k, v] of Object.entries(inner as Record<string, unknown>)) {
      if (k === '__enc') continue;
      const valStr = typeof v === 'object' ? JSON.stringify(v) : String(v);
      lines.push(`<b>${escapeHtml(k)}:</b> <code>${escapeHtml(valStr)}</code>`);
    }
  }
  if (instructions) {
    lines.push(`\n<i>${escapeHtml(instructions)}</i>`);
  }
  return lines.join('\n');
}
