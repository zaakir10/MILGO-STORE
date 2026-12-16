'use client';

import React from 'react';
import Link from 'next/link';
import { Check, CreditCard, Lock, PlusCircle, ShieldCheck, Smartphone, Wallet } from 'lucide-react';
import type { PaymentMethodId, SifaloChannelInfo } from '@/lib/api';
import { formatUsd } from '@/lib/format';

export type SifaloGatewayId = 'checkout' | 'waafi' | 'edahab' | 'pbwallet';

export const FALLBACK_SIFALO_CHANNEL_MAP: Record<string, SifaloChannelInfo> = {
  WAAFI: {
    code: 'WAAFI',
    gateway: 'waafi',
    name: 'Waafi',
    description: 'EVC Plus, ZAAD & SAHAL direct wallet push',
    requiresAccount: true,
    accountLabel: 'Waafi Phone Number (EVC / ZAAD / SAHAL)',
    accountPlaceholder: 'e.g. 25261XXXXXXX or 061XXXXXXX',
  },
  EDAHAB: {
    code: 'EDAHAB',
    gateway: 'edahab',
    name: 'eDahab',
    description: 'Somtel eDahab mobile money wallet push',
    requiresAccount: true,
    accountLabel: 'eDahab Phone Number',
    accountPlaceholder: 'e.g. 25262XXXXXXX or 062XXXXXXX',
  },
  PBWALLET: {
    code: 'PBWALLET',
    gateway: 'pbwallet',
    name: 'Premier Wallet',
    description: 'Premier Bank USD wallet direct push',
    requiresAccount: true,
    accountLabel: 'Premier Wallet Account Number',
    accountPlaceholder: 'Enter your Premier Wallet ID',
  },
  CARD: {
    code: 'CARD',
    gateway: 'checkout',
    name: 'Visa / Mastercard',
    description: 'Secure hosted card & multi-wallet checkout',
    requiresAccount: false,
  },
};

export function resolveSifaloChannelsFromConfig(config?: {
  channels?: string[];
  channelCatalog?: SifaloChannelInfo[];
}): SifaloChannelInfo[] {
  if (config?.channelCatalog && config.channelCatalog.length > 0) {
    return config.channelCatalog;
  }
  const rawCodes = config?.channels?.length ? config.channels : [];
  const mapped: SifaloChannelInfo[] = [];
  for (const raw of rawCodes) {
    const key = String(raw).trim().toUpperCase();
    const item = FALLBACK_SIFALO_CHANNEL_MAP[key];
    if (item && !mapped.some((m) => m.code === item.code)) {
      mapped.push(item);
    }
  }
  return mapped;
}

export function getSelectedPaymentDisplayName(
  method: PaymentMethodId,
  sifaloGateway: SifaloGatewayId,
  sifaloChannels: SifaloChannelInfo[],
): string {
  if (method === 'WALLET') return 'SSoma Wallet';
  if (method === 'BINANCE') return 'Binance';
  if (method === 'EVC_PLUS') return 'Manual EVC';
  const match = sifaloChannels.find((ch) => ch.gateway === sifaloGateway);
  if (match) return match.name;
  const fallback = Object.values(FALLBACK_SIFALO_CHANNEL_MAP).find(
    (ch) => ch.gateway === sifaloGateway,
  );
  return fallback?.name ?? 'Card Checkout';
}

function BinanceBrandIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12 2.25 7.42 6.83l1.7 1.7L12 5.65l2.88 2.88 1.7-1.7L12 2.25Zm-7.17 7.17L3.13 11.12 4.83 12.82l1.7-1.7-1.7-1.7Zm14.34 0-1.7 1.7 1.7 1.7 1.7-1.7-1.7-1.7ZM12 8.75 8.75 12 12 15.25 15.25 12 12 8.75ZM9.12 15.47l-1.7 1.7L12 21.75l4.58-4.58-1.7-1.7L12 18.35l-2.88-2.88Z" />
    </svg>
  );
}

function SifaloChannelIcon({ code }: { code: string }) {
  const upper = code.toUpperCase();
  if (upper === 'CARD') {
    return (
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/20 dark:text-[#A5B4FC]">
        <CreditCard className="h-5 w-5" />
      </span>
    );
  }
  if (upper === 'PBWALLET') {
    return (
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300">
        <Wallet className="h-5 w-5" />
      </span>
    );
  }
  if (upper === 'EDAHAB') {
    return (
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
        <Smartphone className="h-5 w-5" />
      </span>
    );
  }
  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300">
      <Smartphone className="h-5 w-5" />
    </span>
  );
}

interface CheckoutPaymentSelectorProps {
  enabledMethods: PaymentMethodId[];
  sifaloChannels: SifaloChannelInfo[];
  sifaloConfigured: boolean;
  binanceMode: 'BINANCE_PAY' | 'USDT_WALLET';
  usdtNetwork: 'TRC20' | 'BEP20' | 'ERC20';
  selectedMethod: PaymentMethodId;
  selectedSifaloGateway: SifaloGatewayId;
  payerPhone: string;
  disabled: boolean;
  submitting: boolean;
  onSelectOption: (method: PaymentMethodId, sifaloGateway?: SifaloGatewayId) => void;
  onPayerPhoneChange: (val: string) => void;
  onContinue: () => void;
  walletOption?: {
    availableBalanceMinor: number;
    totalAmountMinor: number;
    isFrozen?: boolean;
    loading?: boolean;
    topUpHref?: string;
  };
}

export function CheckoutPaymentSelector({
  enabledMethods,
  sifaloChannels,
  sifaloConfigured,
  binanceMode,
  usdtNetwork,
  selectedMethod,
  selectedSifaloGateway,
  payerPhone,
  disabled,
  submitting,
  onSelectOption,
  onPayerPhoneChange,
  onContinue,
  walletOption,
}: CheckoutPaymentSelectorProps) {
  const showWallet = Boolean(walletOption);
  const showSifaloChannels = enabledMethods.includes('SIFALO_PAY') && sifaloChannels.length > 0;
  const showBinance = enabledMethods.includes('BINANCE');
  const showManualEvc = enabledMethods.includes('EVC_PLUS');

  const walletInsufficient =
    Boolean(walletOption) &&
    !walletOption!.loading &&
    walletOption!.availableBalanceMinor < walletOption!.totalAmountMinor;
  const walletBlocked =
    selectedMethod === 'WALLET' &&
    Boolean(walletOption && (walletOption.loading || walletOption.isFrozen || walletInsufficient));

  const activeSifaloChannel =
    selectedMethod === 'SIFALO_PAY'
      ? sifaloChannels.find((ch) => ch.gateway === selectedSifaloGateway) ?? null
      : null;

  const selectedLabel = getSelectedPaymentDisplayName(
    selectedMethod,
    selectedSifaloGateway,
    sifaloChannels,
  );

  const cardBase =
    'group relative flex w-full items-start gap-3.5 rounded-xl border p-4 text-left transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]/35 disabled:cursor-not-allowed disabled:opacity-65';
  const cardSelected =
    'border-[#4F46E5] bg-[#EEF2FF]/75 ring-1 ring-[#4F46E5]/25 dark:border-[#818CF8] dark:bg-[#4F46E5]/15 dark:ring-[#818CF8]/30';
  const cardIdle =
    'border-[#E2E8F0] bg-white hover:border-[#CBD5E1] hover:bg-[#F8FAFC] dark:border-[#273449] dark:bg-[#0B1120] dark:hover:border-[#3B4C6B] dark:hover:bg-[#131C31]';

  return (
    <div className="space-y-5">
      {/* 0. Internal SSoma Customer Wallet */}
      {showWallet && walletOption && (
        <section aria-label="Pay with Wallet">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              Pay with Wallet
            </h3>
            <Link
              href={walletOption.topUpHref || '/dashboard/wallet?topup=1'}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
            >
              <PlusCircle className="h-3 w-3" />
              Top Up Wallet
            </Link>
          </div>
          <button
            type="button"
            disabled={disabled}
            aria-pressed={selectedMethod === 'WALLET'}
            onClick={() => onSelectOption('WALLET')}
            className={`${cardBase} ${selectedMethod === 'WALLET' ? cardSelected : cardIdle}`}
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/20 dark:text-[#818CF8]">
              <Wallet className="h-5 w-5" />
            </span>

            <div className="min-w-0 flex-1 pr-6">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  SSoma Wallet
                </span>
                <span className="rounded-md bg-[#EEF2FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#4F46E5] dark:bg-[#4F46E5]/20 dark:text-[#818CF8]">
                  {walletOption.loading
                    ? 'Loading...'
                    : `Balance: ${formatUsd(walletOption.availableBalanceMinor)}`}
                </span>
                {!walletOption.loading &&
                  (walletOption.isFrozen ? (
                    <span className="rounded-md bg-red-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:text-red-300">
                      Frozen
                    </span>
                  ) : walletInsufficient ? (
                    <span className="rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                      Insufficient balance
                    </span>
                  ) : (
                    <span className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Instant Pay
                    </span>
                  ))}
              </div>
              <p className="mt-0.5 text-xs leading-snug text-[#475569] dark:text-[#94A3B8]">
                Pay directly from your USD wallet balance with zero gateway delay
              </p>
            </div>

            <span
              aria-hidden="true"
              className={`absolute right-3.5 top-4 flex h-4 w-4 items-center justify-center rounded-full border transition-colors ${
                selectedMethod === 'WALLET'
                  ? 'border-[#4F46E5] bg-[#4F46E5] text-white dark:border-[#818CF8] dark:bg-[#818CF8] dark:text-[#0B1120]'
                  : 'border-[#CBD5E1] bg-transparent dark:border-[#334155]'
              }`}
            >
              {selectedMethod === 'WALLET' && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
            </span>
          </button>
        </section>
      )}

      {/* 1. Sifalo Pay Channels (each API channel rendered separately by actual channel name) */}
      {showSifaloChannels && (
        <section aria-label="Mobile Wallets and Cards">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              Instant Wallets &amp; Cards
            </h3>
            {!sifaloConfigured && (
              <span className="text-[11px] font-semibold text-[#D97706] dark:text-amber-300">
                Server setup pending
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {sifaloChannels.map((ch) => {
              const isSelected =
                selectedMethod === 'SIFALO_PAY' && selectedSifaloGateway === ch.gateway;

              return (
                <button
                  key={ch.code}
                  type="button"
                  disabled={disabled}
                  aria-pressed={isSelected}
                  onClick={() => onSelectOption('SIFALO_PAY', ch.gateway)}
                  className={`${cardBase} ${isSelected ? cardSelected : cardIdle}`}
                >
                  <SifaloChannelIcon code={ch.code} />

                  <div className="min-w-0 flex-1 pr-6">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        {ch.name}
                      </span>
                      <span className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/18 dark:text-emerald-300">
                        Instant
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs leading-snug text-[#475569] dark:text-[#94A3B8]">
                      {ch.description}
                    </p>
                  </div>

                  <span
                    aria-hidden="true"
                    className={`absolute right-3.5 top-4 flex h-4 w-4 items-center justify-center rounded-full border transition-colors ${
                      isSelected
                        ? 'border-[#4F46E5] bg-[#4F46E5] text-white dark:border-[#818CF8] dark:bg-[#818CF8] dark:text-[#0B1120]'
                        : 'border-[#CBD5E1] bg-transparent dark:border-[#334155]'
                    }`}
                  >
                    {isSelected && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. Separate Digital / Manual Methods: Binance & Manual EVC */}
      {(showBinance || showManualEvc) && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {showBinance && (
            <section aria-label="Binance Payment Method">
              <h3 className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                Crypto Payment
              </h3>
              <button
                type="button"
                disabled={disabled}
                aria-pressed={selectedMethod === 'BINANCE'}
                onClick={() => onSelectOption('BINANCE')}
                className={`${cardBase} ${selectedMethod === 'BINANCE' ? cardSelected : cardIdle}`}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-500 dark:bg-amber-500/15 dark:text-amber-300">
                  <BinanceBrandIcon className="h-5 w-5" />
                </span>

                <div className="min-w-0 flex-1 pr-6">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Binance
                    </span>
                    <span className="rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-500/18 dark:text-amber-300">
                      {binanceMode === 'BINANCE_PAY' ? 'Binance Pay' : `USDT ${usdtNetwork}`}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs leading-snug text-[#475569] dark:text-[#94A3B8]">
                    {binanceMode === 'BINANCE_PAY'
                      ? 'Official Binance Pay checkout'
                      : `Send USDT on ${usdtNetwork} network`}
                  </p>
                </div>

                <span
                  aria-hidden="true"
                  className={`absolute right-3.5 top-4 flex h-4 w-4 items-center justify-center rounded-full border transition-colors ${
                    selectedMethod === 'BINANCE'
                      ? 'border-[#4F46E5] bg-[#4F46E5] text-white dark:border-[#818CF8] dark:bg-[#818CF8] dark:text-[#0B1120]'
                      : 'border-[#CBD5E1] bg-transparent dark:border-[#334155]'
                  }`}
                >
                  {selectedMethod === 'BINANCE' && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                </span>
              </button>
            </section>
          )}

          {showManualEvc && (
            <section aria-label="Manual EVC Payment Method">
              <h3 className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                Manual EVC Transfer
              </h3>
              <button
                type="button"
                disabled={disabled}
                aria-pressed={selectedMethod === 'EVC_PLUS'}
                onClick={() => onSelectOption('EVC_PLUS')}
                className={`${cardBase} ${selectedMethod === 'EVC_PLUS' ? cardSelected : cardIdle}`}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[#0F172A] dark:bg-white/10 dark:text-[#E2E8F0]">
                  <Smartphone className="h-5 w-5" />
                </span>

                <div className="min-w-0 flex-1 pr-6">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Manual EVC
                    </span>
                    <span className="rounded-md bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-[#475569] dark:bg-white/10 dark:text-[#CBD5E1]">
                      Manual
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs leading-snug text-[#475569] dark:text-[#94A3B8]">
                    Manual USSD payment &amp; SMS reference
                  </p>
                </div>

                <span
                  aria-hidden="true"
                  className={`absolute right-3.5 top-4 flex h-4 w-4 items-center justify-center rounded-full border transition-colors ${
                    selectedMethod === 'EVC_PLUS'
                      ? 'border-[#4F46E5] bg-[#4F46E5] text-white dark:border-[#818CF8] dark:bg-[#818CF8] dark:text-[#0B1120]'
                      : 'border-[#CBD5E1] bg-transparent dark:border-[#334155]'
                  }`}
                >
                  {selectedMethod === 'EVC_PLUS' && (
                    <Check className="h-2.5 w-2.5" strokeWidth={3} />
                  )}
                </span>
              </button>
            </section>
          )}
        </div>
      )}

      {/* 3. Contextual Instructions / Account Input Strictly for Selected Option */}
      {!disabled && (
        <div className="space-y-4 border-t border-[#E2E8F0] pt-4 dark:border-[#273449]">
          {selectedMethod === 'WALLET' && walletOption && (
            <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#273449] dark:bg-[#0B1120]">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[#475569] dark:text-[#94A3B8]">Available Wallet Balance</span>
                <span className="font-bold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                  {walletOption.loading
                    ? 'Checking...'
                    : formatUsd(walletOption.availableBalanceMinor)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[#475569] dark:text-[#94A3B8]">Order Total</span>
                <span className="font-bold tabular-nums text-[#4F46E5] dark:text-[#818CF8]">
                  {formatUsd(walletOption.totalAmountMinor)}
                </span>
              </div>

              {walletOption.isFrozen ? (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                  Your wallet is currently frozen. Please contact support or use another payment method.
                </div>
              ) : walletInsufficient ? (
                <div className="flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300 sm:flex-row sm:items-center sm:justify-between">
                  <p className="font-medium">
                    Insufficient balance. Please top up your wallet to continue.
                  </p>
                  <Link
                    href={walletOption.topUpHref || '/dashboard/wallet?topup=1'}
                    className="ssoma-btn-primary shrink-0 !px-3 !py-1.5 !text-xs"
                  >
                    <PlusCircle className="h-3.5 w-3.5" />
                    Top Up Wallet
                  </Link>
                </div>
              ) : (
                <p className="text-[11.5px] text-[#64748B] dark:text-[#94A3B8]">
                  Confirming this order deducts{' '}
                  <strong className="text-[#0F172A] dark:text-[#E2E8F0]">
                    {formatUsd(walletOption.totalAmountMinor)}
                  </strong>{' '}
                  from your wallet and immediately fulfills your digital product.
                </p>
              )}
            </div>
          )}

          {activeSifaloChannel && (
            <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#273449] dark:bg-[#0B1120]">
              {!sifaloConfigured && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-[#D97706] dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300">
                  Sifalo Pay API credentials are finishing configuration on the server.
                </div>
              )}

              {activeSifaloChannel.requiresAccount ? (
                <div>
                  <label htmlFor="sifaloPhone" className="ssoma-label">
                    {activeSifaloChannel.accountLabel || `${activeSifaloChannel.name} Wallet Number`}
                  </label>
                  <input
                    id="sifaloPhone"
                    type="tel"
                    required
                    value={payerPhone}
                    onChange={(e) => onPayerPhoneChange(e.target.value)}
                    placeholder={activeSifaloChannel.accountPlaceholder || 'Enter wallet number'}
                    className="ssoma-input"
                  />
                  <p className="mt-1.5 text-[11.5px] text-[#64748B] dark:text-[#94A3B8]">
                    A secure payment prompt will be pushed directly to your{' '}
                    <strong className="text-[#0F172A] dark:text-[#E2E8F0]">
                      {activeSifaloChannel.name}
                    </strong>{' '}
                    account.
                  </p>
                </div>
              ) : (
                <div className="flex items-start gap-2.5 text-xs text-[#475569] dark:text-[#94A3B8]">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" />
                  <div>
                    <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      Hosted Card Checkout ({activeSifaloChannel.name})
                    </p>
                    <p className="mt-0.5 leading-relaxed">
                      You will proceed to an encrypted checkout page supporting Visa and Mastercard
                      with automatic verification on return.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          {selectedMethod === 'BINANCE' && (
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#273449] dark:bg-[#0B1120]">
              <div className="flex items-start gap-2.5 text-xs text-[#475569] dark:text-[#94A3B8]">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                <div>
                  <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    {binanceMode === 'BINANCE_PAY'
                      ? 'Binance Pay Checkout'
                      : `Manual Binance USDT (${usdtNetwork})`}
                  </p>
                  <p className="mt-0.5 leading-relaxed">
                    {binanceMode === 'BINANCE_PAY'
                      ? 'Continue to generate your Binance Pay checkout link for instant settlement.'
                      : `Continue to view the verified ${usdtNetwork} USDT deposit address and submit your TxHash.`}
                  </p>
                </div>
              </div>
            </div>
          )}

          {selectedMethod === 'EVC_PLUS' && (
            <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#273449] dark:bg-[#0B1120]">
              <div>
                <label htmlFor="initPhone" className="ssoma-label">
                  Your Manual EVC Mobile Number (Optional at initiation)
                </label>
                <input
                  id="initPhone"
                  type="tel"
                  value={payerPhone}
                  onChange={(e) => onPayerPhoneChange(e.target.value)}
                  placeholder="e.g. 0615XXXXXX or +25261XXXXXXX"
                  className="ssoma-input"
                />
              </div>
              <p className="text-[11.5px] text-[#64748B] dark:text-[#94A3B8]">
                Next step displays the exact EVC USSD dial code and lets you submit your
                confirmation SMS reference for manual review.
              </p>
            </div>
          )}

          <button
            type="button"
            disabled={submitting || walletBlocked}
            onClick={onContinue}
            className="ssoma-btn-primary w-full !py-3.5 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {selectedMethod === 'WALLET' && walletOption
              ? submitting
                ? 'Processing Wallet Payment...'
                : `Pay ${formatUsd(walletOption.totalAmountMinor)} with Wallet`
              : submitting
                ? `Initializing ${selectedLabel}...`
                : `Continue with ${selectedLabel}`}
          </button>
        </div>
      )}
    </div>
  );
}
