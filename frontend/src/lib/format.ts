export function formatUsd(amountMinor: number, currency = 'USD'): string {
  const value = (Math.round(amountMinor || 0) / 100).toFixed(2);
  return currency === 'USD' ? `$${value}` : `${currency} ${value}`;
}

export function formatDateTime(iso?: string | Date | null): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function deliveryTypeLabel(type?: string | null): {
  label: string;
  shortDesc: string;
} {
  switch (type) {
    case 'READY_ACCOUNT':
      return {
        label: 'Ready Account',
        shortDesc: 'Encrypted sign-in credentials delivered privately to your vault.',
      };
    case 'COUPON':
      return {
        label: 'Voucher / Code',
        shortDesc: 'Official redeemable license key or gift card voucher code.',
      };
    case 'LINK':
      return {
        label: 'Direct Link',
        shortDesc: 'Instant activation or invitation URL without password sharing.',
      };
    default:
      return {
        label: 'Digital Delivery',
        shortDesc: 'Verified electronic delivery to your SSoma account.',
      };
  }
}

export function orderStatusBadge(status?: string | null): {
  label: string;
  tone: 'gold' | 'green' | 'red' | 'neutral' | 'amber';
} {
  switch (status) {
    case 'DELIVERED':
    case 'COMPLETED':
      return { label: 'Completed', tone: 'green' };
    case 'PAID':
      return { label: 'Paid / Awaiting Fulfillment', tone: 'green' };
    case 'PROCESSING':
      return { label: 'Processing', tone: 'gold' };
    case 'SUPPLIER_FAILED':
      return { label: 'Supplier Failed', tone: 'red' };
    case 'MANUAL_REVIEW':
      return { label: 'Manual Review', tone: 'amber' };
    case 'MANUAL_FULFILLING':
      return { label: 'Manual Fulfilling', tone: 'gold' };
    case 'PAYMENT_REVIEW':
      return { label: 'Under Verification', tone: 'amber' };
    case 'PAYMENT_PENDING':
    case 'PENDING':
      return { label: 'Awaiting Payment', tone: 'neutral' };
    case 'FAILED':
      return { label: 'Failed / Attention Required', tone: 'red' };
    case 'CANCELLED':
      return { label: 'Cancelled', tone: 'neutral' };
    case 'REFUND_PENDING':
      return { label: 'Refund Pending', tone: 'amber' };
    case 'REFUNDED':
      return { label: 'Refunded', tone: 'amber' };
    default:
      return { label: status || 'Unknown', tone: 'neutral' };
  }
}

export function fulfillmentStatusBadge(status?: string | null): {
  label: string;
  tone: 'gold' | 'green' | 'red' | 'neutral' | 'amber';
} {
  switch (status) {
    case 'COMPLETED':
      return { label: 'Fulfilled', tone: 'green' };
    case 'PROCESSING':
      return { label: 'Processing', tone: 'gold' };
    case 'SUPPLIER_FAILED':
      return { label: 'Supplier Failed', tone: 'red' };
    case 'MANUAL_REVIEW':
      return { label: 'Manual Review', tone: 'amber' };
    case 'MANUAL_FULFILLING':
      return { label: 'Manual Fulfilling', tone: 'gold' };
    case 'REFUND_PENDING':
      return { label: 'Refund Pending', tone: 'amber' };
    case 'REFUNDED':
      return { label: 'Refunded', tone: 'amber' };
    case 'CANCELLED':
      return { label: 'Cancelled', tone: 'neutral' };
    default:
      return { label: 'Pending', tone: 'neutral' };
  }
}

export function fulfillmentMethodLabel(method?: string | null): string {
  switch (method) {
    case 'ADMIN_MANUAL':
      return 'Admin Manual';
    case 'SUPPLIER_API':
      return 'GG Soma API';
    case 'MANUAL_INVENTORY':
      return 'Auto Inventory';
    default:
      return 'Pending';
  }
}

export function paymentMethodLabel(method?: string | null, subType?: string | null): string {
  switch (method) {
    case 'SIFALO_PAY':
      return subType ? `Sifalo Pay (${subType})` : 'Sifalo Pay';
    case 'EVC_PLUS':
      return 'EVC Plus';
    case 'BINANCE':
      return subType ? `Binance (${subType})` : 'Binance';
    case 'WALLET':
      return 'SSoma Wallet';
    default:
      return method || 'Pending';
  }
}

export function paymentStatusBadge(status?: string | null): {
  label: string;
  tone: 'gold' | 'green' | 'red' | 'neutral' | 'amber';
} {
  switch (status) {
    case 'COMPLETED':
      return { label: 'Paid', tone: 'green' };
    case 'PROCESSING':
      return { label: 'Processing', tone: 'gold' };
    case 'PENDING':
      return { label: 'Pending', tone: 'neutral' };
    case 'FAILED':
      return { label: 'Failed', tone: 'red' };
    case 'CANCELLED':
      return { label: 'Cancelled', tone: 'neutral' };
    case 'EXPIRED':
      return { label: 'Expired', tone: 'amber' };
    case 'REFUNDED':
      return { label: 'Refunded', tone: 'amber' };
    case 'REVIEW':
      return { label: 'Under Review', tone: 'amber' };
    default:
      return { label: status || 'Unknown', tone: 'neutral' };
  }
}

export function toneClasses(tone: 'gold' | 'green' | 'red' | 'neutral' | 'amber'): string {
  switch (tone) {
    case 'gold':
      return 'bg-[#EEF2FF] text-[#4338CA] border-[#C7D2FE] dark:bg-[#4F46E5]/15 dark:text-[#818CF8] dark:border-[#4F46E5]/30';
    case 'green':
      return 'bg-emerald-50 text-[#16A34A] border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60';
    case 'amber':
      return 'bg-amber-50 text-[#D97706] border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60';
    case 'red':
      return 'bg-red-50 text-[#DC2626] border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800/60';
    default:
      return 'bg-[#F1F5F9] text-[#475569] border-[#E2E8F0] dark:bg-[#1E293B] dark:text-[#94A3B8] dark:border-[#273449]';
  }
}

export function walletTxTypeBadge(type?: string | null): {
  label: string;
  tone: 'gold' | 'green' | 'red' | 'neutral' | 'amber';
} {
  switch (type) {
    case 'DEPOSIT':
      return { label: 'Deposit', tone: 'green' };
    case 'PURCHASE':
      return { label: 'Purchase', tone: 'gold' };
    case 'REFUND':
      return { label: 'Refund', tone: 'amber' };
    case 'ADJUSTMENT_CREDIT':
      return { label: 'Admin Credit', tone: 'green' };
    case 'ADJUSTMENT_DEBIT':
      return { label: 'Admin Debit', tone: 'red' };
    default:
      return { label: type || 'Transaction', tone: 'neutral' };
  }
}
