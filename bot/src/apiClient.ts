import { createHash, createHmac, randomBytes } from 'node:crypto';
import { botEnv, isValidBotSharedSecret } from './config.js';

export interface BackendApiErrorOptions {
  requestId?: string;
  retryable?: boolean;
  causeDetail?: string;
}

export class BackendApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
  readonly retryable: boolean;
  readonly causeDetail?: string;

  constructor(message: string, status: number, code: string, opts?: BackendApiErrorOptions) {
    super(message);
    this.name = 'BackendApiError';
    this.status = status;
    this.code = code;
    this.requestId = opts?.requestId;
    this.retryable = Boolean(opts?.retryable);
    this.causeDetail = opts?.causeDetail;
  }
}

const NON_RETRYABLE_5XX_CODES = new Set([
  'BOT_AUTH_UNCONFIGURED',
  'MAINTENANCE_MODE',
  'SUPPLIER_DISABLED',
  'SIFALO_UNCONFIGURED',
  'SIFALO_AUTH_ERROR',
  'PAYMENT_STATUS_UNVERIFIED',
  'SUPPLIER_UNCONFIGURED',
]);

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function generateRequestId(): string {
  return `tg_${randomBytes(6).toString('hex')}`;
}

function signBotPayload(
  secret: string,
  timestampSec: string,
  method: string,
  pathWithQuery: string,
  rawBody: string,
): string {
  const bodyHash = sha256Hex(rawBody);
  const canonical = `${timestampSec}.${method.toUpperCase()}.${pathWithQuery}.${bodyHash}`;
  return createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
}

function extractTransportErrorDetail(err: unknown): string {
  if (!(err instanceof Error)) return String(err ?? 'Unknown transport error');
  const cause = (err as { cause?: unknown }).cause;
  if (cause instanceof Error) {
    const code = (cause as { code?: string }).code;
    return `${err.message} (${code ? `${code}: ` : ''}${cause.message})`;
  }
  const code = (err as { code?: string }).code;
  return code ? `${code}: ${err.message}` : err.message;
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || err.name === 'TimeoutError' || /aborted/i.test(err.message))
  );
}

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface BotRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string; // e.g. '/api/v1/bot/customer/orders?page=1'
  body?: unknown;
  tgUserId?: number | string;
  tgChatId?: number | string;
  tgUsername?: string;
  tgFirstName?: string;
  chatType?: string;
  idempotencyKey?: string;
  requestId?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

export class SsomaBackendClient {
  private readonly baseUrl: string;
  private readonly sharedSecret: string;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultTimeoutMs: number;
  private readonly defaultRetryDelayMs: number;
  private readonly defaultMaxRetries: number;

  constructor(opts?: {
    baseUrl?: string;
    sharedSecret?: string;
    fetch?: typeof fetch;
    timeoutMs?: number;
    retryDelayMs?: number;
    maxRetries?: number;
  }) {
    this.baseUrl = (opts?.baseUrl ?? botEnv.BACKEND_API_URL)
      .trim()
      .replace(/\/+$/, '')
      .replace(/\/api\/v1$/, '');
    this.sharedSecret = (opts?.sharedSecret ?? botEnv.BOT_BACKEND_SHARED_SECRET).trim();
    this.fetchImpl = opts?.fetch ?? fetch;
    this.defaultTimeoutMs = opts?.timeoutMs ?? 15_000;
    this.defaultRetryDelayMs = opts?.retryDelayMs ?? (process.env.NODE_ENV === 'test' ? 10 : 300);
    this.defaultMaxRetries = opts?.maxRetries ?? 2;
  }

  private buildHeaders(
    method: string,
    pathWithQuery: string,
    rawBody: string,
    requestId: string,
    opts?: {
      hasBody?: boolean;
      tgUserId?: number | string;
      tgChatId?: number | string;
      tgUsername?: string;
      tgFirstName?: string;
      chatType?: string;
      idempotencyKey?: string;
      sign?: boolean;
      acceptJson?: boolean;
    },
  ): Record<string, string> {
    const headers: Record<string, string> = {
      'X-Request-Id': requestId,
    };
    if (opts?.acceptJson !== false) {
      headers.Accept = 'application/json';
    }
    if (opts?.sign) {
      const timestampSec = String(Math.floor(Date.now() / 1000));
      const signature = signBotPayload(
        this.sharedSecret,
        timestampSec,
        method,
        pathWithQuery,
        rawBody,
      );
      headers['X-SSoma-Bot-Timestamp'] = timestampSec;
      headers['X-SSoma-Bot-Signature'] = signature;
    }
    if (opts?.hasBody) {
      headers['Content-Type'] = 'application/json';
    }
    if (opts?.tgUserId !== undefined) {
      headers['X-SSoma-Telegram-User-Id'] = String(opts.tgUserId);
    }
    if (opts?.tgChatId !== undefined) {
      headers['X-SSoma-Telegram-Chat-Id'] = String(opts.tgChatId);
    }
    if (opts?.tgUsername) {
      headers['X-SSoma-Telegram-Username'] = opts.tgUsername.trim().replace(/^@+/, '');
    }
    if (opts?.tgFirstName) {
      headers['X-SSoma-Telegram-First-Name'] = encodeURIComponent(opts.tgFirstName.trim().slice(0, 80));
    }
    if (opts?.chatType) {
      headers['X-SSoma-Telegram-Chat-Type'] = opts.chatType;
    }
    if (opts?.idempotencyKey) {
      headers['X-Idempotency-Key'] = opts.idempotencyKey;
    }
    return headers;
  }

  async request<T>(opts: BotRequestOptions): Promise<T> {
    const method = (opts.method ?? 'GET').toUpperCase() as NonNullable<BotRequestOptions['method']>;
    const requestId = opts.requestId?.trim() || generateRequestId();
    const requiresBotAuth = opts.path.startsWith('/api/v1/bot/');
    const hasSecret = isValidBotSharedSecret(this.sharedSecret);

    if (requiresBotAuth && !hasSecret) {
      throw new BackendApiError(
        'Telegram bot backend authentication is not configured (missing or invalid BOT_BACKEND_SHARED_SECRET in bot/.env).',
        503,
        'BOT_AUTH_UNCONFIGURED',
        { requestId, retryable: false },
      );
    }

    const rawBody = opts.body !== undefined ? JSON.stringify(opts.body) : '';
    // Safety invariant: ONLY retry safe reads (GET) or mutations protected by an explicit idempotencyKey!
    const isSafeToRetry = method === 'GET' || Boolean(opts.idempotencyKey?.trim());
    const maxRetries =
      opts.maxRetries !== undefined
        ? isSafeToRetry
          ? Math.max(0, opts.maxRetries)
          : 0
        : isSafeToRetry
          ? this.defaultMaxRetries
          : 0;
    const timeoutMs = opts.timeoutMs ?? this.defaultTimeoutMs;

    let lastError: BackendApiError | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        await sleepMs(this.defaultRetryDelayMs * attempt);
      }

      const headers = this.buildHeaders(method, opts.path, rawBody, requestId, {
        hasBody: opts.body !== undefined,
        tgUserId: opts.tgUserId,
        tgChatId: opts.tgChatId,
        tgUsername: opts.tgUsername,
        tgFirstName: opts.tgFirstName,
        chatType: opts.chatType,
        idempotencyKey: opts.idempotencyKey?.trim(),
        sign: hasSecret,
        acceptJson: true,
      });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await this.fetchImpl(`${this.baseUrl}${opts.path}`, {
          method,
          headers,
          body: opts.body !== undefined ? rawBody : undefined,
          signal: controller.signal,
        });

        const serverRequestId = res.headers.get('x-request-id')?.trim() || requestId;
        const json = (await res.json().catch(() => null)) as
          | { success: true; data: T }
          | {
              success: false;
              error?: { code?: string; message?: string; requestId?: string };
            }
          | null;

        if (!res.ok || !json || json.success === false) {
          const errCode =
            json && 'error' in json && json.error?.code ? json.error.code : 'API_ERROR';
          const errMsg =
            json && 'error' in json && json.error?.message
              ? json.error.message
              : `Backend API returned HTTP ${res.status}`;
          const finalReqId =
            (json && 'error' in json && json.error?.requestId) || serverRequestId;
          const retryable =
            (res.status === 502 || res.status === 503 || res.status === 504) &&
            !NON_RETRYABLE_5XX_CODES.has(errCode);

          const apiErr = new BackendApiError(errMsg, res.status, errCode, {
            requestId: finalReqId,
            retryable,
            causeDetail: `HTTP ${res.status} ${method} ${opts.path} [${errCode}]`,
          });

          if (retryable && attempt < maxRetries) {
            lastError = apiErr;
            continue;
          }
          throw apiErr;
        }

        return json.data;
      } catch (err) {
        if (err instanceof BackendApiError) {
          throw err;
        }

        const detail = extractTransportErrorDetail(err);
        const timedOut = isAbortError(err);
        const wrapped = new BackendApiError(
          timedOut
            ? 'The SSoma store server took too long to respond. Please try again shortly.'
            : 'Unable to connect to the SSoma store server right now. Please try again shortly.',
          timedOut ? 504 : 503,
          timedOut ? 'NETWORK_TIMEOUT' : 'BACKEND_UNREACHABLE',
          {
            requestId,
            retryable: true,
            causeDetail: `${method} ${opts.path}: ${detail}`,
          },
        );

        if (attempt < maxRetries) {
          lastError = wrapped;
          continue;
        }
        throw wrapped;
      } finally {
        clearTimeout(timer);
      }
    }

    throw (
      lastError ??
      new BackendApiError('Backend request failed after retries', 503, 'BACKEND_UNREACHABLE', {
        requestId,
      })
    );
  }

  resolveMediaUrl(pathOrUrl: string): string {
    const clean = pathOrUrl.trim();
    if (!clean) return '';
    if (/^https?:\/\//i.test(clean)) return clean;
    return `${this.baseUrl}${clean.startsWith('/') ? clean : `/${clean}`}`;
  }

  async fetchSignedMedia(path: string): Promise<{
    buffer: Buffer;
    filename: string;
    contentType: string;
  }> {
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    const hasSecret = isValidBotSharedSecret(this.sharedSecret);
    const requestId = generateRequestId();
    const maxRetries = Math.min(1, this.defaultMaxRetries);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        await sleepMs(this.defaultRetryDelayMs * attempt);
      }

      const headers = this.buildHeaders('GET', cleanPath, '', requestId, {
        sign: hasSecret && cleanPath.startsWith('/api/v1/bot/'),
        acceptJson: false,
      });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.defaultTimeoutMs);
      try {
        const res = await this.fetchImpl(`${this.baseUrl}${cleanPath}`, {
          method: 'GET',
          headers,
          signal: controller.signal,
        });
        const serverRequestId = res.headers.get('x-request-id')?.trim() || requestId;
        if (!res.ok) {
          const retryable = res.status === 502 || res.status === 503 || res.status === 504;
          const err = new BackendApiError(
            `Media request failed (${res.status})`,
            res.status,
            'MEDIA_FETCH_ERROR',
            { requestId: serverRequestId, retryable },
          );
          if (retryable && attempt < maxRetries) continue;
          throw err;
        }
        const arr = await res.arrayBuffer();
        const filename = cleanPath.split('/').pop()?.split('?')[0] || 'product.jpg';
        const contentType = res.headers.get('content-type') || 'image/jpeg';
        return { buffer: Buffer.from(arr), filename, contentType };
      } catch (err) {
        if (err instanceof BackendApiError) throw err;
        if (attempt < maxRetries) continue;
        const timedOut = isAbortError(err);
        throw new BackendApiError(
          timedOut ? 'Media download timed out' : 'Unable to fetch product media from backend',
          timedOut ? 504 : 503,
          timedOut ? 'NETWORK_TIMEOUT' : 'BACKEND_UNREACHABLE',
          {
            requestId,
            retryable: true,
            causeDetail: extractTransportErrorDetail(err),
          },
        );
      } finally {
        clearTimeout(timer);
      }
    }

    throw new BackendApiError('Media download failed', 503, 'MEDIA_FETCH_ERROR', { requestId });
  }

  /**
   * Verifies bot-to-backend HMAC authentication against `GET /api/v1/bot/health`.
   * Throws descriptive BackendApiError on misconfiguration or secret mismatch;
   * returns `{ reachable: false }` only on transport/network failure.
   */
  async verifyBackendAuth(): Promise<{
    reachable: boolean;
    authenticated: boolean;
    database?: string;
    reason?: string;
  }> {
    try {
      const data = await this.request<{
        authenticated: boolean;
        database?: string;
      }>({
        method: 'GET',
        path: '/api/v1/bot/health',
        maxRetries: 1,
      });
      return {
        reachable: true,
        authenticated: Boolean(data.authenticated),
        database: data.database,
      };
    } catch (err) {
      if (
        err instanceof BackendApiError &&
        (err.code === 'BACKEND_UNREACHABLE' || err.code === 'NETWORK_TIMEOUT')
      ) {
        return {
          reachable: false,
          authenticated: false,
          reason: err.causeDetail || err.message,
        };
      }
      if (err instanceof BackendApiError) {
        throw err;
      }
      return {
        reachable: false,
        authenticated: false,
        reason: err instanceof Error ? err.message : 'Backend unreachable',
      };
    }
  }
}

export const backendApi = new SsomaBackendClient();
