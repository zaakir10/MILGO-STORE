/**
 * Shared domain constants. Keeping these as string-union types + validated
 * transition maps means the order state machine is enforced in exactly one
 * place and both models and services import from it.
 */

export type Role = 'USER' | 'CUSTOMER' | 'ADMIN' | 'SUPER_ADMIN';
export const ROLES: Role[] = ['USER', 'CUSTOMER', 'ADMIN', 'SUPER_ADMIN'];

export type DeliveryType = 'LINK' | 'COUPON' | 'READY_ACCOUNT';
export const DELIVERY_TYPES: DeliveryType[] = ['LINK', 'COUPON', 'READY_ACCOUNT'];

export type OrderStatus =
  | 'PAYMENT_PENDING'
  | 'PAYMENT_REVIEW'
  | 'PENDING'
  | 'PAID'
  | 'PROCESSING'
  | 'SUPPLIER_FAILED'
  | 'MANUAL_REVIEW'
  | 'MANUAL_FULFILLING'
  | 'DELIVERED'
  | 'COMPLETED'
  | 'FAILED'
  | 'REFUND_PENDING'
  | 'CANCELLED'
  | 'REFUNDED';
export const ORDER_STATUSES: OrderStatus[] = [
  'PAYMENT_PENDING',
  'PAYMENT_REVIEW',
  'PENDING',
  'PAID',
  'PROCESSING',
  'SUPPLIER_FAILED',
  'MANUAL_REVIEW',
  'MANUAL_FULFILLING',
  'DELIVERED',
  'COMPLETED',
  'FAILED',
  'REFUND_PENDING',
  'CANCELLED',
  'REFUNDED',
];

export function isOrderCompletedStatus(status?: string | null): boolean {
  return status === 'DELIVERED' || status === 'COMPLETED';
}

export type FulfillmentStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'SUPPLIER_FAILED'
  | 'MANUAL_REVIEW'
  | 'MANUAL_FULFILLING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'REFUND_PENDING'
  | 'REFUNDED';
export const FULFILLMENT_STATUSES: FulfillmentStatus[] = [
  'PENDING',
  'PROCESSING',
  'SUPPLIER_FAILED',
  'MANUAL_REVIEW',
  'MANUAL_FULFILLING',
  'COMPLETED',
  'CANCELLED',
  'REFUND_PENDING',
  'REFUNDED',
];

export type FulfillmentMethod = 'SUPPLIER_API' | 'MANUAL_INVENTORY' | 'ADMIN_MANUAL';
export const FULFILLMENT_METHODS: FulfillmentMethod[] = [
  'SUPPLIER_API',
  'MANUAL_INVENTORY',
  'ADMIN_MANUAL',
];

export type ManualDeliveryMethod =
  | 'REDEEM_CODE'
  | 'ACTIVATION_LINK'
  | 'ACCOUNT_DETAILS'
  | 'CUSTOM_INSTRUCTIONS';
export const MANUAL_DELIVERY_METHODS: ManualDeliveryMethod[] = [
  'REDEEM_CODE',
  'ACTIVATION_LINK',
  'ACCOUNT_DETAILS',
  'CUSTOM_INSTRUCTIONS',
];

export type RefundStatus = 'NONE' | 'REFUND_PENDING' | 'REFUNDED';
export const REFUND_STATUSES: RefundStatus[] = ['NONE', 'REFUND_PENDING', 'REFUNDED'];

/**
 * Valid order state transitions. Enforced by orderService.transition.
 * This is the single source of truth; nothing else may move an order.
 */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PAYMENT_PENDING: ['PENDING', 'PAYMENT_REVIEW', 'PAID', 'CANCELLED', 'FAILED'],
  PENDING: ['PAYMENT_REVIEW', 'PAID', 'CANCELLED', 'FAILED'],
  PAYMENT_REVIEW: ['PAID', 'CANCELLED', 'FAILED'],
  PAID: [
    'PROCESSING',
    'SUPPLIER_FAILED',
    'MANUAL_REVIEW',
    'MANUAL_FULFILLING',
    'REFUND_PENDING',
    'CANCELLED',
    'REFUNDED',
  ],
  PROCESSING: [
    'PAID',
    'DELIVERED',
    'COMPLETED',
    'FAILED',
    'SUPPLIER_FAILED',
    'MANUAL_REVIEW',
    'MANUAL_FULFILLING',
    'REFUND_PENDING',
    'REFUNDED',
  ],
  SUPPLIER_FAILED: [
    'PROCESSING',
    'MANUAL_REVIEW',
    'MANUAL_FULFILLING',
    'REFUND_PENDING',
    'REFUNDED',
    'CANCELLED',
  ],
  MANUAL_REVIEW: [
    'PROCESSING',
    'MANUAL_FULFILLING',
    'COMPLETED',
    'DELIVERED',
    'SUPPLIER_FAILED',
    'REFUND_PENDING',
    'REFUNDED',
    'CANCELLED',
  ],
  MANUAL_FULFILLING: [
    'COMPLETED',
    'DELIVERED',
    'MANUAL_REVIEW',
    'SUPPLIER_FAILED',
    'FAILED',
  ],
  DELIVERED: ['REFUND_PENDING', 'REFUNDED'],
  COMPLETED: ['REFUND_PENDING', 'REFUNDED'],
  FAILED: [
    'PAYMENT_PENDING',
    'PENDING',
    'PROCESSING',
    'SUPPLIER_FAILED',
    'MANUAL_REVIEW',
    'MANUAL_FULFILLING',
    'CANCELLED',
    'REFUND_PENDING',
    'REFUNDED',
  ],
  REFUND_PENDING: ['REFUNDED', 'MANUAL_REVIEW', 'SUPPLIER_FAILED', 'FAILED'],
  CANCELLED: [],
  REFUNDED: [],
};

export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from]?.includes(to) ?? false;
}

export type PaymentMethod = 'EVC_PLUS' | 'BINANCE' | 'SIFALO_PAY' | 'WALLET';
export const PAYMENT_METHODS: PaymentMethod[] = ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY', 'WALLET'];

export type TopUpPaymentMethod = 'EVC_PLUS' | 'BINANCE' | 'SIFALO_PAY';
export const TOPUP_PAYMENT_METHODS: TopUpPaymentMethod[] = ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY'];

export type WalletTransactionType =
  | 'DEPOSIT'
  | 'PURCHASE'
  | 'REFUND'
  | 'ADJUSTMENT_CREDIT'
  | 'ADJUSTMENT_DEBIT';
export const WALLET_TRANSACTION_TYPES: WalletTransactionType[] = [
  'DEPOSIT',
  'PURCHASE',
  'REFUND',
  'ADJUSTMENT_CREDIT',
  'ADJUSTMENT_DEBIT',
];

export type PaymentStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'REFUNDED'
  | 'REVIEW';
export const PAYMENT_STATUSES: PaymentStatus[] = [
  'PENDING',
  'PROCESSING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'EXPIRED',
  'REFUNDED',
  'REVIEW',
];

/** Verified by an automated provider webhook/API. */
export type VerificationSource = 'PROVIDER_WEBHOOK' | 'PROVIDER_API' | 'ADMIN_MANUAL';

export type ProductAvailability = 'IN_STOCK' | 'OUT_OF_STOCK' | 'LIMITED';
export type ProductSource = 'SUPPLIER' | 'MANUAL';

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

export function pageParams(page: number, limit: number, maxLimit = 100) {
  const safePage = Number.isFinite(page) ? page : 1;
  const safeLimit = Number.isFinite(limit) ? limit : 15;
  const p = Math.max(1, Math.floor(safePage));
  const l = Math.min(maxLimit, Math.max(1, Math.floor(safeLimit)));
  return { page: p, limit: l, skip: (p - 1) * l };
}
