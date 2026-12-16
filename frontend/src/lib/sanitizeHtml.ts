import { API_BASE_URL } from './env';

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

function decodeBasicEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeProductHtml(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';

  let html = raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<tg-emoji\b[^>]*>([\s\S]*?)<\/tg-emoji>/gi, '$1');

  for (const tag of STRIP_WITH_CONTENT_TAGS) {
    const rx = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    html = html.replace(rx, '');
    const selfClosing = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    html = html.replace(selfClosing, '');
  }

  html = html.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (full, tagNameRaw: string, attrsRaw: string) => {
    const tag = tagNameRaw.toLowerCase();
    const isClosing = full.startsWith('</');
    if (!ALLOWED_TAGS.has(tag)) return '';
    if (isClosing) return tag === 'br' || tag === 'hr' ? '' : `</${tag}>`;
    if (tag === 'br' || tag === 'hr') return `<${tag} />`;
    if (tag === 'a') {
      const hrefMatch =
        attrsRaw.match(/\bhref\s*=\s*"([^"]*)"/i) ??
        attrsRaw.match(/\bhref\s*=\s*'([^']*)'/i) ??
        attrsRaw.match(/\bhref\s*=\s*([^\s>]+)/i);
      const rawHref = hrefMatch?.[1] ? decodeBasicEntities(hrefMatch[1]).trim() : '';
      if (!rawHref || !isSafeHttpUrl(rawHref)) return '';
      return `<a href="${escapeAttr(rawHref)}" target="_blank" rel="noopener noreferrer">`;
    }
    return `<${tag}>`;
  });

  // Collapse excess blank lines and turn newlines outside block tags into clean breaks
  const normalized = html.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const blockTagRx = /<\/?(?:p|h[2-4]|ul|ol|li|blockquote|pre|hr)\b/i;

  return normalized
    .replace(/\n+/g, (match, offset: number, source: string) => {
      const before = source.slice(Math.max(0, offset - 20), offset);
      const after = source.slice(offset + match.length, offset + match.length + 20);
      if (blockTagRx.test(before) || blockTagRx.test(after)) {
        return '\n';
      }
      return match.length >= 2 ? '<br /><br />' : '<br />';
    })
    .trim();
}

export function formatDurationDays(days?: number | null): string {
  if (days === undefined || days === null || days <= 0) return '';
  if (days === 30) return '30 Days (1 Mo)';
  if (days === 60) return '60 Days (2 Mo)';
  if (days === 90) return '90 Days (3 Mo)';
  if (days === 180) return '180 Days (6 Mo)';
  if (days === 360 || days === 365) return `${days} Days (1 Yr)`;
  return `${days} Days`;
}

export function resolveMediaUrl(src?: string | null): string {
  const clean = src?.trim() ?? '';
  if (!clean) return '';
  if (/^(https?:|data:image\/)/i.test(clean)) return clean;
  if (clean.startsWith('/uploads/')) {
    try {
      const origin = new URL(API_BASE_URL).origin;
      return `${origin}${clean}`;
    } catch {
      return clean;
    }
  }
  return clean;
}
