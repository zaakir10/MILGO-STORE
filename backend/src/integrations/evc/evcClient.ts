import { env, readiness } from '../../config/env.js';
import { requestPath } from '../http-client.js';
import { hmacSha256Hex, timingSafeEqualStr } from '../../utils/security.js';
import { fromMinor } from '../../utils/money.js';
import { AppError } from '../../utils/errors.js';

/**
 * EVC Plus Payment Integration (Somalia Mobile Money — USD).
 *
 * Supports two explicit operating modes:
 *  1. `GATEWAY`: Official EVC / WaafiPay-compatible merchant API when
 *     `EVC_MODE=GATEWAY` and `EVC_MERCHANT_ID`, `EVC_API_KEY`, `EVC_BASE_URL` are provided.
 *  2. `MANUAL_REVIEW`: Safe, controlled fallback when official gateway API credentials
 *     are not configured — never pretends to perform automated verification.
 */

export interface EvcGatewayInitiateInput {
  paymentCode: string;
  orderCode: string;
  amountMinor: number;
  currency: string;
  payerPhone: string;
}

export interface EvcGatewayResult {
  status: 'COMPLETED' | 'PENDING' | 'FAILED';
  providerReference?: string;
  message: string;
}

export class EvcClient {
  private customFetch?: typeof fetch;

  setFetchOverride(fn: typeof fetch | undefined): void {
    if (env.NODE_ENV !== 'test') {
      throw new Error('setFetchOverride is only allowed in NODE_ENV=test');
    }
    this.customFetch = fn;
  }

  get isGatewayConfigured(): boolean {
    return readiness.evc();
  }

  normalizeSomaliPhone(phone: string): string {
    const digits = phone.replace(/[^\d]/g, '');
    if (digits.startsWith('252') && digits.length >= 11 && digits.length <= 12) {
      return digits;
    }
    if (digits.startsWith('0') && digits.length === 10) {
      return `252${digits.slice(1)}`;
    }
    if (digits.length === 9 && /^[67]/.test(digits)) {
      return `252${digits}`;
    }
    throw AppError.badRequest(
      'Invalid EVC Plus phone number. Use a valid Somali mobile format (e.g. +25261XXXXXXX or 061XXXXXXX).',
      'INVALID_EVC_PHONE',
    );
  }

  buildManualInstructions(params: {
    paymentCode: string;
    amountMinor: number;
    displayTemplate: string;
  }) {
    const majorUsd = fromMinor(params.amountMinor, 2);
    const dialString = params.displayTemplate.replace('AMOUNT', majorUsd);
    return {
      mode: 'MANUAL_REVIEW' as const,
      ussdDial: dialString,
      amountUsd: majorUsd,
      paymentReference: params.paymentCode,
      steps: [
        `Dial ${dialString} from your EVC Plus mobile line to send exactly $${majorUsd} USD.`,
        'Wait for the official EVC Plus SMS confirmation containing your transaction ID / reference.',
        `Submit your sender phone number and the EVC transaction reference below (quoting ${params.paymentCode}).`,
        'An SSoma administrator will verify the receipt before releasing your digital delivery.',
      ],
    };
  }

  async initiateGatewayPayment(input: EvcGatewayInitiateInput): Promise<EvcGatewayResult> {
    if (!this.isGatewayConfigured) {
      throw AppError.serviceUnavailable(
        'EVC Plus automated gateway is not configured; use manual verification mode.',
        'EVC_GATEWAY_UNCONFIGURED',
      );
    }

    const normalizedPhone = this.normalizeSomaliPhone(input.payerPhone);
    const res = await requestPath<{
      status?: string;
      responseCode?: string;
      transactionId?: string;
      referenceId?: string;
      responseMsg?: string;
      message?: string;
    }>({
      baseUrl: env.EVC_BASE_URL,
      path: '/payments/initiate',
      method: 'POST',
      authHeader: `Bearer ${env.EVC_API_KEY}`,
      headers: {
        'X-Merchant-Id': env.EVC_MERCHANT_ID,
        ...(env.EVC_API_USER_ID ? { 'X-Api-User-Id': env.EVC_API_USER_ID } : {}),
      },
      body: {
        merchantId: env.EVC_MERCHANT_ID,
        referenceId: input.paymentCode,
        invoiceId: input.orderCode,
        accountNo: normalizedPhone,
        amount: fromMinor(input.amountMinor, 2),
        currency: input.currency,
        description: `SSoma Order ${input.orderCode}`,
      },
      maxRetries: 1,
      fetch: this.customFetch,
    });

    if (!res.ok) {
      return {
        status: 'FAILED',
        message: res.body?.message ?? res.body?.responseMsg ?? 'EVC Plus payment initiation declined',
      };
    }

    const statusUpper = String(res.body?.status ?? res.body?.responseCode ?? '').toUpperCase();
    const providerReference = res.body?.transactionId ?? res.body?.referenceId;
    if (statusUpper === 'APPROVED' || statusUpper === 'COMPLETED' || statusUpper === '2001') {
      return {
        status: 'COMPLETED',
        providerReference,
        message: 'EVC Plus payment approved',
      };
    }

    if (statusUpper === 'PENDING') {
      return {
        status: 'PENDING',
        providerReference,
        message: 'Check your mobile phone for the EVC Plus PIN prompt',
      };
    }

    return {
      status: 'FAILED',
      providerReference,
      message: res.body?.responseMsg ?? res.body?.message ?? 'EVC Plus payment was not approved',
    };
  }

  async verifyGatewayTransaction(paymentCode: string): Promise<{
    verified: boolean;
    amountMinor?: number;
    currency?: string;
    providerReference?: string;
  }> {
    if (!this.isGatewayConfigured) {
      return { verified: false };
    }
    const res = await requestPath<{
      status?: string;
      amount?: string | number;
      currency?: string;
      transactionId?: string;
    }>({
      baseUrl: env.EVC_BASE_URL,
      path: `/payments/status/${encodeURIComponent(paymentCode)}`,
      method: 'GET',
      authHeader: `Bearer ${env.EVC_API_KEY}`,
      headers: { 'X-Merchant-Id': env.EVC_MERCHANT_ID },
      maxRetries: 1,
      fetch: this.customFetch,
    });
    if (!res.ok || !res.body) return { verified: false };
    const st = String(res.body.status ?? '').toUpperCase();
    if (st !== 'COMPLETED' && st !== 'APPROVED') return { verified: false };
    const amountNum = Number(res.body.amount ?? 0);
    return {
      verified: true,
      amountMinor: Math.round(amountNum * 100),
      currency: res.body.currency ?? 'USD',
      providerReference: res.body.transactionId,
    };
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string | undefined): boolean {
    if (!env.EVC_WEBHOOK_SECRET || !signatureHeader) return false;
    const expected = hmacSha256Hex(env.EVC_WEBHOOK_SECRET, rawBody);
    return timingSafeEqualStr(expected, signatureHeader.trim());
  }
}

export const evcClient = new EvcClient();
