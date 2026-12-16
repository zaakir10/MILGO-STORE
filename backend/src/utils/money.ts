import { AppError } from './errors.js';

/**
 * Money is stored strictly as integer minor units (USD cents by default, 2 decimal places).
 * GG Soma Partner API, EVC Plus (Somalia USD mobile money), and Binance Pay / USDT
 * all settle in USD, avoiding floating-point precision errors and cross-currency drift.
 */
export interface Money {
  /** Amount in integer minor units (e.g. 1500 USD = $15.00). */
  amount: number;
  currency: string;
}

export const DEFAULT_CURRENCY = 'USD';
export const SOMA_CURRENCY = DEFAULT_CURRENCY;

/** Convert a decimal string/number ("15.50" or 15.5) to integer minor units (1550). */
export function toMinor(major: number | string, decimals = 2): number {
  const raw = String(major).trim();
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw AppError.badRequest(`Invalid monetary amount: ${raw}`, 'INVALID_AMOUNT');
  }
  const isNegative = raw.startsWith('-');
  const unsigned = isNegative ? raw.slice(1) : raw;
  const [intPart = '0', fracPart = ''] = unsigned.split('.');
  const paddedFrac = (fracPart + '0'.repeat(decimals + 1)).slice(0, decimals + 1);
  const mainFrac = paddedFrac.slice(0, decimals);
  const roundDigit = Number(paddedFrac[decimals] ?? '0');

  let value =
    BigInt(intPart || '0') * 10n ** BigInt(decimals) + BigInt(mainFrac || '0');
  if (roundDigit >= 5) {
    value += 1n;
  }
  const signed = isNegative ? -value : value;
  const num = Number(signed);
  if (!Number.isSafeInteger(num)) {
    throw AppError.badRequest('Monetary amount exceeds safe integer bounds', 'AMOUNT_OVERFLOW');
  }
  return num;
}

/** Convert integer minor units back to a fixed decimal major string ("15.50"). */
export function fromMinor(minor: number, decimals = 2): string {
  if (!Number.isFinite(minor)) return '0.00';
  const sign = minor < 0 ? '-' : '';
  const abs = Math.round(Math.abs(minor));
  const factor = 10 ** decimals;
  const whole = Math.floor(abs / factor);
  const frac = String(abs % factor).padStart(decimals, '0');
  return decimals > 0 ? `${sign}${whole}.${frac}` : `${sign}${whole}`;
}

/** Format money for display, e.g. { amount: 1550, currency: 'USD' } -> "$15.50". */
export function formatMoney(money: Money, decimals = 2): string {
  if (money.currency === 'USD') {
    return `$${fromMinor(money.amount, decimals)}`;
  }
  return `${money.currency} ${fromMinor(money.amount, decimals)}`;
}
