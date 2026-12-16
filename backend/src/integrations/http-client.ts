import { logger } from '../utils/logger.js';

/**
 * Outbound HTTP client with:
 *  - Bearer / custom header authentication (never logged),
 *  - Shared per-key sliding-window rate limiting (e.g. GG Soma 60/min standard, 10/min orders),
 *  - Exponential backoff + full jitter for transient 5xx / 429 / network failures,
 *  - Secret-free structured logging.
 */

export interface HttpClientOptions {
  baseUrl: string;
  authHeader?: string;
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  rateLimitKey?: string;
  requestsPerMinute?: number;
  fetch?: typeof fetch;
}

export interface HttpResult<T = unknown> {
  ok: boolean;
  status: number;
  body: T;
  headers: Headers;
}

export class SlidingWindowLimiter {
  private windows = new Map<string, number[]>();
  private chains = new Map<string, Promise<void>>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  async acquire(key: string): Promise<void> {
    const prev = this.chains.get(key) ?? Promise.resolve();
    const next = prev.then(() => this.acquireInternal(key));
    this.chains.set(
      key,
      next.catch(() => undefined),
    );
    return next;
  }

  private async acquireInternal(key: string): Promise<void> {
    while (true) {
      const now = Date.now();
      const cutoff = now - this.windowMs;
      const bucket = (this.windows.get(key) ?? []).filter((t) => t > cutoff);
      if (bucket.length < this.limit) {
        bucket.push(now);
        this.windows.set(key, bucket);
        return;
      }
      const oldest = bucket[0]!;
      const waitMs = Math.max(10, oldest + this.windowMs - now);
      await sleep(waitMs);
    }
  }
}

/** Shared registry so rate limits persist across calls! */
const sharedLimiters = new Map<string, SlidingWindowLimiter>();

function getSharedLimiter(key: string, requestsPerMinute: number): SlidingWindowLimiter {
  const compositeKey = `${key}:${requestsPerMinute}`;
  let limiter = sharedLimiters.get(compositeKey);
  if (!limiter) {
    limiter = new SlidingWindowLimiter(requestsPerMinute, 60_000);
    sharedLimiters.set(compositeKey, limiter);
  }
  return limiter;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function backoffDelay(attempt: number, baseMs: number): number {
  const cap = Math.min(30_000, baseMs * 2 ** attempt);
  return Math.floor(Math.random() * cap);
}

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

interface RequestOptions {
  method?: string;
  path?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

function buildInit(opts: HttpClientOptions & RequestOptions): RequestInit {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(opts.authHeader ? { Authorization: opts.authHeader } : {}),
    ...(opts.body !== undefined
      ? { 'Content-Type': 'application/json' }
      : {}),
    ...(opts.headers ?? {}),
  };
  return {
    method: opts.method ?? 'GET',
    headers,
    body:
      opts.body === undefined
        ? undefined
        : typeof opts.body === 'string'
          ? opts.body
          : JSON.stringify(opts.body),
  };
}

export async function requestPath<T = unknown>(
  opts: HttpClientOptions & RequestOptions,
): Promise<HttpResult<T>> {
  const fetchImpl = opts.fetch ?? fetch;
  const maxRetries = opts.maxRetries ?? 3;
  const baseDelayMs = opts.baseDelayMs ?? 400;
  const timeoutMs = opts.timeoutMs ?? 25_000;

  const limiter =
    opts.rateLimitKey && opts.requestsPerMinute
      ? getSharedLimiter(opts.rateLimitKey, opts.requestsPerMinute)
      : null;

  const fullUrl = `${opts.baseUrl.replace(/\/$/, '')}${opts.path ?? ''}`;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (limiter && opts.rateLimitKey) {
      await limiter.acquire(opts.rateLimitKey);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(fullUrl, {
        ...buildInit(opts),
        signal: controller.signal,
      });
      const text = await res.text();
      let body: T;
      try {
        body = text ? (JSON.parse(text) as T) : (undefined as T);
      } catch {
        body = text as unknown as T;
      }
      if (res.ok || !RETRYABLE_STATUS.has(res.status) || attempt === maxRetries) {
        return { ok: res.ok, status: res.status, body, headers: res.headers };
      }
      let delay = backoffDelay(attempt, baseDelayMs);
      const retryAfter = res.headers.get('retry-after');
      if (retryAfter) {
        const ra = Number(retryAfter);
        if (Number.isFinite(ra)) {
          delay = Math.max(delay, Math.min(ra * 1000, 30_000));
        }
      }
      logger.warn(
        { status: res.status, attempt, path: opts.path },
        'Retryable upstream HTTP status',
      );
      await sleep(delay);
    } catch (err) {
      lastError = err;
      if (attempt === maxRetries) break;
      await sleep(backoffDelay(attempt, baseDelayMs));
    } finally {
      clearTimeout(timer);
    }
  }
  throw new OutboundRequestError('Upstream request failed after retries', lastError);
}

export class OutboundRequestError extends Error {
  override readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'OutboundRequestError';
    this.cause = cause;
  }
}
