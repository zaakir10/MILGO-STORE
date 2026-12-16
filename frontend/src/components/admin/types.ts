export type AccountRole = 'USER' | 'CUSTOMER' | 'ADMIN' | 'SUPER_ADMIN';

export type AdminSectionId =
  | 'home'
  | 'customers'
  | 'users'
  | 'admins'
  | 'super_admins'
  | 'products'
  | 'categories'
  | 'api_products'
  | 'suppliers'
  | 'stock_sync'
  | 'supplier_wallets'
  | 'api_logs'
  | 'inventory'
  | 'orders'
  | 'analytics'
  | 'bot_settings'
  | 'bot_design'
  | 'broadcast'
  | 'payment_methods'
  | 'wallets'
  | 'transactions'
  | 'notifications'
  | 'audit_logs'
  | 'settings';

export interface AdminOverviewData {
  metrics: {
    grossRevenueMinor: number;
    netRevenueMinor: number;
    refundedMinor: number;
    supplierSpendMinor: number;
    currency: string;
    totalOrders: number;
    pendingPayments: number;
    completedOrders: number;
    failedOrders: number;
    customerCount: number;
    availableProducts: number;
    totalProducts: number;
  };
  orderPulse?: {
    all: number;
    paymentPending: number;
    paymentReview: number;
    paid: number;
    processing: number;
    delivered: number;
    failed: number;
    cancelled: number;
    refunded: number;
  };
  paymentPulse?: {
    pending: number;
    processing: number;
    review: number;
    completed: number;
    failed: number;
    cancelled: number;
    expired: number;
    refunded: number;
  };
  customerPulse?: {
    total: number;
    active: number;
    inactive: number;
    customers: number;
    allCustomers?: number;
    users?: number;
    admins?: number;
    superAdmins?: number;
  };
  integrations: Record<string, boolean>;
  recentOrders: Array<{
    orderCode: string;
    productName: string;
    amount: number;
    currency: string;
    status: string;
    customerEmail?: string | null;
    createdAt?: string;
  }>;
  recentActivity: Array<{
    _id: string;
    actor: string;
    action: string;
    entityType?: string;
    entityId?: string;
    createdAt?: string;
  }>;
}

export interface AdminAnalyticsData {
  range: 'today' | '7d' | '30d' | 'custom';
  from: string;
  to: string;
  granularity: 'hour' | 'day';
  summary: {
    salesMinor: number;
    refundsMinor: number;
    supplierMinor: number;
    netMinor: number;
    orderCount: number;
    deliveredCount: number;
    captureCount: number;
  };
  series: Array<{
    key: string;
    label: string;
    salesMinor: number;
    refundsMinor: number;
    supplierMinor: number;
    netMinor: number;
    orderCount: number;
    deliveredCount: number;
    captureCount: number;
  }>;
}

export interface AdminProductBulkTier {
  minQuantity: number;
  discountPercent?: number;
  unitPrice: number;
  supplierUnitPrice?: number;
}

export interface AdminProductItem {
  id: string;
  name: string;
  slug: string;
  shortDescription: string;
  description: string;
  descriptionFormat?: 'HTML' | 'TEXT' | 'MARKDOWN';
  instructions?: string;
  benefits: string[];
  image: string;
  imageUrl?: string;
  images?: string[];
  localImage?: string;
  imageSource?: 'SUPPLIER' | 'MANUAL' | 'NONE';
  externalEmojiId?: string;
  categorySlug?: string | null;
  providerName?: string | null;
  providerKey?: string | null;
  price: number;
  currency: string;
  compareAtPrice?: number | null;
  stockCount?: number;
  stockStatus?: 'IN_STOCK' | 'LIMITED' | 'OUT_OF_STOCK';
  availability: 'IN_STOCK' | 'LIMITED' | 'OUT_OF_STOCK';
  isAvailable?: boolean;
  durationDays?: number | null;
  warrantyEnabled?: boolean;
  warrantyDays?: number | null;
  bulkDiscountEnabled?: boolean;
  bulkPricingTiers?: AdminProductBulkTier[];
  deliveryType: 'LINK' | 'COUPON' | 'READY_ACCOUNT';
  deliveryInstructions: string;
  minQuantity?: number;
  maxQuantity?: number;
  isActive?: boolean;
  isPublished: boolean;
  websiteVisible?: boolean;
  visibleOnWebsite?: boolean;
  telegramVisible?: boolean;
  visibleOnTelegram?: boolean;
  isFeatured: boolean;
  isPopular: boolean;
  source: 'SUPPLIER' | 'MANUAL';
  supplierId?: string;
  externalProductId?: string;
  externalProductSlug?: string;
  externalProductCode?: string;
  productCode?: string;
  supplierPrice?: number;
  supplierCost: number;
  supplierCatalogPrice?: number;
  supplierActive?: boolean;
  profitMarginMinor: number;
  supplierRef: {
    provider?: string;
    providerId?: string;
    providerKey?: string;
    productId?: string;
    productSlug?: string;
    productCode?: string;
  };
  manualStockCount: number;
  salesCount: number;
  lastSyncedAt?: string | null;
  externalUpdatedAt?: string | null;
  manualOverrides?: {
    name: boolean;
    description: boolean;
    shortDescription: boolean;
    instructions: boolean;
    image: boolean;
    price: boolean;
    category?: boolean;
  };
}

export interface AdminCategoryItem {
  _id: string;
  id?: string;
  name: string;
  slug: string;
  description?: string;
  image?: string;
  icon?: string;
  sortOrder?: number;
  isActive?: boolean;
  isPublished: boolean;
  websiteVisible?: boolean;
  telegramVisible?: boolean;
  isProviderCategory?: boolean;
  productCount?: number;
  availableProductCount?: number;
}

export interface AdminSupplierItem {
  id: string;
  name: string;
  code: string;
  logo: string;
  type: 'API' | 'MANUAL';
  adapterKey: 'GG_SOMA' | 'CUSTOM_API' | 'MANUAL';
  baseUrl: string;
  hasCredentials: boolean;
  credentialHint: string;
  status: 'ACTIVE' | 'DISABLED' | 'DEGRADED' | 'UNCONFIGURED';
  isEnabled: boolean;
  cachedBalance: number;
  cachedCurrency: string;
  cachedBalanceAt?: string | null;
  lastHealthStatus: string;
  lastHealthAt?: string | null;
  lastSuccessfulSyncAt?: string | null;
  lastSyncAt?: string | null;
  lastSyncStatus: string;
  lastSyncError: string;
  productCount: number;
  inStockProductCount: number;
  outOfStockProductCount: number;
  notes: string;
}

export interface AdminSuppliersResponse {
  items: AdminSupplierItem[];
  summary: {
    totalSuppliers: number;
    activeSuppliers: number;
    apiSuppliers: number;
    manualSuppliers: number;
    totalWalletMinor: number;
    totalImportedProducts: number;
  };
}

export interface AdminSupplierApiLogItem {
  _id: string;
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  method: string;
  endpoint: string;
  action: string;
  statusCode: number;
  success: boolean;
  durationMs: number;
  requestId?: string;
  errorMessage?: string;
  createdAt?: string;
}

export interface AdminSupplierWalletsData {
  suppliers: AdminSupplierItem[];
  summary: {
    totalBalanceMinor: number;
    totalSpendMinor: number;
    chargeCount: number;
    lowBalanceCount: number;
  };
  recentCharges: Array<{
    _id: string;
    orderCode: string;
    reference?: string;
    amount: number;
    currency: string;
    note?: string;
    createdAt?: string;
  }>;
}

export interface AdminStockSyncData {
  configured: boolean;
  supplier: {
    id: string;
    name: string;
    code: string;
    status: string;
    lastSyncAt?: string | null;
    lastSuccessfulSyncAt?: string | null;
    lastSyncStatus: string;
    lastSyncError: string;
  };
  settings: {
    autoSyncEnabled: boolean;
    syncIntervalMinutes: number;
    publishNewProducts: boolean;
    fetchDetailsOnSync: boolean;
    defaultMarkupPercent: number;
  };
  metrics: {
    totalSupplierProducts: number;
    inStockCount: number;
    limitedCount: number;
    autoHiddenOutOfStockCount: number;
    websiteLiveCount: number;
    telegramLiveCount: number;
  };
  hiddenOutOfStockProducts: Array<{
    id: string;
    name: string;
    slug: string;
    providerName: string;
    stockCount: number;
    stockStatus: string;
    isActive: boolean;
    websiteVisible: boolean;
    telegramVisible: boolean;
    supplierActive: boolean;
    lastSyncedAt?: string | null;
  }>;
  runningSync?: SupplierSyncLogItem | null;
  recentSyncLogs: SupplierSyncLogItem[];
}

export type AdminOrderFilterView =
  | 'ALL'
  | 'SUPPLIER_FAILED'
  | 'MANUAL_REVIEW'
  | 'MANUAL_FULFILLMENT'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'REFUNDED';

export interface AdminOrderItem {
  orderCode: string;
  externalOrderId: string;
  userClerkId: string;
  customerName?: string | null;
  customerEmail?: string | null;
  telegramUserId?: string | null;
  telegramUsername?: string | null;
  channel?: 'website' | 'telegram';
  productName: string;
  productDurationDays?: number | null;
  quantity: number;
  amount: number;
  currency: string;
  paymentMethod?: string | null;
  paymentCode?: string | null;
  paymentStatus?: string | null;
  paymentVerificationSource?: string | null;
  paymentVerifiedAt?: string | null;
  paymentVerified?: boolean;
  canRetryFulfillment?: boolean;
  canManualFulfill?: boolean;
  canMarkManualReview?: boolean;
  canRefund?: boolean;
  canRetryWithGatewayVerify?: boolean;
  canReopenPayment?: boolean;
  status: string;
  fulfillmentStatus?: string;
  fulfillmentMethod?: 'SUPPLIER_API' | 'MANUAL_INVENTORY' | 'ADMIN_MANUAL' | null;
  manualDeliveryMethod?: 'REDEEM_CODE' | 'ACTIVATION_LINK' | 'ACCOUNT_DETAILS' | 'CUSTOM_INSTRUCTIONS' | null;
  refundStatus?: 'NONE' | 'REFUND_PENDING' | 'REFUNDED';
  emailNotificationStatus?: string;
  fulfilledBy?: string | null;
  fulfilledAt?: string | null;
  adminInternalNotes?: string | null;
  hasDelivery?: boolean;
  failureReason?: string | null;
  createdAt?: string;
  updatedAt?: string;
  supplierStatus?: {
    supplier: string;
    supplierOrderCode?: string | null;
    externalOrderId?: string | null;
    status: string;
    attempts: number;
    lastError?: string | null;
    supplierRequestId?: string | null;
  } | null;
}

export interface AdminOrderFulfillmentRecord {
  fulfillmentCode: string;
  method: string;
  manualDeliveryMethod?: string | null;
  status: string;
  deliveryInstructions?: string | null;
  adminInternalNotes?: string | null;
  performedBy: string;
  performedByRole?: string | null;
  supplierOrderCode?: string | null;
  supplierRequestId?: string | null;
  errorMessage?: string | null;
  emailNotificationId?: string | null;
  createdAt?: string;
  completedAt?: string | null;
}

export interface AdminOrderRefundRecord {
  refundCode: string;
  orderCode: string;
  originalPaidAmountMinor: number;
  refundAmountMinor: number;
  currency: string;
  destination: string;
  walletTransactionCode?: string | null;
  status: string;
  reason: string;
  performedBy: string;
  completedAt?: string | null;
  createdAt?: string;
}

export interface AdminOrderNotificationRecord {
  _id?: string;
  type: string;
  title: string;
  body?: string | null;
  channels?: string[];
  emailTo?: string | null;
  emailStatus?: string;
  emailAttempts?: number;
  emailLastError?: string | null;
  emailSentAt?: string | null;
  createdAt?: string;
}

export interface AdminOrderDetailResponse {
  order: AdminOrderItem & {
    history: Array<{ status: string; at?: string; note?: string | null; actor?: string }>;
    hasDelivery: boolean;
    deliveredAt?: string | null;
    refundReason?: string | null;
    refundedAt?: string | null;
    canRetryWithGatewayVerify?: boolean;
    canReopenPayment?: boolean;
  };
  paymentVerification: {
    verified: boolean;
    alreadyRefunded: boolean;
    paymentCode: string | null;
    paymentMethod: string | null;
    verificationSource: string | null;
    verifiedAt: string | null;
    reference: string | null;
    amount: number | null;
    latestPaymentStatus: string | null;
    latestPaymentMethod: string | null;
    latestPaymentSid: string | null;
  };
  payments: Array<{
    paymentCode: string;
    method: string;
    status: string;
    amount: number;
    currency: string;
    reference?: string | null;
    providerSid?: string | null;
    verificationSource?: string | null;
    verifiedBy?: string | null;
    verifiedAt?: string | null;
    paidAt?: string | null;
    providerResponseCode?: string | null;
    providerResponseMessage?: string | null;
    createdAt?: string;
  }>;
  supplierOrder: {
    supplier: string;
    externalOrderId: string;
    supplierOrderCode?: string | null;
    productId?: string | null;
    quantity: number;
    amount?: number | null;
    status: string;
    attempts: number;
    lastError?: string | null;
    supplierRequestId?: string | null;
    retryHistory?: Array<{
      attemptNumber: number;
      requestedBy?: string;
      requestedAt?: string;
      externalOrderId?: string;
      supplierProductId?: string;
      supplierOrderCode?: string;
      requestId?: string;
      outcome: string;
      responseSummary?: string;
      errorMessage?: string;
    }>;
    createdAt?: string;
    updatedAt?: string;
  } | null;
  fulfillments?: AdminOrderFulfillmentRecord[];
  refund?: AdminOrderRefundRecord | null;
  notifications?: AdminOrderNotificationRecord[];
  transactions: Array<{
    type: string;
    method?: string | null;
    reference?: string | null;
    amount: number;
    currency: string;
    note?: string | null;
    createdAt?: string;
  }>;
  auditLogs: AdminAuditLogItem[];
  supplierApiLogs: Array<{
    method: string;
    endpoint: string;
    action: string;
    statusCode: number;
    success: boolean;
    durationMs: number;
    requestId?: string;
    errorMessage?: string;
    createdAt?: string;
  }>;
}

export interface AdminOrderFulfillmentHistoryResponse extends AdminOrderDetailResponse {
  orderCode: string;
  timeline: Array<{
    source: 'ORDER' | 'FULFILLMENT' | 'SUPPLIER_RETRY' | 'REFUND' | 'EMAIL' | 'AUDIT';
    title: string;
    detail?: string | null;
    actor?: string | null;
    status?: string | null;
    at: string;
  }>;
}

export interface AdminPaymentItem {
  _id: string;
  paymentCode: string;
  orderCode: string;
  userClerkId: string;
  method: 'EVC_PLUS' | 'BINANCE' | 'SIFALO_PAY';
  binanceMode?: string | null;
  sifaloGateway?: string | null;
  sifaloPaymentType?: string | null;
  status: string;
  amount: number;
  currency: string;
  reference?: string | null;
  providerSid?: string | null;
  providerResponseCode?: string | null;
  providerResponseMessage?: string | null;
  transactionId?: string;
  ledgerTransactionId?: string | null;
  payerPhone?: string | null;
  network?: string | null;
  customerClaim?: {
    reference?: string;
    payerPhone?: string;
    txHash?: string;
    network?: string;
    proofNote?: string;
  };
  verifiedBy?: string | null;
  verificationSource?: string | null;
  verifiedAt?: string | null;
  paidAt?: string | null;
  paymentDate?: string | null;
  createdAt?: string;
  customer?: {
    clerkUserId: string;
    email: string | null;
    fullName: string | null;
    phone: string | null;
    telegramId?: string | null;
    telegramUsername?: string | null;
  };
}

export interface AdminAccountCounts {
  all: number;
  customers: number;
  users: number;
  admins: number;
  superAdmins: number;
  active: number;
  suspended: number;
}

export interface AdminUserItem {
  _id: string;
  clerkUserId: string;
  authSource?: 'CLERK' | 'TELEGRAM';
  websiteLinked?: boolean;
  email?: string;
  fullName?: string;
  phone?: string;
  avatarUrl?: string;
  role: AccountRole;
  accountCategory?: AccountRole;
  isSelf?: boolean;
  isActive: boolean;
  purchaseCount?: number;
  orderCount?: number;
  totalSpendMinor?: number;
  telegramId?: string | null;
  telegramUsername?: string | null;
  telegramChatId?: string | null;
  telegramAdminAllowed?: boolean;
  roleAssignedAt?: string | null;
  roleAssignedBy?: string | null;
  createdAt?: string;
}

export interface AdminAccountsPagedResponse {
  items: AdminUserItem[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
  counts?: AdminAccountCounts;
}

export interface SupplierSyncLogItem {
  _id: string;
  syncId: string;
  supplierCode: string;
  trigger: 'INITIAL' | 'MANUAL' | 'SCHEDULED';
  status: 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'FAILED';
  triggeredBy: string;
  startedAt: string;
  completedAt?: string | null;
  durationMs?: number | null;
  providersFound: number;
  productsFetched: number;
  detailsTotal: number;
  detailsFetched: number;
  createdCount: number;
  updatedCount: number;
  deactivatedCount: number;
  reactivatedCount: number;
  errorCount: number;
  errorMessage?: string;
  sampleChanges?: Array<{
    slug?: string;
    name?: string;
    action?: string;
    detail?: string;
  }>;
}

export interface SupplierStatusData {
  configured: boolean;
  supplier: {
    name: string;
    code: string;
    baseUrl?: string;
    isEnabled: boolean;
    cachedBalance: number;
    cachedCurrency: string;
    cachedBalanceAt?: string;
    lastHealthStatus: string;
    lastHealthAt?: string;
    lastSyncAt?: string;
    lastSyncStatus?: string;
    lastSyncError?: string;
    lastSyncStats?: Record<string, unknown> | null;
  };
  health: Record<string, unknown> | null;
  balance: { amountMinor: number; currency: string } | null;
  usage: Record<string, unknown> | null;
  syncSettings?: {
    autoSyncEnabled: boolean;
    syncIntervalMinutes: number;
    publishNewProducts: boolean;
    fetchDetailsOnSync: boolean;
    defaultMarkupPercent: number;
    connectionInfo?: {
      configured: boolean;
      baseUrl: string;
      authMode: string;
      standardRateLimitPerMin: number;
      orderRateLimitPerMin: number;
    };
  };
  catalogStats?: {
    totalImported: number;
    activeInSupplier: number;
    publishedCount: number;
    withImageCount: number;
  };
  runningSync?: SupplierSyncLogItem | null;
  recentSyncLogs?: SupplierSyncLogItem[];
}

export interface AdminTransactionItem {
  _id: string;
  orderCode: string;
  paymentCode?: string;
  type: string;
  method?: string;
  reference?: string;
  amount: number;
  currency: string;
  customerEmail?: string | null;
  customerName?: string | null;
  note?: string;
  createdAt?: string;
}

export interface AdminAlertItem {
  _id: string;
  type: string;
  title: string;
  body?: string;
  isRead?: boolean;
  createdAt?: string;
}

export interface AdminAuditLogItem {
  _id: string;
  actor: string;
  actorRole?: string;
  action: string;
  entityType?: string;
  entityId?: string;
  meta?: Record<string, unknown>;
  createdAt?: string;
}
