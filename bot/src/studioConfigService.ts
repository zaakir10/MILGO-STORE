import type { SsomaBackendClient } from './apiClient.js';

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

export interface RuntimeMenuButton {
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

export interface RuntimeBotCommand {
  command: string;
  description: string;
  descriptionSo?: string;
  descriptionAr?: string;
  enabled: boolean;
  visibleInMenu: boolean;
  locked: boolean;
}

export interface RuntimeBotConfig {
  configVersion: number;
  identity: {
    botFirstName: string;
    botUsername: string;
  };
  menuLayout: {
    keyboardType: BotKeyboardType;
    buttons: RuntimeMenuButton[];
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
  botCommands: RuntimeBotCommand[];
  helpAndPolicy: {
    helpText: { en: string; so: string; ar: string };
    policyText: { en: string; so: string; ar: string };
  };
  customerAccess: {
    requireMandatoryJoin: boolean;
    requirePublicGroup: boolean;
    requirePublicChannel: boolean;
  };
  updatesChannel?: {
    enabled: boolean;
    title: string;
    username: string;
    joinUrl: string | null;
  };
}

export interface AccessEvaluationResult {
  allowed: boolean;
  reason:
    | 'MANDATORY_JOIN_REQUIRED'
    | 'MANDATORY_JOIN_UNVERIFIABLE'
    | 'UPDATE_CYCLE_RESTART_REQUIRED'
    | null;
  language: BotLocale;
  mandatoryJoin: {
    required: boolean;
    requireGroup?: boolean;
    requireChannel?: boolean;
    allVerified?: boolean;
    requirements?: Array<{
      kind: 'group' | 'channel';
      title: string;
      joinUrl: string | null;
      joined: boolean;
      status: string;
      error?: string;
    }>;
    missing: Array<{
      kind: 'group' | 'channel';
      title: string;
      joinUrl: string | null;
      status: string;
      error?: string;
    }>;
  };
  updateCycle: {
    active: boolean;
    refNumber: number;
    needsRestart: boolean;
    promptMessage: string;
  };
}

export const FALLBACK_RUNTIME_CONFIG: RuntimeBotConfig = {
  configVersion: 1,
  identity: {
    botFirstName: 'SSoma Store Bot',
    botUsername: '',
  },
  menuLayout: {
    keyboardType: 'INLINE',
    buttons: [
      {
        id: 'btn_products',
        label: 'Products',
        labelSo: 'Alaabta',
        labelAr: 'المنتجات',
        emoji: '🛍',
        actionType: 'PRODUCTS',
        row: 0,
        order: 0,
        visible: true,
        section: 'main_menu',
      },
      {
        id: 'btn_orders',
        label: 'My Orders',
        labelSo: 'Dalabyadayda',
        labelAr: 'طلباتي',
        emoji: '📦',
        actionType: 'ORDERS',
        row: 0,
        order: 1,
        visible: true,
        section: 'main_menu',
      },
      {
        id: 'btn_account',
        label: 'My Account',
        labelSo: 'Akoonkayga',
        labelAr: 'حسابي',
        emoji: '👤',
        actionType: 'ACCOUNT',
        row: 1,
        order: 0,
        visible: true,
        section: 'main_menu',
      },
      {
        id: 'btn_support',
        label: 'Support',
        labelSo: 'Caawimo',
        labelAr: 'الدعم',
        emoji: '💬',
        actionType: 'HELP',
        row: 1,
        order: 1,
        visible: true,
        section: 'main_menu',
      },
    ],
  },
  productBrowsing: {
    browseMethod: 'ALL_PRODUCTS',
    categoriesPerRow: 2,
    productsPerPage: 6,
    categoryOrder: [],
    showDescription: true,
    showStockStatus: true,
    showDeliveryType: true,
    purchaseButtonLabel: 'Buy Now',
  },
  welcomeMessage: {
    parseMode: 'HTML',
    defaultLanguage: 'en',
    enabledLanguages: ['en', 'so', 'ar'],
    messages: {
      en: '<b>SSoma — Digital Products</b>\n\nWelcome, {first_name}! Browse digital products and complete your purchase in seconds.',
      so: '<b>Ku soo dhowow {store_name}, {first_name}!</b>\n\nKa iibso alaabta diijitaalka ah si fudud oo degdeg ah.',
      ar: '<b>مرحباً بك في {store_name}</b>\n\nتصفح المنتجات الرقمية بكل سهولة.',
    },
  },
  botCommands: [
    { command: 'start', description: 'Refresh store menu', enabled: true, visibleInMenu: true, locked: true },
    { command: 'language', description: 'Change language', enabled: true, visibleInMenu: true, locked: true },
    { command: 'link', description: 'Link SSoma account', enabled: true, visibleInMenu: true, locked: true },
    { command: 'products', description: 'Browse catalog', enabled: true, visibleInMenu: true, locked: false },
    { command: 'categories', description: 'Browse categories', enabled: true, visibleInMenu: true, locked: false },
    { command: 'search', description: 'Search products', enabled: true, visibleInMenu: true, locked: false },
    { command: 'orders', description: 'My orders', enabled: true, visibleInMenu: true, locked: false },
    { command: 'account', description: 'Account status', enabled: true, visibleInMenu: true, locked: false },
    { command: 'support', description: 'Customer support', enabled: true, visibleInMenu: true, locked: false },
    { command: 'updates', description: 'Latest updates & restocks', enabled: true, visibleInMenu: true, locked: false },
    { command: 'policy', description: 'Bot policy', enabled: true, visibleInMenu: true, locked: false },
  ],
  helpAndPolicy: {
    helpText: {
      en: 'Include your Order Code when contacting support.',
      so: 'Soo raaci Lambarka Dalabkaaga.',
      ar: 'يرجى إرفاق رقم الطلب.',
    },
    policyText: {
      en: '<b>SSoma Bot Policy</b>\n\nAll deliveries stay strictly encrypted and visible only inside your private Telegram chat or SSoma web dashboard.',
      so: '<b>Shuruucda Bot-ka SSoma</b>\n\nAlaabtaada waa sir kuu gaar ah.',
      ar: '<b>سياسة متجر SSoma</b>\n\nيتم التسليم بسرية تامة.',
    },
  },
  customerAccess: {
    requireMandatoryJoin: false,
    requirePublicGroup: false,
    requirePublicChannel: false,
  },
  updatesChannel: {
    enabled: false,
    title: 'SSoma Updates Channel',
    username: '',
    joinUrl: null,
  },
};

export class StudioConfigService {
  private cached: RuntimeBotConfig | null = null;
  private expiresAt = 0;
  private readonly ttlMs: number;

  constructor(private readonly api: SsomaBackendClient, ttlMs = 15_000) {
    this.ttlMs = ttlMs;
  }

  invalidate(): void {
    this.cached = null;
    this.expiresAt = 0;
  }

  async getConfig(forceRefresh = false): Promise<RuntimeBotConfig> {
    if (!forceRefresh && this.cached && Date.now() < this.expiresAt) {
      return this.cached;
    }

    try {
      const remote = await this.api.request<RuntimeBotConfig>({
        path: '/api/v1/bot/studio/config',
      });
      this.cached = remote;
      this.expiresAt = Date.now() + this.ttlMs;
      return remote;
    } catch {
      return this.cached ?? FALLBACK_RUNTIME_CONFIG;
    }
  }
}
