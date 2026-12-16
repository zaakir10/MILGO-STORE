'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FileText,
  History,
  KeyRound,
  Link2,
  Lock,
  Mail,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  AdminOrderDetailResponse,
  AdminOrderFulfillmentHistoryResponse,
  AdminOrderItem,
} from '@/components/admin/types';
import {
  formatDateTime,
  formatUsd,
  fulfillmentMethodLabel,
  fulfillmentStatusBadge,
  orderStatusBadge,
  paymentMethodLabel,
  paymentStatusBadge,
  toneClasses,
} from '@/lib/format';

export type ManualDeliveryMethodType =
  | 'REDEEM_CODE'
  | 'ACTIVATION_LINK'
  | 'ACCOUNT_DETAILS'
  | 'CUSTOM_INSTRUCTIONS';

export interface ManualFulfillSubmitPayload {
  orderCode: string;
  deliveryMethod: ManualDeliveryMethodType;
  payload: {
    code?: string;
    activationLink?: string;
    username?: string;
    email?: string;
    password?: string;
    pin?: string;
    twoFactorCode?: string;
    region?: string;
    extraNotes?: string;
    customText?: string;
  };
  deliveryInstructions?: string;
  adminInternalNotes?: string;
  confirm: boolean;
}

export function AdminManualFulfillModal({
  open,
  order,
  busy,
  onClose,
  onSubmit,
}: {
  open: boolean;
  order: AdminOrderItem | null;
  busy: boolean;
  onClose: () => void;
  onSubmit: (payload: ManualFulfillSubmitPayload) => Promise<void>;
}) {
  const [step, setStep] = useState<'edit' | 'confirm'>('edit');
  const [deliveryMethod, setDeliveryMethod] = useState<ManualDeliveryMethodType>('REDEEM_CODE');
  const [code, setCode] = useState('');
  const [activationLink, setActivationLink] = useState('');
  const [username, setUsername] = useState('');
  const [accountEmail, setAccountEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pin, setPin] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [region, setRegion] = useState('');
  const [customText, setCustomText] = useState('');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [adminInternalNotes, setAdminInternalNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (open && order) {
      setStep('edit');
      setDeliveryMethod('REDEEM_CODE');
      setCode('');
      setActivationLink('');
      setUsername('');
      setAccountEmail('');
      setPassword('');
      setShowPassword(false);
      setPin('');
      setTwoFactorCode('');
      setRegion('');
      setCustomText('');
      setDeliveryInstructions('');
      setAdminInternalNotes(order.adminInternalNotes ?? '');
      setFormError(null);
    }
  }, [open, order]);

  if (!open || !order) return null;

  function validateBeforeConfirm(): boolean {
    setFormError(null);
    if (deliveryMethod === 'REDEEM_CODE' && !code.trim()) {
      setFormError('Please enter a redemption code or license key.');
      return false;
    }
    if (deliveryMethod === 'ACTIVATION_LINK') {
      try {
        const parsed = new URL(activationLink.trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          setFormError('Activation link must start with https:// or http://.');
          return false;
        }
      } catch {
        setFormError('Please enter a valid activation URL (e.g. https://...).');
        return false;
      }
    }
    if (deliveryMethod === 'ACCOUNT_DETAILS') {
      if ((!username.trim() && !accountEmail.trim()) || !password.trim()) {
        setFormError('Account username/email and password are required.');
        return false;
      }
    }
    if (deliveryMethod === 'CUSTOM_INSTRUCTIONS' && !customText.trim()) {
      setFormError('Please enter custom delivery instructions for the customer.');
      return false;
    }
    return true;
  }

  async function handleConfirmSubmit() {
    if (!order) return;
    setFormError(null);
    try {
      await onSubmit({
        orderCode: order.orderCode,
        deliveryMethod,
        payload:
          deliveryMethod === 'REDEEM_CODE'
            ? { code: code.trim() }
            : deliveryMethod === 'ACTIVATION_LINK'
              ? { activationLink: activationLink.trim() }
              : deliveryMethod === 'ACCOUNT_DETAILS'
                ? {
                    ...(username.trim() ? { username: username.trim() } : {}),
                    ...(accountEmail.trim() ? { email: accountEmail.trim() } : {}),
                    password: password.trim(),
                    ...(pin.trim() ? { pin: pin.trim() } : {}),
                    ...(twoFactorCode.trim() ? { twoFactorCode: twoFactorCode.trim() } : {}),
                    ...(region.trim() ? { region: region.trim() } : {}),
                  }
                : { customText: customText.trim() },
        deliveryInstructions: deliveryInstructions.trim() || undefined,
        adminInternalNotes: adminInternalNotes.trim() || undefined,
        confirm: true,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Manual fulfillment failed.');
      setStep('edit');
    }
  }

  const durationText =
    order.productDurationDays && order.productDurationDays > 0
      ? `${order.productDurationDays} days`
      : 'Standard';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Manual Order Fulfillment — ${order.orderCode}`}
    >
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-2xl dark:border-[#273449] dark:bg-[#111827]">
        {/* Header Bar with Deep Charcoal + Gold Accent */}
        <div className="flex items-start justify-between gap-4 border-b border-[#D4AF37]/40 bg-[#121212] px-6 py-4 text-[#F9F9F9]">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#D4AF37]/15 text-[#D4AF37]">
              <PackageCheck className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-bold tracking-tight">Manual Order Fulfillment</h2>
              <p className="mt-0.5 font-mono text-xs text-[#D4AF37]">{order.orderCode}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
            aria-label="Close manual fulfillment modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 p-6 text-xs">
          {/* Read-only Order Metadata Summary */}
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#E2E8F0] bg-[#F9F9F9] p-4 dark:border-[#273449] dark:bg-[#0B1120] sm:grid-cols-3">
            <div>
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                Order ID
              </span>
              <p className="mt-0.5 font-mono font-bold text-[#121212] dark:text-white">
                {order.orderCode}
              </p>
            </div>
            <div>
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                Customer Name
              </span>
              <p className="mt-0.5 font-semibold text-[#121212] dark:text-slate-100">
                {order.customerName || 'SSOM Customer'}
              </p>
            </div>
            <div>
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                Customer Email / TG
              </span>
              <p className="mt-0.5 truncate text-slate-700 dark:text-slate-300">
                {order.customerEmail ||
                  (order.telegramUsername ? `@${order.telegramUsername}` : order.userClerkId)}
              </p>
            </div>
            <div>
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                Product &amp; Qty
              </span>
              <p className="mt-0.5 font-semibold text-[#121212] dark:text-slate-100">
                {order.productName} &times;{order.quantity}
              </p>
            </div>
            <div>
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                Duration
              </span>
              <p className="mt-0.5 font-medium text-slate-700 dark:text-slate-300">{durationText}</p>
            </div>
            <div>
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                Verified Payment
              </span>
              <p className="mt-0.5 font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                {formatUsd(order.amount, order.currency)} · {paymentMethodLabel(order.paymentMethod)}
              </p>
            </div>
          </div>

          {order.failureReason && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
              <strong>Prior Failure Reason:</strong> {order.failureReason}
            </div>
          )}

          {formError && (
            <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 font-medium text-red-700 dark:border-red-800/70 dark:bg-red-950/50 dark:text-red-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {step === 'edit' ? (
            <div className="space-y-4">
              {/* Delivery Method Selector */}
              <div>
                <label className="mb-1.5 block font-semibold text-[#121212] dark:text-slate-100">
                  1. Select Delivery Method
                </label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(
                    [
                      { id: 'REDEEM_CODE', label: 'Redeem Code', icon: KeyRound },
                      { id: 'ACTIVATION_LINK', label: 'Activation Link', icon: Link2 },
                      { id: 'ACCOUNT_DETAILS', label: 'Account Details', icon: UserCheck },
                      { id: 'CUSTOM_INSTRUCTIONS', label: 'Custom Info', icon: FileText },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = deliveryMethod === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setDeliveryMethod(item.id);
                          setFormError(null);
                        }}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-[11.5px] font-semibold transition-all ${
                          active
                            ? 'border-[#D4AF37] bg-[#121212] text-[#D4AF37] shadow-sm'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] text-slate-600 hover:border-slate-300 dark:border-[#273449] dark:bg-[#0B1120] dark:text-slate-300'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Delivery Fields */}
              {deliveryMethod === 'REDEEM_CODE' && (
                <div>
                  <label className="mb-1 block font-semibold text-[#121212] dark:text-slate-100">
                    Redemption Code / License Key *
                  </label>
                  <textarea
                    rows={3}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="Enter voucher code, serial key, or gift card PIN..."
                    className="ssoma-input font-mono text-xs"
                  />
                </div>
              )}

              {deliveryMethod === 'ACTIVATION_LINK' && (
                <div>
                  <label className="mb-1 block font-semibold text-[#121212] dark:text-slate-100">
                    Activation / Invite URL *
                  </label>
                  <input
                    type="url"
                    value={activationLink}
                    onChange={(e) => setActivationLink(e.target.value)}
                    placeholder="https://..."
                    className="ssoma-input font-mono text-xs"
                  />
                </div>
              )}

              {deliveryMethod === 'ACCOUNT_DETAILS' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-semibold text-[#121212] dark:text-slate-100">
                      Account Email
                    </label>
                    <input
                      type="text"
                      value={accountEmail}
                      onChange={(e) => setAccountEmail(e.target.value)}
                      placeholder="member@example.com"
                      className="ssoma-input text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-[#121212] dark:text-slate-100">
                      Account Username
                    </label>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Optional if email provided"
                      className="ssoma-input text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-[#121212] dark:text-slate-100">
                      Password * (Encrypted with AES-256-GCM)
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Account password"
                        className="ssoma-input pr-9 font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-[#121212] dark:text-slate-100">
                      Profile PIN / 2FA Code (Optional)
                    </label>
                    <input
                      type="text"
                      value={pin || twoFactorCode}
                      onChange={(e) => setPin(e.target.value)}
                      placeholder="e.g. PIN 4412"
                      className="ssoma-input font-mono text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block font-semibold text-[#121212] dark:text-slate-100">
                      Region / Plan Note (Optional)
                    </label>
                    <input
                      type="text"
                      value={region}
                      onChange={(e) => setRegion(e.target.value)}
                      placeholder="e.g. Global · Do not change profile password"
                      className="ssoma-input text-xs"
                    />
                  </div>
                </div>
              )}

              {deliveryMethod === 'CUSTOM_INSTRUCTIONS' && (
                <div>
                  <label className="mb-1 block font-semibold text-[#121212] dark:text-slate-100">
                    Custom Delivery Content *
                  </label>
                  <textarea
                    rows={4}
                    value={customText}
                    onChange={(e) => setCustomText(e.target.value)}
                    placeholder="Provide complete fulfillment confirmation details or activation steps..."
                    className="ssoma-input text-xs"
                  />
                </div>
              )}

              {/* Additional Instructions (Customer-visible) */}
              <div>
                <label className="mb-1 block font-semibold text-[#121212] dark:text-slate-100">
                  Additional Delivery Instructions (Shown to Customer)
                </label>
                <textarea
                  rows={2}
                  value={deliveryInstructions}
                  onChange={(e) => setDeliveryInstructions(e.target.value)}
                  placeholder="Optional redemption steps, validity notes, or warranty reminders..."
                  className="ssoma-input text-xs"
                />
              </div>

              {/* Internal Admin Notes (NEVER shown to customers) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-[#273449] dark:bg-[#0B1120]">
                <label className="mb-1 flex items-center gap-1.5 font-semibold text-[#121212] dark:text-slate-100">
                  <Lock className="h-3.5 w-3.5 text-[#C5A028]" />
                  Internal Admin Notes (Private — NEVER shown to customers)
                </label>
                <textarea
                  rows={2}
                  value={adminInternalNotes}
                  onChange={(e) => setAdminInternalNotes(e.target.value)}
                  placeholder="Supplier reference, batch ticket, or support handoff note..."
                  className="ssoma-input text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4 dark:border-[#273449]">
                <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  Encrypted at rest · Customer will NOT be charged again
                </span>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={onClose} className="ssoma-btn-outline !py-2 !text-xs">
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (validateBeforeConfirm()) setStep('confirm');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#D4AF37] px-4 py-2 text-xs font-bold text-[#121212] shadow-sm transition-colors hover:bg-[#C5A028]"
                  >
                    Review &amp; Confirm &rarr;
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border-2 border-[#D4AF37]/60 bg-[#F9F9F9] p-4 dark:bg-[#0B1120]">
                <h3 className="flex items-center gap-2 text-sm font-bold text-[#121212] dark:text-white">
                  <ShieldAlert className="h-4 w-4 text-[#C5A028]" />
                  Confirm Manual Fulfillment Delivery
                </h3>
                <p className="mt-1 text-slate-600 dark:text-slate-300">
                  Review before finalizing. Submitting this action will encrypt the delivery payload,
                  mark order <strong>{order.orderCode}</strong> as <strong>COMPLETED</strong>, and email
                  the customer immediately.
                </p>

                <dl className="mt-3 grid grid-cols-1 gap-2 rounded-lg border border-[#E2E8F0] bg-white p-3 dark:border-[#273449] dark:bg-[#111827] sm:grid-cols-2">
                  <div>
                    <dt className="text-[10px] font-semibold uppercase text-slate-400">
                      Delivery Method
                    </dt>
                    <dd className="font-semibold text-[#121212] dark:text-white">{deliveryMethod}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase text-slate-400">
                      Supplier Wallet Impact
                    </dt>
                    <dd className="font-semibold text-emerald-700 dark:text-emerald-300">
                      $0.00 (Supplier API bypassed)
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase text-slate-400">
                      Customer Re-Charge
                    </dt>
                    <dd className="font-semibold text-emerald-700 dark:text-emerald-300">
                      None (Verified payment reused)
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase text-slate-400">
                      Payload Preview
                    </dt>
                    <dd className="truncate font-mono text-slate-700 dark:text-slate-300">
                      {deliveryMethod === 'REDEEM_CODE'
                        ? `${code.trim().slice(0, 6)}••••`
                        : deliveryMethod === 'ACTIVATION_LINK'
                          ? activationLink.trim()
                          : deliveryMethod === 'ACCOUNT_DETAILS'
                            ? `${accountEmail.trim() || username.trim()} (password encrypted)`
                            : customText.trim().slice(0, 48)}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[#E2E8F0] pt-4 dark:border-[#273449]">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setStep('edit')}
                  className="ssoma-btn-outline !py-2 !text-xs"
                >
                  &larr; Edit Delivery
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmSubmit()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#D4AF37] px-5 py-2 text-xs font-bold text-[#121212] shadow-sm transition-colors hover:bg-[#C5A028] disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {busy ? 'Encrypting & Completing...' : 'Confirm & Deliver Order'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function AdminOrderRefundModal({
  open,
  order,
  busy,
  onClose,
  onSubmit,
}: {
  open: boolean;
  order: AdminOrderItem | null;
  busy: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    orderCode: string;
    reason: string;
    destination: 'WALLET' | 'ORIGINAL_METHOD';
    amountMinor?: number;
  }) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [destination, setDestination] = useState<'WALLET' | 'ORIGINAL_METHOD'>('WALLET');
  const [amountUsd, setAmountUsd] = useState('');
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open && order) {
      setReason('');
      setDestination('WALLET');
      setAmountUsd(((order.amount || 0) / 100).toFixed(2));
      setErrMsg(null);
    }
  }, [open, order]);

  if (!open || !order) return null;

  async function handleConfirmRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!order) return;
    setErrMsg(null);
    const cleanReason = reason.trim();
    if (cleanReason.length < 5) {
      setErrMsg('Please enter a refund reason of at least 5 characters.');
      return;
    }
    const parsedMinor = Math.round(Number(amountUsd) * 100);
    if (!Number.isFinite(parsedMinor) || parsedMinor < 1 || parsedMinor > order.amount) {
      setErrMsg(
        `Refund amount must be between $0.01 and ${formatUsd(order.amount, order.currency)}.`,
      );
      return;
    }
    try {
      await onSubmit({
        orderCode: order.orderCode,
        reason: cleanReason,
        destination,
        amountMinor: parsedMinor,
      });
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Refund failed.');
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Refund Order ${order.orderCode}`}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-[#273449] dark:bg-[#111827]">
        <div className="flex items-start justify-between border-b border-amber-500/30 bg-[#121212] px-6 py-4 text-[#F9F9F9]">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
              <RotateCcw className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-bold">Issue Customer Refund</h2>
              <p className="font-mono text-xs text-[#D4AF37]">{order.orderCode}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
            aria-label="Close refund modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleConfirmRefund(e)} className="space-y-4 p-6 text-xs">
          <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-[#273449] dark:bg-[#0B1120]">
            <p className="font-semibold text-[#0F172A] dark:text-white">
              {order.productName} &times; {order.quantity}
            </p>
            <p className="mt-0.5 text-slate-500 dark:text-slate-400">
              Customer: {order.customerName || order.customerEmail || order.userClerkId}
            </p>
            <p className="mt-1 font-bold text-emerald-700 dark:text-emerald-300">
              Max Verified Refundable: {formatUsd(order.amount, order.currency)}
            </p>
          </div>

          {errMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 font-medium text-red-700 dark:border-red-800/70 dark:bg-red-950/50 dark:text-red-300">
              {errMsg}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-semibold text-[#0F172A] dark:text-slate-100">
                Refund Destination
              </label>
              <select
                value={destination}
                onChange={(e) => setDestination(e.target.value as 'WALLET' | 'ORIGINAL_METHOD')}
                className="ssoma-input text-xs"
              >
                <option value="WALLET">SSOM Customer Wallet (Instant Credit)</option>
                <option value="ORIGINAL_METHOD">Original Payment Method Ledger</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#0F172A] dark:text-slate-100">
                Refund Amount (USD)
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={(order.amount / 100).toFixed(2)}
                value={amountUsd}
                onChange={(e) => setAmountUsd(e.target.value)}
                className="ssoma-input font-mono text-xs"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block font-semibold text-[#0F172A] dark:text-slate-100">
              Mandatory Refund Reason *
            </label>
            <textarea
              rows={3}
              required
              minLength={5}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why this order is being refunded (recorded in audit & refund ledger)..."
              className="ssoma-input text-xs"
            />
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Credits the customer&apos;s SSOM ledger idempotently and updates status to{' '}
            <strong>REFUNDED</strong>. Never modifies GG Soma supplier balances without upstream confirmation.
          </p>

          <div className="flex justify-end gap-2 border-t border-[#E2E8F0] pt-4 dark:border-[#273449]">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="ssoma-btn-outline !py-2 !text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {busy ? 'Processing Refund...' : 'Confirm & Issue Refund'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function AdminOrderHistoryInspectorModal({
  orderCode,
  detail,
  historyData,
  loading,
  retryingNotification,
  onClose,
  onRefresh,
  onOpenManualFulfill,
  onEscalateManualReview,
  onRetrySupplier,
  onOpenRefund,
  onUnlockPayment,
  onRetryNotification,
}: {
  orderCode: string | null;
  detail: AdminOrderDetailResponse | null;
  historyData: AdminOrderFulfillmentHistoryResponse | null;
  loading: boolean;
  retryingNotification: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onOpenManualFulfill: (order: AdminOrderItem) => void;
  onEscalateManualReview: (orderCode: string) => void;
  onRetrySupplier: (orderCode: string) => void;
  onOpenRefund: (order: AdminOrderItem) => void;
  onUnlockPayment: (orderCode: string) => void;
  onRetryNotification: (orderCode: string) => void;
}) {
  const [tab, setTab] = useState<'overview' | 'history' | 'payments' | 'audit'>('overview');

  useEffect(() => {
    if (orderCode) setTab('overview');
  }, [orderCode]);

  if (!orderCode) return null;

  const active = historyData ?? detail;
  const ord = active?.order;
  const paymentsList = active?.payments ?? detail?.payments ?? [];
  const auditList = active?.auditLogs ?? detail?.auditLogs ?? [];
  const fulfillmentsList = active?.fulfillments ?? detail?.fulfillments ?? [];
  const notificationsList = active?.notifications ?? detail?.notifications ?? [];
  const timelineList = historyData?.timeline ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-slate-950/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Order Details & Fulfillment History — ${orderCode}`}
    >
      <div className="flex h-full w-full max-w-2xl flex-col overflow-y-auto border-l border-[#E2E8F0] bg-white shadow-2xl dark:border-[#273449] dark:bg-[#111827]">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#D4AF37]/30 bg-[#121212] px-6 py-4 text-[#F9F9F9]">
          <div>
            <h2 className="text-base font-bold">Order Inspector &amp; Fulfillment History</h2>
            <p className="mt-0.5 font-mono text-xs text-[#D4AF37]">{orderCode}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-white/10"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
              aria-label="Close order inspector"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tab Strip */}
        <div className="flex gap-1 border-b border-[#E2E8F0] bg-[#F8FAFC] px-6 py-2 text-[11.5px] dark:border-[#273449] dark:bg-[#0B1120]">
          {(
            [
              { id: 'overview', label: 'Overview & Actions' },
              { id: 'history', label: 'Fulfillment History' },
              { id: 'payments', label: 'Payment & Refund' },
              { id: 'audit', label: 'Audit & Email' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-lg px-3 py-1.5 font-semibold transition-colors ${
                tab === t.id
                  ? 'bg-[#121212] text-[#D4AF37] dark:bg-[#D4AF37] dark:text-[#121212]'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {loading || !active || !ord ? (
          <div className="py-16 text-center text-xs text-slate-500">
            Loading verified payment records, supplier retries, and audit logs...
          </div>
        ) : (
          <div className="space-y-5 p-6 text-xs">
            {/* Summary Banner */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F9F9F9] p-4 dark:border-[#273449] dark:bg-[#0B1120]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-[#0F172A] dark:text-white">
                    {ord.productName} &times; {ord.quantity}
                    {ord.productDurationDays ? ` · ${ord.productDurationDays}d` : ''}
                  </p>
                  <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                    {ord.customerName ? `${ord.customerName} · ` : ''}
                    {ord.customerEmail ||
                      (ord.telegramUsername ? `@${ord.telegramUsername}` : ord.userClerkId)}
                  </p>
                  <p className="mt-1 font-mono text-[10.5px] text-slate-500">
                    externalOrderId: {ord.externalOrderId}
                  </p>
                </div>
                <div className="text-right">
                  <span
                    className={`inline-flex rounded-md border px-2.5 py-0.5 text-[11px] font-semibold ${toneClasses(
                      orderStatusBadge(ord.status).tone,
                    )}`}
                  >
                    {orderStatusBadge(ord.status).label}
                  </span>
                  <p className="mt-1 font-bold tabular-nums text-[#0F172A] dark:text-white">
                    {formatUsd(ord.amount, ord.currency)}
                  </p>
                </div>
              </div>

              {/* Separated Status Matrix */}
              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#E2E8F0] pt-3 dark:border-[#273449] sm:grid-cols-4">
                <div>
                  <span className="text-[10px] font-semibold uppercase text-slate-400">Payment</span>
                  <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-100">
                    {active.paymentVerification?.verified
                      ? 'Verified Paid'
                      : active.paymentVerification?.alreadyRefunded
                        ? 'Refunded'
                        : active.paymentVerification?.latestPaymentStatus || 'Unverified'}
                  </p>
                </div>
                <div>
                  <span className="text-[10px] font-semibold uppercase text-slate-400">Fulfillment</span>
                  <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-100">
                    {fulfillmentStatusBadge(ord.fulfillmentStatus).label}
                  </p>
                </div>
                <div>
                  <span className="text-[10px] font-semibold uppercase text-slate-400">Method</span>
                  <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-100">
                    {fulfillmentMethodLabel(ord.fulfillmentMethod)}
                  </p>
                </div>
                <div>
                  <span className="text-[10px] font-semibold uppercase text-slate-400">Email Notice</span>
                  <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-100">
                    {ord.emailNotificationStatus || 'NONE'}
                  </p>
                </div>
              </div>

              {ord.failureReason && (
                <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                  <strong>Failure / Status Reason:</strong> {ord.failureReason}
                </div>
              )}

              {ord.adminInternalNotes && (
                <div className="mt-3 rounded-lg border border-[#D4AF37]/40 bg-amber-50/50 p-3 text-slate-700 dark:bg-amber-950/20 dark:text-slate-200">
                  <strong>Private Admin Notes:</strong> {ord.adminInternalNotes}
                </div>
              )}

              {/* Primary Action Controls */}
              <div className="mt-4 flex flex-wrap gap-2">
                {ord.canManualFulfill && (
                  <button
                    type="button"
                    onClick={() => onOpenManualFulfill(ord)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#D4AF37] px-3.5 py-2 text-xs font-bold text-[#121212] shadow-sm hover:bg-[#C5A028]"
                  >
                    <PackageCheck className="h-3.5 w-3.5" />
                    Manual Fulfill
                  </button>
                )}
                {(ord.canRetryFulfillment || ord.canRetryWithGatewayVerify) && (
                  <button
                    type="button"
                    onClick={() => onRetrySupplier(ord.orderCode)}
                    className="ssoma-btn-primary !py-2 !text-xs"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {ord.canRetryWithGatewayVerify && !active.paymentVerification?.verified
                      ? 'Verify Payment & Retry Supplier'
                      : 'Retry Supplier'}
                  </button>
                )}
                {ord.canMarkManualReview && (
                  <button
                    type="button"
                    onClick={() => onEscalateManualReview(ord.orderCode)}
                    className="ssoma-btn-outline !py-2 !text-xs"
                  >
                    <Clock className="h-3.5 w-3.5" />
                    Mark Manual Review
                  </button>
                )}
                {ord.canReopenPayment && (
                  <button
                    type="button"
                    onClick={() => onUnlockPayment(ord.orderCode)}
                    className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300"
                  >
                    Unlock Payment Retry
                  </button>
                )}
                {ord.canRefund && (
                  <button
                    type="button"
                    onClick={() => onOpenRefund(ord)}
                    className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300"
                  >
                    <RotateCcw className="mr-1 inline h-3.5 w-3.5" />
                    Refund Customer
                  </button>
                )}
              </div>
            </div>

            {tab === 'overview' && (
              <>
                {/* Supplier Submission */}
                <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-[#273449]">
                  <h3 className="font-bold uppercase tracking-wider text-slate-500">
                    GG Soma Supplier Status &amp; Reference
                  </h3>
                  {active.supplierOrder ? (
                    <div className="mt-3 grid grid-cols-2 gap-2.5">
                      <div>
                        <span className="text-[11px] text-slate-400">Supplier Order ID</span>
                        <p className="font-mono font-bold text-[#4F46E5] dark:text-[#818CF8]">
                          {active.supplierOrder.supplierOrderCode || 'Not created yet'}
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-400">Supplier Status &amp; Attempts</span>
                        <p className="font-semibold text-[#0F172A] dark:text-white">
                          {active.supplierOrder.status} ({active.supplierOrder.attempts} attempt
                          {active.supplierOrder.attempts === 1 ? '' : 's'})
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-400">Supplier Product ID</span>
                        <p className="font-mono text-slate-700 dark:text-slate-300">
                          {active.supplierOrder.productId || '—'}
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-400">Request ID</span>
                        <p className="font-mono text-slate-700 dark:text-slate-300">
                          {active.supplierOrder.supplierRequestId || '—'}
                        </p>
                      </div>
                      {active.supplierOrder.lastError && (
                        <div className="col-span-2 rounded-lg bg-slate-50 p-2.5 text-[11px] text-red-600 dark:bg-[#0B1120] dark:text-red-300">
                          <strong>Supplier Error:</strong> {active.supplierOrder.lastError}
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="mt-2 text-slate-500 dark:text-slate-400">
                      No automated GG Soma supplier submission recorded.
                    </p>
                  )}
                </div>

                {/* Fulfillments Summary */}
                <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-[#273449]">
                  <h3 className="font-bold uppercase tracking-wider text-slate-500">
                    Customer Delivery Records ({fulfillmentsList.length})
                  </h3>
                  {fulfillmentsList.length === 0 ? (
                    <p className="mt-2 text-slate-500 dark:text-slate-400">
                      No delivery payload committed yet.
                    </p>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {fulfillmentsList.map((f) => (
                        <div
                          key={f.fulfillmentCode}
                          className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 dark:border-[#273449] dark:bg-[#0B1120]"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-bold text-[#121212] dark:text-white">
                              {f.fulfillmentCode} · {fulfillmentMethodLabel(f.method)}
                              {f.manualDeliveryMethod ? ` (${f.manualDeliveryMethod})` : ''}
                            </span>
                            <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                              {f.status}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-500">
                            By {f.performedBy} &middot; {formatDateTime(f.completedAt ?? f.createdAt)}
                          </p>
                          {f.deliveryInstructions && (
                            <p className="mt-1 text-slate-700 dark:text-slate-300">
                              Instructions: {f.deliveryInstructions}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {tab === 'history' && (
              <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-[#273449]">
                <h3 className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-slate-500">
                  <History className="h-3.5 w-3.5" />
                  Unified Fulfillment &amp; Retry Timeline
                </h3>
                {timelineList.length > 0 ? (
                  <div className="mt-3 space-y-2.5">
                    {timelineList.map((ev, idx) => (
                      <div
                        key={`tl-${idx}`}
                        className="border-l-2 border-[#D4AF37]/60 pl-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0F172A] dark:text-white">
                            [{ev.source}] {ev.title}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {formatDateTime(ev.at)}
                          </span>
                        </div>
                        {ev.detail && <p className="text-slate-600 dark:text-slate-300">{ev.detail}</p>}
                        {ev.actor && <p className="font-mono text-[10px] text-slate-400">{ev.actor}</p>}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {(ord.history ?? []).map((h, i) => (
                      <div key={`h-${i}`} className="border-l-2 border-[#4F46E5]/40 pl-3">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">{h.status}</span>
                          <span className="text-[10px] text-slate-400">{formatDateTime(h.at)}</span>
                        </div>
                        {h.note && <p className="text-slate-600 dark:text-slate-300">{h.note}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'payments' && (
              <div className="space-y-4">
                <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-[#273449]">
                  <h3 className="font-bold uppercase tracking-wider text-slate-500">
                    Payment Verification &amp; Attempts
                  </h3>
                  <div className="mt-3 grid grid-cols-2 gap-2.5">
                    <div>
                      <span className="text-[11px] text-slate-400">Payment Code</span>
                      <p className="font-mono font-semibold text-[#0F172A] dark:text-white">
                        {active.paymentVerification?.paymentCode || '—'}
                      </p>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-400">Method &amp; Source</span>
                      <p className="font-semibold text-[#0F172A] dark:text-white">
                        {paymentMethodLabel(active.paymentVerification?.paymentMethod)}
                        {active.paymentVerification?.verificationSource
                          ? ` (${active.paymentVerification.verificationSource})`
                          : ''}
                      </p>
                    </div>
                  </div>
                  {paymentsList.length > 0 && (
                    <div className="mt-3 space-y-1.5 border-t border-[#E2E8F0] pt-3 dark:border-[#273449]">
                      {paymentsList.map((p) => {
                        const pb = paymentStatusBadge(p.status);
                        return (
                          <div key={p.paymentCode} className="flex items-center justify-between">
                            <span className="font-mono text-[11px]">
                              {p.paymentCode} · {paymentMethodLabel(p.method)}
                            </span>
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${toneClasses(pb.tone)}`}
                            >
                              {pb.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {active.refund && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 dark:border-amber-800/60 dark:bg-amber-950/30">
                    <h3 className="font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                      Refund Record — {active.refund.refundCode}
                    </h3>
                    <p className="mt-1.5 font-semibold">
                      {formatUsd(active.refund.refundAmountMinor, active.refund.currency)} &rarr;{' '}
                      {active.refund.destination} ({active.refund.status})
                    </p>
                    <p className="mt-1 text-slate-700 dark:text-slate-300">
                      Reason: {active.refund.reason}
                    </p>
                    {active.refund.walletTransactionCode && (
                      <p className="mt-1 font-mono text-[11px] text-slate-500">
                        Wallet Tx: {active.refund.walletTransactionCode}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {tab === 'audit' && (
              <div className="space-y-4">
                <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-[#273449]">
                  <div className="flex items-center justify-between">
                    <h3 className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-slate-500">
                      <Mail className="h-3.5 w-3.5" />
                      Customer Email Notifications
                    </h3>
                    <button
                      type="button"
                      disabled={retryingNotification}
                      onClick={() => onRetryNotification(ord.orderCode)}
                      className="ssoma-btn-outline !px-2.5 !py-1 !text-[11px]"
                    >
                      <RefreshCw className={`h-3 w-3 ${retryingNotification ? 'animate-spin' : ''}`} />
                      {retryingNotification ? 'Sending...' : 'Retry / Resend Email'}
                    </button>
                  </div>
                  {notificationsList.length === 0 ? (
                    <p className="mt-2 text-slate-500">No lifecycle notifications dispatched yet.</p>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {notificationsList.map((n, i) => (
                        <div
                          key={n._id || `n-${i}`}
                          className="rounded-lg bg-[#F8FAFC] p-2.5 dark:bg-[#0B1120]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#0F172A] dark:text-white">
                              {n.title}
                            </span>
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[10px] dark:bg-slate-800">
                              Email: {n.emailStatus ?? 'NOT_APPLICABLE'}
                            </span>
                          </div>
                          {n.emailLastError && (
                            <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                              Error: {n.emailLastError}
                            </p>
                          )}
                          <p className="mt-0.5 text-[10.5px] text-slate-400">
                            {n.emailTo || 'No email'} &middot; {formatDateTime(n.emailSentAt ?? n.createdAt)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-[#273449]">
                  <h3 className="font-bold uppercase tracking-wider text-slate-500">
                    Admin &amp; Security Audit Trail
                  </h3>
                  <div className="mt-3 space-y-2">
                    {auditList.map((a) => (
                      <div key={a._id} className="rounded-lg bg-[#F8FAFC] p-2.5 dark:bg-[#0B1120]">
                        <div className="flex items-center justify-between gap-2">
                          <code className="font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                            {a.action}
                          </code>
                          <span className="text-[10px] text-slate-400">{formatDateTime(a.createdAt)}</span>
                        </div>
                        <p className="mt-0.5 font-mono text-[10.5px] text-slate-500">
                          {a.actor}
                          {a.meta ? ` · ${JSON.stringify(a.meta)}` : ''}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
