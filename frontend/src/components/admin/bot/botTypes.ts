export type BotLocale = 'en' | 'so' | 'ar';
export type BotKeyboardType = 'INLINE' | 'REPLY';
export type BotButtonActionType =
  | 'PRODUCTS'
  | 'CATEGORIES'
  | 'SEARCH'
  | 'ORDERS'
  | 'ACCOUNT'
  | 'DEPOSIT_CHECKOUT'
  | 'HELP'
  | 'UPDATES'
  | 'BOT_POLICY'
  | 'LANGUAGE'
  | 'CUSTOM_URL';

export interface BotMenuButtonConfig {
  id: string;
  label: string;
  labelSo?: string;
  labelAr?: string;
  emoji?: string;
  actionType: BotButtonActionType;
  actionValue?: string;
  row: number;
  order: number;
  visible: boolean;
  section: 'main_menu' | 'quick_actions';
}

export interface BotCommandConfig {
  command: string;
  description: string;
  descriptionSo?: string;
  descriptionAr?: string;
  enabled: boolean;
  visibleInMenu: boolean;
  locked: boolean;
}

export interface TelegramDestinationConfig {
  chatId: string;
  username: string;
  title: string;
  inviteLink: string;
}

export interface DestinationVerifyDetail {
  configured: boolean;
  chatId?: string | null;
  username?: string | null;
  title?: string | null;
  chatType?: string | null;
  botIsAdmin: boolean;
  botStatus?: string | null;
  missingPermissions: string[];
  error?: string | null;
}

export interface CustomerAccessVerification {
  status: 'UNVERIFIED' | 'VERIFIED' | 'FAILED';
  checkedAt: string | null;
  group: DestinationVerifyDetail | null;
  channel: DestinationVerifyDetail | null;
  summaryError: string | null;
}

export interface UpdatesChannelConfig {
  enabled: boolean;
  chatId: string;
  username: string;
  title: string;
  inviteLink: string;
  autoAnnounceNewProducts: boolean;
  autoAnnounceRestock: boolean;
  autoAnnounceSoldOut: boolean;
  autoAnnouncePromotions: boolean;
  autoPublishCatalogAfterSync: boolean;
  catalogHeaderTitle: string;
  lastCatalogPublishedAt: string | null;
  lastCatalogMessageIds: number[];
  lastCatalogProductCount: number;
  verification: DestinationVerifyDetail | null;
  verificationCheckedAt: string | null;
}

export interface PurchaseNotificationsConfig {
  enabled: boolean;
  usePublicGroup: boolean;
  targetChatId: string;
  template: string;
  lastSentAt: string | null;
  totalSentCount: number;
}

export interface TelegramAnnouncementLogItem {
  _id: string;
  type:
    | 'PURCHASE_NOTIFICATION'
    | 'NEW_PRODUCT'
    | 'RESTOCK'
    | 'SOLD_OUT'
    | 'AVAILABLE_CATALOG'
    | 'CUSTOM_ANNOUNCEMENT';
  productId?: string;
  orderCode?: string;
  targetChatId: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  messageIds: number[];
  messageCount: number;
  productCount?: number;
  summary?: string;
  errorMessage?: string;
  createdByClerkId: string;
  completedAt?: string | null;
  createdAt?: string;
}

export interface AvailableCatalogPreviewData {
  totalProducts: number;
  categoryCount: number;
  messages: string[];
  generatedAt: string;
}

export interface BotConfigPayload {
  configVersion: number;
  updatedAt?: string;
  updatedByClerkId?: string;
  identity: {
    tokenConfigured: boolean;
    botId: string;
    botUsername: string;
    botFirstName: string;
    descriptionText: string;
    connectionStatus: 'CONNECTED' | 'UNCONFIGURED' | 'ERROR';
    connectionError: string;
    lastHealthCheckAt: string | null;
    lastCommandsSyncAt: string | null;
  };
  menuLayout: {
    keyboardType: BotKeyboardType;
    buttons: BotMenuButtonConfig[];
  };
  productBrowsing: {
    browseMethod: 'CATEGORIES_FIRST' | 'ALL_PRODUCTS';
    categoriesPerRow: number;
    productsPerPage: number;
    categoryOrder: string[];
    showDescription: boolean;
    showStockStatus: boolean;
    showDeliveryType: boolean;
    purchaseButtonLabel: string;
  };
  welcomeMessage: {
    parseMode: 'HTML' | 'Markdown';
    defaultLanguage: BotLocale;
    enabledLanguages: BotLocale[];
    messages: {
      en: string;
      so: string;
      ar: string;
    };
  };
  botCommands: BotCommandConfig[];
  helpAndPolicy: {
    helpText: { en: string; so: string; ar: string };
    policyText: { en: string; so: string; ar: string };
  };
  groupsAndChannels: {
    publicGroup: TelegramDestinationConfig;
    publicChannel: TelegramDestinationConfig;
    groupConfigured: boolean;
    channelConfigured: boolean;
  };
  customerAccess: {
    requireMandatoryJoin: boolean;
    requirePublicGroup: boolean;
    requirePublicChannel: boolean;
    verification?: CustomerAccessVerification;
  };
  updatesChannel?: UpdatesChannelConfig;
  purchaseNotifications?: PurchaseNotificationsConfig;
  telemetry: {
    totalInteractions: number;
    lastInteractionAt: string | null;
    commandCounts: Record<string, number>;
  };
}

export interface BotUpdateCycleSummary {
  refNumber: number;
  status: 'INACTIVE' | 'PREPARING' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED' | 'FAILED';
  promptMessage?: string;
  eligibleCount: number;
  restartedCount: number;
  pendingCount: number;
  startedByClerkId?: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface BotAudienceCounts {
  allSubscribers: number;
  active30d: number;
  linkedCustomers: number;
  unlinkedSubscribers: number;
  blockedCount: number;
}

export interface BotStudioStateResponse {
  config: BotConfigPayload;
  categories: Array<{
    id: string;
    name: string;
    slug: string;
    icon?: string;
  }>;
  audienceCounts: BotAudienceCounts;
  updateCycle: {
    current: BotUpdateCycleSummary;
    history: BotUpdateCycleSummary[];
  };
  recentAuditLogs: Array<{
    _id: string;
    actor: string;
    action: string;
    entityType?: string;
    entityId?: string;
    meta?: Record<string, unknown>;
    createdAt?: string;
  }>;
  recentAnnouncements?: TelegramAnnouncementLogItem[];
  telegramSync?: {
    commandsSynced: boolean;
    descriptionSynced: boolean;
    warnings: string[];
  };
}

export type BroadcastAudienceType =
  | 'ALL_SUBSCRIBERS'
  | 'ACTIVE_30D'
  | 'LINKED_CUSTOMERS'
  | 'UNLINKED_SUBSCRIBERS';

export interface BroadcastJobItem {
  _id: string;
  jobCode: string;
  createdByClerkId: string;
  format: 'HTML' | 'Markdown';
  message: string;
  mediaType: 'NONE' | 'PHOTO';
  mediaUrl?: string;
  buttons: Array<{ text: string; actionType: 'URL' | 'CALLBACK'; value: string }>;
  audience: BroadcastAudienceType;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'CANCELLED' | 'FAILED';
  totalRecipients: number;
  acceptedByTelegramCount: number;
  failedCount: number;
  pendingCount: number;
  failures?: Array<{ tgUserId: string; errorCode?: number; reason: string; at?: string }>;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt?: string;
}

export const BUTTON_ACTION_OPTIONS: Array<{
  value: BotButtonActionType;
  label: string;
  hint: string;
}> = [
  { value: 'PRODUCTS', label: 'Browse Products', hint: 'Opens storefront categories or product list' },
  { value: 'CATEGORIES', label: 'Product Categories', hint: 'Displays ordered store categories' },
  { value: 'SEARCH', label: 'Search Products', hint: 'Prompts customer for product search query' },
  { value: 'ORDERS', label: 'My Orders', hint: 'Lists customer SSoma orders & deliveries' },
  { value: 'ACCOUNT', label: 'My Profile & Link', hint: 'Shows linked SSoma Clerk account status' },
  { value: 'DEPOSIT_CHECKOUT', label: 'Checkout & Pay', hint: 'EVC Plus, Binance & Sifalo Pay guide' },
  { value: 'HELP', label: 'Help & Support', hint: 'Displays support desk & customer guide' },
  { value: 'UPDATES', label: 'Latest Updates', hint: 'Shows updates channel & live in-stock drops' },
  { value: 'BOT_POLICY', label: 'Bot Policy', hint: 'Shows store delivery & privacy rules' },
  { value: 'LANGUAGE', label: 'Language Selector', hint: 'Switches EN / Somali / Arabic menu' },
  { value: 'CUSTOM_URL', label: 'Custom Link (URL)', hint: 'Opens an HTTPS webpage from button tap' },
];
