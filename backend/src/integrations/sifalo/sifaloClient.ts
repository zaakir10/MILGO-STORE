import { env, isPlaceholder, readiness } from '../../config/env.js';
import { AppError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { fromMinor } from '../../utils/money.js';
import { hmacSha256Hex, timingSafeEqualStr } from '../../utils/security.js';
import { requestPath } from '../http-client.js';

/**
 * Official Sifalo Pay API Client
 * Docs: https://developer.sifalopay.com/docs/getting-started
 *
 * Hosts:
 *  - Live:
 *    - Gateway:  https://api.sifalopay.com/gateway/
 *    - Verify:   https://api.sifalopay.com/gateway/verify.php
 *    - Checkout: https://pay.sifalo.com/checkout/?key=...&token=...
 *  - Staging:
 *    - Gateway:  https://spay-api.sifalo.net/gateway/
 *    - Verify:   https://spay-api.sifalo.net/gateway/verify.php
 *    - Checkout: https://pay.sifalo.net/checkout/?key=...&token=...
 *
 * Authentication:
 *  - `/gateway/` charge & checkout creation uses HTTP Basic Auth:
 *    `Authorization: Basic base64(SIFALO_API_USER:SIFALO_API_KEY)`
 *  - `/gateway/verify.php` does NOT use Basic Auth.
 */

export type SifaloGatewayChannel = 'checkout' | 'waafi' | 'edahab' | 'pbwallet';

export type SifaloDiagnosticCategory =
  | 'PAID_VERIFIED'
  | 'PENDING_MOBILE_APPROVAL'
  | 'AWAITING_SESSION_COMMIT'
  | 'PIN_VERIFICATION_FAILED'
  | 'PUSH_DELIVERY_FAILED'
  | 'INSUFFICIENT_BALANCE'
  | 'PROVIDER_DECLINED'
  | 'REFUNDED'
  | 'UNCERTAIN_NEEDS_VERIFY';

export interface SifaloSanitizedProviderFields {
  code: string | null;
  status: string | null;
  sid: string | null;
  orderId: string | null;
  paymentType: string | null;
  maskedAccount: string | null;
  amount: string | null;
  currency: string | null;
  response: string | null;
  category: SifaloDiagnosticCategory;
  hasCheckoutKey?: boolean;
  hasCheckoutToken?: boolean;
}

export interface SifaloHostedCheckoutResult {
  key: string;
  token: string;
  checkoutUrl: string;
  environment: 'live' | 'staging';
  httpStatus: number;
  durationMs: number;
  sanitizedProvider: SifaloSanitizedProviderFields;
}

export interface SifaloWalletChargeResult {
  status: 'PAID' | 'PROCESSING' | 'FAILED' | 'UNCERTAIN';
  code: string;
  sid?: string;
  responseMessage: string;
  httpStatus: number;
  durationMs: number;
  sanitizedProvider: SifaloSanitizedProviderFields;
}

export interface SifaloVerifyResult {
  status: 'PAID' | 'PROCESSING' | 'FAILED' | 'REFUNDED' | 'PENDING';
  notFoundYet?: boolean;
  uncertainVerify?: boolean;
  rawStatus: string;
  code: number;
  sid: string;
  orderId?: string;
  account?: string;
  paymentType?: string;
  amountMajor?: string;
  currency?: string;
  responseMessage: string;
  httpStatus: number;
  durationMs: number;
  sanitizedProvider: SifaloSanitizedProviderFields;
}

const SENSITIVE_INLINE_RE = /\b(pin|password|passcode|secret|api_?key|token|authorization)\s*[:=]\s*\S+/gi;

export function maskSifaloAccount(account?: string | null): string | null {
  if (!account) return null;
  const clean = String(account).trim();
  if (!clean) return null;
  if (clean.length <= 6) {
    return `***${clean.slice(-2)}`;
  }
  return `${clean.slice(0, 5)}***${clean.slice(-3)}`;
}

export function scrubSensitiveMessage(msg?: string | null): string | null {
  if (msg === undefined || msg === null) return null;
  const clean = String(msg).replace(SENSITIVE_INLINE_RE, '$1:[REDACTED]').trim();
  return clean ? clean.slice(0, 400) : null;
}

export function classifySifaloOutcome(params: {
  code?: string | number | null;
  rawStatus?: string | null;
  responseMessage?: string | null;
  notFoundYet?: boolean;
  httpOk?: boolean;
}): SifaloDiagnosticCategory {
  if (params.httpOk === false) {
    return 'UNCERTAIN_NEEDS_VERIFY';
  }
  if (params.notFoundYet) {
    return 'AWAITING_SESSION_COMMIT';
  }
  const codeStr = params.code !== undefined && params.code !== null ? String(params.code).trim() : '';
  const statusLower = String(params.rawStatus ?? '').trim().toLowerCase();
  const msg = String(params.responseMessage ?? '').toLowerCase();

  if (codeStr === '601' && (statusLower === '' || statusLower === 'success')) {
    return 'PAID_VERIFIED';
  }
  if (codeStr === '605' || statusLower === 'refunded') {
    return 'REFUNDED';
  }
  if (codeStr === '603' || statusLower === 'pending') {
    return 'PENDING_MOBILE_APPROVAL';
  }
  if (
    codeStr === '604' ||
    /not sufficient|insufficient|186:\s*customer does not have sufficient/i.test(msg)
  ) {
    return 'INSUFFICIENT_BALANCE';
  }
  if (codeStr === '600' || statusLower === 'failed') {
    if (/failed to verify pin|invalid pin|wrong pin|pin verification/i.test(msg)) {
      return 'PIN_VERIFICATION_FAILED';
    }
    if (/unable to send push/i.test(msg)) {
      return 'PUSH_DELIVERY_FAILED';
    }
    return 'PROVIDER_DECLINED';
  }
  return 'UNCERTAIN_NEEDS_VERIFY';
}

export function sanitizeSifaloProviderBody(
  body: unknown,
  opts?: { httpOk?: boolean; notFoundYet?: boolean; fallbackAccount?: string },
): SifaloSanitizedProviderFields {
  if (!body || typeof body !== 'object') {
    return {
      code: null,
      status: null,
      sid: null,
      orderId: null,
      paymentType: null,
      maskedAccount: maskSifaloAccount(opts?.fallbackAccount),
      amount: null,
      currency: null,
      response: typeof body === 'string' ? scrubSensitiveMessage(body.slice(0, 160)) : null,
      category: 'UNCERTAIN_NEEDS_VERIFY',
    };
  }

  const obj = body as Record<string, unknown>;
  const code =
    obj.code !== undefined && obj.code !== null && String(obj.code).trim() !== ''
      ? String(obj.code).trim()
      : null;
  const status =
    obj.status !== undefined && obj.status !== null && String(obj.status).trim() !== ''
      ? String(obj.status).trim().toLowerCase()
      : null;
  const sid =
    obj.sid !== undefined && obj.sid !== null && String(obj.sid).trim() !== ''
      ? String(obj.sid).trim()
      : null;
  const orderId =
    obj.order_id !== undefined && obj.order_id !== null && String(obj.order_id).trim() !== ''
      ? String(obj.order_id).trim()
      : null;
  const paymentType =
    obj.payment_type !== undefined &&
    obj.payment_type !== null &&
    String(obj.payment_type).trim() !== ''
      ? String(obj.payment_type).trim()
      : null;
  const rawAccount =
    obj.account !== undefined && obj.account !== null ? String(obj.account).trim() : opts?.fallbackAccount;
  const amount =
    obj.amount !== undefined && obj.amount !== null && String(obj.amount).trim() !== ''
      ? String(obj.amount).trim()
      : null;
  const currency =
    obj.currency !== undefined && obj.currency !== null && String(obj.currency).trim() !== ''
      ? String(obj.currency).trim().toUpperCase()
      : null;
  const response = scrubSensitiveMessage(
    obj.response !== undefined && obj.response !== null
      ? String(obj.response)
      : obj.message !== undefined && obj.message !== null
        ? String(obj.message)
        : null,
  );
  const hasCheckoutKey = typeof obj.key === 'string' && obj.key.trim().length > 0;
  const hasCheckoutToken = typeof obj.token === 'string' && obj.token.trim().length > 0;

  const category =
    hasCheckoutKey && hasCheckoutToken
      ? 'AWAITING_SESSION_COMMIT'
      : classifySifaloOutcome({
          code,
          rawStatus: status,
          responseMessage: response,
          notFoundYet: opts?.notFoundYet,
          httpOk: opts?.httpOk,
        });

  return {
    code,
    status,
    sid,
    orderId,
    paymentType,
    maskedAccount: maskSifaloAccount(rawAccount),
    amount,
    currency,
    response,
    category,
    ...(hasCheckoutKey ? { hasCheckoutKey: true } : {}),
    ...(hasCheckoutToken ? { hasCheckoutToken: true } : {}),
  };
}

export class SifaloClient {
  private customFetch?: typeof fetch;

  setFetchOverride(fn: typeof fetch | undefined): void {
    if (env.NODE_ENV !== 'test') {
      throw new Error('setFetchOverride is only allowed in NODE_ENV=test');
    }
    this.customFetch = fn;
  }

  get isConfigured(): boolean {
    return readiness.sifalo();
  }

  get isWebhookSecretConfigured(): boolean {
    return readiness.sifaloWebhook();
  }

  get environment(): 'live' | 'staging' {
    return env.SIFALO_ENV === 'staging' ? 'staging' : 'live';
  }

  getGatewayUrl(): string {
    if (!isPlaceholder(env.SIFALO_GATEWAY_URL)) {
      return env.SIFALO_GATEWAY_URL.replace(/\/+$/, '') + '/';
    }
    return this.environment === 'staging'
      ? 'https://spay-api.sifalo.net/gateway/'
      : 'https://api.sifalopay.com/gateway/';
  }

  getVerifyUrl(): string {
    return `${this.getGatewayUrl()}verify.php`;
  }

  getCheckoutBaseUrl(): string {
    if (!isPlaceholder(env.SIFALO_CHECKOUT_URL)) {
      return env.SIFALO_CHECKOUT_URL.replace(/\/+$/, '') + '/';
    }
    return this.environment === 'staging'
      ? 'https://pay.sifalo.net/checkout/'
      : 'https://pay.sifalo.com/checkout/';
  }

  private getBasicAuthHeader(): string {
    if (!this.isConfigured) {
      throw AppError.serviceUnavailable(
        'Sifalo Pay API credentials (SIFALO_API_USER and SIFALO_API_KEY) are not configured on the backend server.',
        'SIFALO_UNCONFIGURED',
      );
    }
    const token = Buffer.from(`${env.SIFALO_API_USER}:${env.SIFALO_API_KEY}`).toString('base64');
    return `Basic ${token}`;
  }

  private splitEndpointUrl(fullUrl: string): { baseUrl: string; path: string } {
    const parsed = new URL(fullUrl);
    return {
      baseUrl: parsed.origin,
      path: `${parsed.pathname}${parsed.search}`,
    };
  }

  private async postJsonWithSafeError<T>(params: {
    operation: 'checkout_init' | 'wallet_charge' | 'verify';
    url: string;
    authHeader?: string;
    body: unknown;
    requestMeta: {
      orderId?: string;
      sid?: string;
      gateway?: string;
      amount?: string;
      currency?: string;
      maskedAccount?: string | null;
    };
    timeoutMs: number;
    maxRetries: number;
  }) {
    const { baseUrl, path } = this.splitEndpointUrl(params.url);
    const startedAt = Date.now();
    try {
      const result = await requestPath<T>({
        baseUrl,
        path,
        method: 'POST',
        ...(params.authHeader ? { authHeader: params.authHeader } : {}),
        body: params.body,
        timeoutMs: params.timeoutMs,
        maxRetries: params.maxRetries,
        fetch: this.customFetch,
      });
      const durationMs = Date.now() - startedAt;
      const sanitizedProvider = sanitizeSifaloProviderBody(result.body, {
        httpOk: result.ok,
        fallbackAccount: params.requestMeta.maskedAccount ?? undefined,
      });

      // Requirement 1 & 2: Log actual HTTP status and sanitized Sifalo Pay response fields (never secrets or PINs)
      logger.info(
        {
          sifaloOp: params.operation,
          environment: this.environment,
          endpoint: path,
          httpStatus: result.status,
          durationMs,
          request: params.requestMeta,
          provider: sanitizedProvider,
        },
        'Sifalo Pay API response received',
      );

      return { ...result, durationMs, sanitizedProvider };
    } catch (err) {
      if (err instanceof AppError) throw err;
      const durationMs = Date.now() - startedAt;
      logger.warn(
        {
          sifaloOp: params.operation,
          environment: this.environment,
          endpoint: path,
          durationMs,
          request: params.requestMeta,
          err: scrubSensitiveMessage(err instanceof Error ? err.message : String(err)),
        },
        'Sifalo Pay upstream request failed or timed out',
      );
      throw AppError.serviceUnavailable(
        'Unable to communicate with Sifalo Pay at this moment. If you already approved payment, click Verify Status in a few seconds.',
        'SIFALO_GATEWAY_UNAVAILABLE',
      );
    }
  }

  private resolvePublicWebhookUrl(): string | undefined {
    const base = env.BACKEND_PUBLIC_URL?.trim();
    if (!base) return undefined;
    try {
      const parsed = new URL(base);
      if (parsed.protocol === 'https:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) {
        return `${base.replace(/\/+$/, '')}/api/v1/webhooks/sifalo`;
      }
    } catch {
      // Ignore malformed optional override
    }
    return undefined;
  }

  /**
   * Validates & normalizes wallet/phone number format per official Sifalo Pay e-Wallet rules:
   * - `waafi` (EVC, ZAAD, SAHAL): `61...`, `63...`, `25261...`, `25263...`
   * - `edahab`: `62...`, `25262...` (or staging `65...`/`25265...`)
   * - `pbwallet`: Premier Wallet account digits (including `00...` sandbox accounts)
   */
  normalizeWalletAccount(account: string, gateway: 'waafi' | 'edahab' | 'pbwallet'): string {
    const digits = account.replace(/[^\d]/g, '');
    if (gateway === 'pbwallet') {
      if (digits.length < 6 || digits.length > 20) {
        throw AppError.badRequest(
          'Enter a valid Premier Wallet account number.',
          'INVALID_SIFALO_ACCOUNT',
        );
      }
      if (digits.startsWith('00')) {
        return digits;
      }
      if (digits.startsWith('0') && digits.length === 10 && /^0[67]/.test(digits)) {
        return `252${digits.slice(1)}`;
      }
      if (digits.length === 9 && /^[67]/.test(digits)) {
        return `252${digits}`;
      }
      return digits;
    }

    const withCountry =
      digits.startsWith('252') && digits.length >= 11 && digits.length <= 12
        ? digits
        : digits.startsWith('0') && digits.length === 10
          ? `252${digits.slice(1)}`
          : digits.length === 9 && /^[67]/.test(digits)
            ? `252${digits}`
            : '';

    if (!withCountry) {
      throw AppError.badRequest(
        `Invalid ${gateway.toUpperCase()} wallet phone number. Expected 2526XXXXXXXX or 06XXXXXXXX format.`,
        'INVALID_SIFALO_ACCOUNT',
      );
    }
    return withCountry;
  }

  /**
   * Hosted Checkout step 1 (`gateway: "checkout"`):
   * Requests `{ key, token }` from `/gateway/` using HTTP Basic Auth and returns the
   * official hosted checkout redirect URL.
   */
  async createHostedCheckoutSession(params: {
    referenceId?: string;
    paymentCode?: string;
    orderCode?: string;
    depositId?: string;
    amountMinor: number;
    currency: string;
  }): Promise<SifaloHostedCheckoutResult> {
    if (params.currency.toUpperCase() !== 'USD') {
      throw AppError.badRequest(
        'Sifalo Pay hosted checkout supports USD currency only.',
        'UNSUPPORTED_CURRENCY',
      );
    }

    const referenceId = (
      params.referenceId ||
      params.depositId ||
      params.paymentCode ||
      params.orderCode ||
      ''
    ).trim();
    if (!referenceId) {
      throw AppError.badRequest('Payment or deposit reference is required for Sifalo checkout');
    }

    const frontendBase = env.FRONTEND_URL.replace(/\/+$/, '');
    const returnParams = new URLSearchParams({ order_id: referenceId });
    if (params.depositId?.trim()) {
      returnParams.set('depositId', params.depositId.trim());
    } else if (params.orderCode?.trim()) {
      returnParams.set('orderCode', params.orderCode.trim());
    }
    const returnUrl = `${frontendBase}/checkout/sifalo-return?${returnParams.toString()}`;
    const webhookUrl = this.resolvePublicWebhookUrl();
    const amountStr = fromMinor(params.amountMinor, 2);

    const res = await this.postJsonWithSafeError<{
      key?: string;
      token?: string;
      code?: string | number;
      response?: string;
      message?: string;
    }>({
      operation: 'checkout_init',
      url: this.getGatewayUrl(),
      authHeader: this.getBasicAuthHeader(),
      body: {
        amount: amountStr,
        gateway: 'checkout',
        currency: 'USD',
        order_id: referenceId,
        return_url: returnUrl,
        ...(webhookUrl ? { webhook_url: webhookUrl } : {}),
      },
      requestMeta: {
        orderId: referenceId,
        gateway: 'checkout',
        amount: amountStr,
        currency: 'USD',
      },
      timeoutMs: 20_000,
      maxRetries: 1,
    });

    if (String(res.body?.code ?? '') === '0') {
      logger.error(
        { environment: this.environment, httpStatus: res.status },
        'Sifalo Pay authentication rejected (code 0)',
      );
      throw AppError.serviceUnavailable(
        'Sifalo Pay merchant authentication failed. Verify SIFALO_API_USER, SIFALO_API_KEY, and SIFALO_ENV.',
        'SIFALO_AUTH_ERROR',
      );
    }

    if (String(res.body?.code ?? '') === '404') {
      throw AppError.badRequest(
        res.body?.response || 'Sifalo Pay rejected missing or invalid checkout fields.',
        'SIFALO_VALIDATION_ERROR',
      );
    }

    const key = typeof res.body?.key === 'string' ? res.body.key.trim() : '';
    const token = typeof res.body?.token === 'string' ? res.body.token.trim() : '';
    if (!res.ok || !key || !token) {
      throw AppError.serviceUnavailable(
        (typeof res.body === 'object' && (res.body?.response || res.body?.message)) ||
          'Unable to initialize Sifalo Pay checkout session.',
        'SIFALO_CHECKOUT_INIT_FAILED',
      );
    }

    const checkoutUrl = `${this.getCheckoutBaseUrl()}?key=${encodeURIComponent(key)}&token=${encodeURIComponent(token)}`;
    return {
      key,
      token,
      checkoutUrl,
      environment: this.environment,
      httpStatus: res.status,
      durationMs: res.durationMs,
      sanitizedProvider: res.sanitizedProvider,
    };
  }

  /**
   * Direct e-Wallet API charge (`gateway: "waafi" | "edahab" | "pbwallet"`).
   *
   * Official Sifalo Pay requirements (`e-wallet-api.md` & `decline-and-timeout.md`):
   *  - Total HTTP timeout MUST be 120 seconds (`120_000ms`) so slow mobile-money USSD PIN
   *    entry (Waafi / eDahab / Premier Wallet) is never aborted mid-session.
   *  - Automatic HTTP retries MUST be `0` (`maxRetries: 0`) — never send a duplicate `/gateway/`
   *    charge while a USSD session may still be active on the customer's handset.
   *  - Non-2xx, malformed, or unrecognized responses return `status: 'UNCERTAIN'` so callers
   *    verify via `verify.php` instead of falsely marking the transaction `FAILED`.
   */
  async chargeWallet(params: {
    account: string;
    gateway: 'waafi' | 'edahab' | 'pbwallet';
    referenceId?: string;
    paymentCode?: string;
    amountMinor: number;
    currency: string;
  }): Promise<SifaloWalletChargeResult> {
    if (params.currency.toUpperCase() !== 'USD') {
      throw AppError.badRequest(
        'SSoma Sifalo Pay wallet settlement currently supports USD only.',
        'UNSUPPORTED_CURRENCY',
      );
    }

    const referenceId = (params.referenceId || params.paymentCode || '').trim();
    if (!referenceId) {
      throw AppError.badRequest('Transaction reference is required for Sifalo e-Wallet charge');
    }

    const normalizedAccount = this.normalizeWalletAccount(params.account, params.gateway);
    const webhookUrl = this.resolvePublicWebhookUrl();
    const amountStr = fromMinor(params.amountMinor, 2);

    const res = await this.postJsonWithSafeError<{
      code?: string | number;
      sid?: string;
      response?: string;
      message?: string;
    }>({
      operation: 'wallet_charge',
      url: this.getGatewayUrl(),
      authHeader: this.getBasicAuthHeader(),
      body: {
        account: normalizedAccount,
        gateway: params.gateway,
        amount: amountStr,
        currency: 'USD',
        order_id: referenceId,
        ...(webhookUrl ? { webhook_url: webhookUrl } : {}),
      },
      requestMeta: {
        orderId: referenceId,
        gateway: params.gateway,
        amount: amountStr,
        currency: 'USD',
        maskedAccount: maskSifaloAccount(normalizedAccount),
      },
      timeoutMs: 120_000,
      maxRetries: 0,
    });

    // Never treat non-2xx HTTP responses or non-JSON payloads as a confirmed customer failure!
    if (!res.ok || !res.body || typeof res.body !== 'object') {
      return {
        status: 'UNCERTAIN',
        code: `HTTP_${res.status}`,
        responseMessage:
          'Uncertain response from Sifalo Pay gateway; verifying transaction status with Sifalo Pay.',
        httpStatus: res.status,
        durationMs: res.durationMs,
        sanitizedProvider: res.sanitizedProvider,
      };
    }

    const codeStr = String(res.body.code ?? '').trim();
    const sid = typeof res.body.sid === 'string' && res.body.sid.trim() ? res.body.sid.trim() : undefined;
    const rawMsg =
      (typeof res.body.response === 'string' ? res.body.response.trim() : '') ||
      (typeof res.body.message === 'string' ? res.body.message.trim() : '');
    const responseMessage = scrubSensitiveMessage(rawMsg) || 'Sifalo wallet charge processed.';

    if (codeStr === '0') {
      logger.error(
        { environment: this.environment, httpStatus: res.status },
        'Sifalo Pay wallet charge auth failed (code 0)',
      );
      throw AppError.serviceUnavailable(
        'Sifalo Pay merchant authentication failed. Verify SIFALO_API_USER, SIFALO_API_KEY, and SIFALO_ENV.',
        'SIFALO_AUTH_ERROR',
      );
    }

    if (codeStr === '404') {
      throw AppError.badRequest(
        responseMessage || 'Invalid Sifalo e-Wallet request parameters.',
        'SIFALO_VALIDATION_ERROR',
      );
    }

    if (codeStr === '601') {
      return {
        status: 'PAID',
        code: '601',
        sid,
        responseMessage,
        httpStatus: res.status,
        durationMs: res.durationMs,
        sanitizedProvider: res.sanitizedProvider,
      };
    }

    if (codeStr === '603') {
      return {
        status: 'PROCESSING',
        code: '603',
        sid,
        responseMessage,
        httpStatus: res.status,
        durationMs: res.durationMs,
        sanitizedProvider: res.sanitizedProvider,
      };
    }

    if (codeStr === '604') {
      return {
        status: 'FAILED',
        code: '604',
        sid,
        responseMessage:
          rawMsg && rawMsg !== ':'
            ? responseMessage
            : 'Insufficient wallet balance on the paying account (code 604).',
        httpStatus: res.status,
        durationMs: res.durationMs,
        sanitizedProvider: res.sanitizedProvider,
      };
    }

    if (codeStr === '600') {
      return {
        status: 'FAILED',
        code: '600',
        sid,
        responseMessage,
        httpStatus: res.status,
        durationMs: res.durationMs,
        sanitizedProvider: res.sanitizedProvider,
      };
    }

    // Any missing or undocumented response code is UNCERTAIN — verify via verify.php first!
    return {
      status: 'UNCERTAIN',
      code: codeStr || 'UNKNOWN',
      sid,
      responseMessage,
      httpStatus: res.status,
      durationMs: res.durationMs,
      sanitizedProvider: res.sanitizedProvider,
    };
  }

  /**
   * Server-side Sifalo Pay verification (`POST /gateway/verify.php`).
   * Per official docs, verify.php does NOT use HTTP Basic Auth.
   * Always prefers `sid`; falls back to `order_id` only if `sid` is unavailable.
   */
  async verifyTransaction(params: { sid?: string; orderId?: string }): Promise<SifaloVerifyResult> {
    const cleanSid = params.sid?.trim();
    const cleanOrderId = params.orderId?.trim();
    if (!cleanSid && !cleanOrderId) {
      throw AppError.badRequest(
        'A valid Sifalo Pay session ID (sid) or order_id is required for verification.',
        'MISSING_SIFALO_REFERENCE',
      );
    }

    const res = await this.postJsonWithSafeError<{
      sid?: string;
      order_id?: string;
      account?: string;
      payment_type?: string;
      amount?: string | number;
      currency?: string;
      response?: string;
      status?: string;
      code?: string | number;
      message?: string;
    }>({
      operation: 'verify',
      url: this.getVerifyUrl(),
      body: cleanSid ? { sid: cleanSid } : { order_id: cleanOrderId },
      requestMeta: {
        ...(cleanSid ? { sid: cleanSid } : {}),
        ...(cleanOrderId ? { orderId: cleanOrderId } : {}),
      },
      timeoutMs: 15_000,
      maxRetries: 1,
    });

    if (!res.ok || !res.body || typeof res.body !== 'object') {
      throw AppError.serviceUnavailable(
        'Unable to reach Sifalo Pay verification endpoint.',
        'SIFALO_VERIFY_UNAVAILABLE',
      );
    }

    const rawStatus = String(res.body.status ?? '').trim().toLowerCase();
    const rawCodeStr =
      res.body.code !== undefined && res.body.code !== null ? String(res.body.code).trim() : '';
    const codeNum = rawCodeStr ? Number(rawCodeStr) : 0;
    const rawBodySid =
      res.body.sid !== null && res.body.sid !== undefined ? String(res.body.sid).trim() : '';
    const sid = rawBodySid || (cleanSid ?? '');
    const responseMessage =
      scrubSensitiveMessage(
        String(res.body.response ?? res.body.message ?? '').trim(),
      ) || 'Verification response received';

    // When verify.php is queried by `order_id` before Hosted Checkout is submitted
    // or before a mobile USSD push commits a SID, Sifalo returns:
    // `{ sid: null, amount: null, response: "order_id not found", status: "failed", code: 600 }`.
    // That is NOT a payment decline — no transaction record exists at Sifalo yet!
    const isReferenceNotRecordedYet =
      /order_id\s+not\s+found|sid\s+not\s+found|transaction\s+not\s+found/i.test(responseMessage) ||
      (!rawBodySid &&
        !cleanSid &&
        (res.body.amount === null || res.body.amount === undefined) &&
        codeNum === 600);

    let mapped: SifaloVerifyResult['status'] = 'PENDING';
    let uncertainVerify = false;

    if (rawStatus === 'success' && codeNum === 601) {
      mapped = 'PAID';
    } else if (rawStatus === 'refunded' || codeNum === 605) {
      mapped = 'REFUNDED';
    } else if (rawStatus === 'pending' || codeNum === 603) {
      mapped = 'PROCESSING';
    } else if (isReferenceNotRecordedYet) {
      mapped = 'PENDING';
    } else if (
      (rawStatus === 'failed' && (codeNum === 600 || codeNum === 604)) ||
      codeNum === 604 ||
      (codeNum === 600 && rawStatus !== 'success' && rawStatus !== 'pending')
    ) {
      mapped = 'FAILED';
    } else {
      // Never mark FAILED on ambiguous or partially missing verify payloads
      mapped = 'PENDING';
      uncertainVerify = true;
    }

    const sanitizedProvider = sanitizeSifaloProviderBody(res.body, {
      httpOk: res.ok,
      notFoundYet: isReferenceNotRecordedYet,
    });

    return {
      status: mapped,
      ...(isReferenceNotRecordedYet ? { notFoundYet: true } : {}),
      ...(uncertainVerify ? { uncertainVerify: true } : {}),
      rawStatus: rawStatus || 'unknown',
      code: Number.isFinite(codeNum) ? codeNum : 0,
      sid,
      orderId: res.body.order_id ? String(res.body.order_id).trim() : undefined,
      account: res.body.account ? String(res.body.account).trim() : undefined,
      paymentType: res.body.payment_type ? String(res.body.payment_type).trim() : undefined,
      amountMajor:
        res.body.amount !== undefined && res.body.amount !== null
          ? String(res.body.amount).trim()
          : undefined,
      currency: res.body.currency ? String(res.body.currency).trim().toUpperCase() : undefined,
      responseMessage,
      httpStatus: res.status,
      durationMs: res.durationMs,
      sanitizedProvider,
    };
  }

  /**
   * Verifies Business Portal signed webhooks per official docs:
   * - Headers: `X-Sifalo-Timestamp`, `X-Sifalo-Signature` (`v1=<hex>`)
   * - Signing payload: `${timestamp}.${rawBody}` with `HMAC-SHA256` and `SIFALO_WEBHOOK_SECRET`
   * - Replay window: max 300 seconds
   */
  verifyWebhookSignature(params: {
    timestampHeader: string | undefined;
    signatureHeader: string | undefined;
    rawBody: string;
  }): boolean {
    if (!this.isWebhookSecretConfigured) return false;
    const ts = params.timestampHeader?.trim();
    const sig = params.signatureHeader?.trim();
    if (!ts || !sig || !/^\d+$/.test(ts)) return false;

    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - Number(ts)) > 300) {
      return false;
    }

    const expected = `v1=${hmacSha256Hex(env.SIFALO_WEBHOOK_SECRET, `${ts}.${params.rawBody}`)}`;
    return timingSafeEqualStr(expected, sig);
  }
}

export const sifaloClient = new SifaloClient();
