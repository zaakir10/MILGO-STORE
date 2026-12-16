/**
 * Safe, zero-dependency HTML sanitizer and extractor for product descriptions
 * imported from GG Soma Partner API (which uses Telegram-style HTML tags such
 * as <tg-emoji>, <blockquote>, <b>, <code>, <a>) or edited in Admin Studio.
 */

const ALLOWED_TAGS = new Set([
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
  'br',
  'p',
  'ul',
  'ol',
  'li',
  'a',
  'h2',
  'h3',
  'h4',
  'hr',
]);

const STRIP_WITH_CONTENT_TAGS = ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'noscript'];

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

export function sanitizeProductHtml(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';

  let html = raw
    // Remove HTML comments
    .replace(/<!--[\s\S]*?-->/g, '')
    // Unwrap Telegram custom emoji tags to their inner fallback unicode/text
    .replace(/<tg-emoji\b[^>]*>([\s\S]*?)<\/tg-emoji>/gi, '$1');

  // Remove dangerous elements along with their body content
  for (const tag of STRIP_WITH_CONTENT_TAGS) {
    const rx = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    html = html.replace(rx, '');
    const selfClosing = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    html = html.replace(selfClosing, '');
  }

  // Filter every remaining tag against strict allowlist
  html = html.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (full, tagNameRaw: string, attrsRaw: string) => {
    const tag = tagNameRaw.toLowerCase();
    const isClosing = full.startsWith('</');

    if (!ALLOWED_TAGS.has(tag)) {
      return '';
    }

    if (isClosing) {
      if (tag === 'br' || tag === 'hr') return '';
      return `</${tag}>`;
    }

    if (tag === 'br' || tag === 'hr') {
      return `<${tag} />`;
    }

    if (tag === 'a') {
      const hrefMatch =
        attrsRaw.match(/\bhref\s*=\s*"([^"]*)"/i) ??
        attrsRaw.match(/\bhref\s*=\s*'([^']*)'/i) ??
        attrsRaw.match(/\bhref\s*=\s*([^\s>]+)/i);
      const rawHref = hrefMatch?.[1] ? decodeHtmlEntities(hrefMatch[1]).trim() : '';
      if (!rawHref || !isSafeHttpUrl(rawHref)) {
        return '<span>';
      }
      return `<a href="${escapeAttr(rawHref)}" target="_blank" rel="noopener noreferrer">`;
    }

    return `<${tag}>`;
  });

  // Note: if any invalid <a> turned into <span> without matching </span>, avoid dangling spans:
  // Re-normalize any orphaned <span> by stripping <span> tokens cleanly.
  html = html.replace(/<span>/g, '');

  return html.trim();
}

export function htmlToPlainText(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const stripped = raw
    .replace(/<tg-emoji\b[^>]*>([\s\S]*?)<\/tg-emoji>/gi, '$1')
    .replace(/<(script|style|iframe|svg)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(p|div|blockquote|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  return decodeHtmlEntities(stripped)
    .replace(/[━─_=]{4,}/g, '')
    .replace(/[«»]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function deriveShortDescriptionFromHtmlOrText(
  raw: string,
  fallbackName: string,
  maxLen = 220,
): string {
  const plain = htmlToPlainText(raw);
  if (!plain) {
    return `Instant digital fulfillment for ${fallbackName} via SSoma.`;
  }
  const lines = plain
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 8 && !/^(YOUR PLAN|DESCRIPTION|ACTIVATION|YOU RECEIVE|IMPORTANT|WARNING|WARRANTY)/i.test(l));

  const chosen = lines.slice(0, 2).join(' — ') || plain.replace(/\s+/g, ' ');
  if (chosen.length <= maxLen) return chosen;
  return `${chosen.slice(0, maxLen - 1).trimEnd()}…`;
}

export function extractHighlightsFromHtml(raw: string, maxItems = 6): string[] {
  const plain = htmlToPlainText(raw);
  if (!plain) return [];

  const seen = new Set<string>();
  const bullets: string[] = [];
  for (const rawLine of plain.split(/\r?\n/)) {
    const line = rawLine.replace(/^[•\-\*⚡️✅✔️🔹🔸]+/u, '').trim();
    if (line.length < 6 || line.length > 140) continue;
    if (/^(YOUR PLAN|ACTIVATION|YOU RECEIVE|HOW TO ACTIVATE|DELIVERY GUARANTEE|WARRANTY|WARNING|TROUBLESHOOTING|QUICK SETUP)/i.test(line)) {
      continue;
    }
    if (/https?:\/\//i.test(line)) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    bullets.push(line);
    if (bullets.length >= maxItems) break;
  }
  return bullets;
}
