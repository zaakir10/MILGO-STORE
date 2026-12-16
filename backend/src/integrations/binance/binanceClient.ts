import { randomBytes } from 'node:crypto';
import { env, readiness } from '../../config/env.js';
import { requestPath } from '../http-client.js';
import { hmacSha512UpperHex, timingSafeEqualStr } from '../../utils/security.js';
import { fromMinor, toMinor } from '../../utils/money.js';
import { AppError } from '../../utils/errors.js';

/**
 * Binance Payment Integration.
 *
 * Explicitly separates and never conflates:
 *  1. `BINANCE_PAY`: Official Binance Pay Merchant OpenAPI v2 (`/binancepay/openapi/v2/order`)
 *     signed with `BinancePay-Timestamp`, `BinancePay-Nonce`, `BinancePay-Certificate-SN`,
 *     and `BinancePay-Signature` (HMAC-SHA512).
 *  2. `USDT_WALLET`: Explicit on-chain USDT transfer verification checking network
 *     (`TRC20` | `BEP20` | `ERC20`), official USDT contract, recipient address,
 *     confirmation status, and exact amount.
 */

export type UsdtNetwork = 'TRC20' | 'BEP20' | 'ERC20';

export const OFFICIAL_USDT_CONTRACTS: Record<
  UsdtNetwork,
  { contract: string; decimals: number; txHashRegex: RegExp }
> = {
  TRC20: {
    contract: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
    decimals: 6,
    txHashRegex: /^[0-9a-fA-F]{64}$/,
  },
  BEP20: {
    contract: '0x55d398326f99059ff775485246999027b3197955',
    decimals: 18,
    txHashRegex: /^0x[0-9a-fA-F]{64}$/,
  },
  ERC20: {
    contract: '0xdac17f958d2ee523a2206206994597c13d831ec7',
    decimals: 6,
    txHashRegex: /^0x[0-9a-fA-F]{64}$/,
  },
};

export interface BinancePayCreateResult {
  prepayId: string;
  checkoutUrl: string;
  qrcodeLink?: string;
}

export interface OnChainUsdtVerificationResult {
  verified: boolean;
  reason?: string;
  txHash: string;
  network: UsdtNetwork;
  recipient?: string;
  amountMinor?: number;
}

export class BinanceClient {
  private customFetch?: typeof fetch;

  setFetchOverride(fn: typeof fetch | undefined): void {
    if (env.NODE_ENV !== 'test') {
      throw new Error('setFetchOverride is only allowed in NODE_ENV=test');
    }
    this.customFetch = fn;
  }

  get isBinancePayConfigured(): boolean {
    return readiness.binancePay();
  }

  get isUsdtRpcConfigured(): boolean {
    return readiness.binanceUsdt();
  }

  private generateNonce(): string {
    return randomBytes(16).toString('hex');
  }

  private buildBinancePayHeaders(rawBody: string): Record<string, string> {
    const timestamp = String(Date.now());
    const nonce = this.generateNonce();
    const apiKey = env.BINANCE_PAY_API_KEY || env.BINANCE_PAY_CLIENT_ID;
    const payloadToSign = `${timestamp}\n${nonce}\n${rawBody}\n`;
    const signature = hmacSha512UpperHex(env.BINANCE_PAY_SECRET_KEY, payloadToSign);

    return {
      'BinancePay-Timestamp': timestamp,
      'BinancePay-Nonce': nonce,
      'BinancePay-Certificate-SN': apiKey,
      'BinancePay-Signature': signature,
    };
  }

  // --- Mode A: Official Binance Pay Merchant API ----------------------------

  async createBinancePayOrder(params: {
    merchantTradeNo: string;
    amountMinor: number;
    productName: string;
    orderCode: string;
  }): Promise<BinancePayCreateResult> {
    if (!this.isBinancePayConfigured) {
      throw AppError.serviceUnavailable(
        'Binance Pay Merchant API credentials are not configured',
        'BINANCE_PAY_UNCONFIGURED',
      );
    }

    const bodyObj = {
      env: { terminalType: 'WEB' },
      merchantTradeNo: params.merchantTradeNo,
      orderAmount: fromMinor(params.amountMinor, 2),
      currency: 'USDT',
      goods: {
        goodsType: '02', // Virtual Goods
        goodsCategory: 'Z000',
        referenceGoodsId: params.orderCode,
        goodsName: params.productName.slice(0, 128),
      },
      returnUrl: `${env.FRONTEND_URL}/dashboard/orders/${encodeURIComponent(params.orderCode)}`,
      cancelUrl: `${env.FRONTEND_URL}/checkout?order=${encodeURIComponent(params.orderCode)}`,
    };

    const rawBody = JSON.stringify(bodyObj);
    const res = await requestPath<{
      status?: string;
      code?: string;
      errorMessage?: string;
      data?: {
        prepayId?: string;
        checkoutUrl?: string;
        universalUrl?: string;
        qrcodeLink?: string;
      };
    }>({
      baseUrl: env.BINANCE_PAY_BASE_URL,
      path: '/binancepay/openapi/v2/order',
      method: 'POST',
      headers: this.buildBinancePayHeaders(rawBody),
      body: rawBody,
      maxRetries: 1,
      fetch: this.customFetch,
    });

    if (!res.ok || res.body?.status !== 'SUCCESS' || !res.body?.data?.prepayId) {
      throw AppError.serviceUnavailable(
        `Binance Pay order creation failed: ${res.body?.errorMessage ?? 'Upstream rejection'}`,
        'BINANCE_PAY_ERROR',
      );
    }

    return {
      prepayId: res.body.data.prepayId,
      checkoutUrl: res.body.data.checkoutUrl ?? res.body.data.universalUrl ?? '',
      qrcodeLink: res.body.data.qrcodeLink,
    };
  }

  async queryBinancePayOrder(merchantTradeNo: string): Promise<{
    paid: boolean;
    transactionId?: string;
    amountMinor?: number;
    currency?: string;
  }> {
    if (!this.isBinancePayConfigured) return { paid: false };

    const rawBody = JSON.stringify({ merchantTradeNo });
    const res = await requestPath<{
      status?: string;
      data?: {
        status?: string;
        merchantTradeNo?: string;
        transactionId?: string;
        orderAmount?: string;
        currency?: string;
      };
    }>({
      baseUrl: env.BINANCE_PAY_BASE_URL,
      path: '/binancepay/openapi/v2/order/query',
      method: 'POST',
      headers: this.buildBinancePayHeaders(rawBody),
      body: rawBody,
      maxRetries: 1,
      fetch: this.customFetch,
    });

    if (
      !res.ok ||
      res.body?.status !== 'SUCCESS' ||
      res.body?.data?.status !== 'PAID' ||
      res.body?.data?.merchantTradeNo !== merchantTradeNo
    ) {
      return { paid: false };
    }

    return {
      paid: true,
      transactionId: res.body.data.transactionId,
      amountMinor: toMinor(res.body.data.orderAmount ?? '0', 2),
      currency: res.body.data.currency ?? 'USDT',
    };
  }

  verifyBinancePayWebhook(params: {
    timestamp: string | undefined;
    nonce: string | undefined;
    signature: string | undefined;
    rawBody: string;
  }): boolean {
    const secret = env.BINANCE_PAY_WEBHOOK_SECRET || env.BINANCE_PAY_SECRET_KEY;
    if (!secret || !params.timestamp || !params.nonce || !params.signature) {
      return false;
    }
    const tsMs = Number(params.timestamp);
    if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60_000) {
      return false;
    }
    const payload = `${params.timestamp}\n${params.nonce}\n${params.rawBody}\n`;
    const expected = hmacSha512UpperHex(secret, payload);
    return timingSafeEqualStr(expected, params.signature.trim().toUpperCase());
  }

  // --- Mode B: Explicit On-Chain USDT Wallet Verification -------------------

  validateTxHashFormat(txHash: string, network: UsdtNetwork): string {
    const clean = txHash.trim();
    const spec = OFFICIAL_USDT_CONTRACTS[network];
    if (!spec || !spec.txHashRegex.test(clean)) {
      throw AppError.badRequest(
        `Invalid ${network} transaction hash format.`,
        'INVALID_TX_HASH_FORMAT',
      );
    }
    return network === 'TRC20' ? clean.toLowerCase() : clean.toLowerCase();
  }

  /**
   * Verifies an on-chain USDT transfer against the configured indexer/RPC endpoint.
   * Checks: confirmed status, official USDT token contract on `network`, recipient wallet,
   * and exact transferred amount >= `expectedAmountMinor`.
   */
  async verifyOnChainUsdtTransfer(params: {
    txHash: string;
    network: UsdtNetwork;
    expectedRecipient: string;
    expectedAmountMinor: number;
  }): Promise<OnChainUsdtVerificationResult> {
    const normalizedHash = this.validateTxHashFormat(params.txHash, params.network);
    const spec = OFFICIAL_USDT_CONTRACTS[params.network];

    if (!this.isUsdtRpcConfigured) {
      return {
        verified: false,
        reason: 'Automated blockchain RPC verifier is not configured; queued for admin explorer review.',
        txHash: normalizedHash,
        network: params.network,
      };
    }

    const res = await requestPath<{
      confirmed?: boolean;
      success?: boolean;
      tokenContract?: string;
      to?: string;
      recipient?: string;
      amountRaw?: string;
      amountDecimal?: string;
    }>({
      baseUrl: env.BINANCE_RPC_URL,
      path: `/tx/${params.network.toLowerCase()}/${encodeURIComponent(normalizedHash)}`,
      method: 'GET',
      headers: env.BINANCE_EXPLORER_API_KEY
        ? { 'X-API-Key': env.BINANCE_EXPLORER_API_KEY }
        : undefined,
      maxRetries: 1,
      fetch: this.customFetch,
    });

    if (!res.ok || !res.body) {
      return {
        verified: false,
        reason: 'Transaction not found or not yet indexed on network',
        txHash: normalizedHash,
        network: params.network,
      };
    }

    if (!res.body.confirmed || res.body.success === false) {
      return {
        verified: false,
        reason: 'Transaction is unconfirmed or failed on-chain',
        txHash: normalizedHash,
        network: params.network,
      };
    }

    const actualContract = (res.body.tokenContract ?? '').trim();
    const contractMatches =
      params.network === 'TRC20'
        ? actualContract === spec.contract
        : actualContract.toLowerCase() === spec.contract.toLowerCase();

    if (!contractMatches) {
      return {
        verified: false,
        reason: `Token contract mismatch (expected official ${params.network} USDT)`,
        txHash: normalizedHash,
        network: params.network,
      };
    }

    const actualRecipient = (res.body.to ?? res.body.recipient ?? '').trim();
    const recipientMatches =
      params.network === 'TRC20'
        ? actualRecipient === params.expectedRecipient.trim()
        : actualRecipient.toLowerCase() === params.expectedRecipient.trim().toLowerCase();

    if (!recipientMatches) {
      return {
        verified: false,
        reason: 'Transaction recipient does not match SSoma treasury wallet',
        txHash: normalizedHash,
        network: params.network,
      };
    }

    let transferredMinor = 0;
    if (res.body.amountDecimal !== undefined) {
      transferredMinor = toMinor(res.body.amountDecimal, 2);
    } else if (res.body.amountRaw !== undefined) {
      const rawUnits = BigInt(res.body.amountRaw);
      // Convert from token decimals (6 or 18) to 2-decimal USD cents
      const divisor = 10n ** BigInt(spec.decimals - 2);
      transferredMinor = Number(rawUnits / divisor);
    }

    if (transferredMinor < params.expectedAmountMinor) {
      return {
        verified: false,
        reason: `Insufficient transferred amount (received ${fromMinor(transferredMinor)} USDT, required ${fromMinor(params.expectedAmountMinor)} USDT)`,
        txHash: normalizedHash,
        network: params.network,
        recipient: actualRecipient,
        amountMinor: transferredMinor,
      };
    }

    return {
      verified: true,
      txHash: normalizedHash,
      network: params.network,
      recipient: actualRecipient,
      amountMinor: transferredMinor,
    };
  }
}

export const binanceClient = new BinanceClient();
