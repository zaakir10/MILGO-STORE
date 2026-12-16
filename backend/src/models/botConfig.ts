import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

export type BotKeyboardType = 'INLINE' | 'REPLY';

export type BotButtonActionType =
  | 'PRODUCTS'
  | 'CATEGORIES'
  | 'SEARCH'
  | 'ORDERS'
  | 'ACCOUNT'
  | 'DEPOSIT_CHECKOUT'
  | 'HELP'
  | 'BOT_POLICY'
  | 'LANGUAGE'
  | 'UPDATES'
  | 'CUSTOM_URL';

export type BotLocale = 'en' | 'so' | 'ar';
export type BotMessageParseMode = 'HTML' | 'Markdown';
export type BotBrowseMethod = 'CATEGORIES_FIRST' | 'ALL_PRODUCTS';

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

export const DEFAULT_PURCHASE_NOTIFICATION_TEMPLATE = [
  '🎉 New Purchase!',
  '',
  '▪️ Service: {providerName}',
  '👤 By: {maskedCustomerIdentifier}',
  '🛍 Plan: {productName}',
  '🔖 Order No.: {orderNumber}',
  'QTY: {quantity}',
  '📈 Total Purchase: {formattedTotal}',
].join('\n');

export const DEFAULT_BOT_MENU_BUTTONS: BotMenuButtonConfig[] = [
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
];

export const DEFAULT_BOT_COMMANDS: BotCommandConfig[] = [
  {
    command: 'start',
    description: 'Refresh store menu & welcome',
    descriptionSo: 'Dib u fur liiska dukaanka',
    descriptionAr: 'تحديث قائمة المتجر',
    enabled: true,
    visibleInMenu: true,
    locked: true,
  },
  {
    command: 'language',
    description: 'Change bot language',
    descriptionSo: 'Beddel luqadda',
    descriptionAr: 'تغيير اللغة',
    enabled: true,
    visibleInMenu: true,
    locked: true,
  },
  {
    command: 'link',
    description: 'Link your SSoma web account',
    descriptionSo: 'Ku xidh akoonkaaga SSoma',
    descriptionAr: 'ربط حسابك في المنصة',
    enabled: true,
    visibleInMenu: true,
    locked: true,
  },
  {
    command: 'products',
    description: 'Browse digital catalog',
    descriptionSo: 'Daawo alaabta diijitaalka ah',
    descriptionAr: 'تصفح المنتجات الرقمية',
    enabled: true,
    visibleInMenu: true,
    locked: false,
  },
  {
    command: 'categories',
    description: 'Browse product categories',
    descriptionSo: 'Daawo qaybaha alaabta',
    descriptionAr: 'تصفح فئات المنتجات',
    enabled: true,
    visibleInMenu: true,
    locked: false,
  },
  {
    command: 'search',
    description: 'Search products by name',
    descriptionSo: 'Raadi magaca alaabta',
    descriptionAr: 'البحث عن المنتجات',
    enabled: true,
    visibleInMenu: true,
    locked: false,
  },
  {
    command: 'orders',
    description: 'View your orders & deliveries',
    descriptionSo: 'Eeg dalabyadaada',
    descriptionAr: 'عرض طلباتك',
    enabled: true,
    visibleInMenu: true,
    locked: false,
  },
  {
    command: 'account',
    description: 'View linked SSoma profile',
    descriptionSo: 'Eeg xaaladda akoonka',
    descriptionAr: 'عرض حالة الحساب',
    enabled: true,
    visibleInMenu: true,
    locked: false,
  },
  {
    command: 'support',
    description: 'Contact SSoma customer support',
    descriptionSo: 'La xidhiidh taageerada',
    descriptionAr: 'التواصل مع الدعم',
    enabled: true,
    visibleInMenu: true,
    locked: false,
  },
  {
    command: 'policy',
    description: 'View store & delivery policy',
    descriptionSo: 'Eeg siyaasadda dukaanka',
    descriptionAr: 'عرض سياسة المتجر',
    enabled: true,
    visibleInMenu: true,
    locked: false,
  },
];

export const DEFAULT_WELCOME_MESSAGES = {
  en: '<b>Welcome to {store_name}, {first_name}!</b>\n\nBrowse digital products with instant delivery. Choose an option below to get started.',
  so: '<b>Ku soo dhowow {store_name}, {first_name}!</b>\n\nKa iibso alaabta diijitaalka ah adigoo helaya adeeg degdeg ah. Dooro mid ka mid ah badhamada hoose.',
  ar: '<b>مرحباً بك في {store_name} يا {first_name}!</b>\n\nتصفح المنتجات الرقمية مع تسليم فوري. اختر من القائمة أدناه للبدء.',
};

export const DEFAULT_HELP_TEXT = {
  en: '<b>SSoma Customer Support</b>\n\nInclude your Order Code (<code>SSM-...</code>) when requesting assistance. Never share passwords or confidential delivery credentials.',
  so: '<b>Taageerada Macaamiisha SSoma</b>\n\nFadlan soo raaci Lambarka Dalabka (<code>SSM-...</code>) marka aad caawimo codsanayso.',
  ar: '<b>دعم عملاء SSoma</b>\n\nيرجى إرفاق رقم الطلب (<code>SSM-...</code>) عند طلب المساعدة.',
};

export const DEFAULT_POLICY_TEXT = {
  en: '<b>SSoma Store & Delivery Policy</b>\n\n1. Digital credentials are delivered solely inside your authenticated account or verified private Telegram chat.\n2. Payments undergo strict server-side verification prior to automated or queued fulfillment.\n3. Report delivery issues within 24 hours with your Order Code.',
  so: '<b>Siyaasadda Dukaanka & Gaarsiinta SSoma</b>\n\n1. Alaabta diijitaalka ah waxaa laguugu soo dirayaa kaliya sheekada gaarka ah ee bot-ka ama akoonkaaga.\n2. Lacag-bixinta waa la xaqiijiyaa ka hor intaan alaabta la dirin.',
  ar: '<b>سياسة المتجر والتسليم في SSoma</b>\n\n1. يتم تسليم المنتجات الرقمية داخل حسابك الموثق أو الدردشة الخاصة فقط.\n2. تخضع المدفوعات للتحقق من جانب الخادم قبل التسليم.',
};

const botMenuButtonSchema = new Schema(
  {
    id: { type: String, required: true },
    label: { type: String, required: true, trim: true, maxlength: 64 },
    labelSo: { type: String, trim: true, maxlength: 64, default: '' },
    labelAr: { type: String, trim: true, maxlength: 64, default: '' },
    emoji: { type: String, trim: true, maxlength: 16, default: '' },
    actionType: {
      type: String,
      enum: [
        'PRODUCTS',
        'CATEGORIES',
        'SEARCH',
        'ORDERS',
        'ACCOUNT',
        'DEPOSIT_CHECKOUT',
        'HELP',
        'BOT_POLICY',
        'LANGUAGE',
        'UPDATES',
        'CUSTOM_URL',
      ],
      required: true,
    },
    actionValue: { type: String, trim: true, maxlength: 300, default: '' },
    row: { type: Number, required: true, min: 0, max: 24 },
    order: { type: Number, required: true, min: 0, max: 8 },
    visible: { type: Boolean, default: true },
    section: { type: String, enum: ['main_menu', 'quick_actions'], default: 'main_menu' },
  },
  { _id: false },
);

const botCommandSchema = new Schema(
  {
    command: { type: String, required: true, trim: true, lowercase: true, maxlength: 32 },
    description: { type: String, required: true, trim: true, maxlength: 256 },
    descriptionSo: { type: String, trim: true, maxlength: 256, default: '' },
    descriptionAr: { type: String, trim: true, maxlength: 256, default: '' },
    enabled: { type: Boolean, default: true },
    visibleInMenu: { type: Boolean, default: true },
    locked: { type: Boolean, default: false },
  },
  { _id: false },
);

const telegramDestinationSchema = new Schema(
  {
    chatId: { type: String, trim: true, default: '' },
    username: { type: String, trim: true, default: '' },
    title: { type: String, trim: true, default: '' },
    inviteLink: { type: String, trim: true, default: '' },
  },
  { _id: false },
);

const destinationVerifyDetailSchema = new Schema(
  {
    configured: { type: Boolean, default: false },
    chatId: { type: String, default: null },
    username: { type: String, default: null },
    title: { type: String, default: null },
    chatType: { type: String, default: null },
    botIsAdmin: { type: Boolean, default: false },
    botStatus: { type: String, default: null },
    missingPermissions: [{ type: String }],
    error: { type: String, default: null },
  },
  { _id: false },
);

const botConfigSchema = new Schema(
  {
    _id: { type: String, default: '_ssoma_bot' },
    configVersion: { type: Number, default: 1, min: 1 },
    updatedByClerkId: { type: String, default: '' },
    identity: {
      botId: { type: String, default: '' },
      botUsername: { type: String, default: '' },
      botFirstName: { type: String, default: 'SSoma Store Bot' },
      descriptionText: {
        type: String,
        trim: true,
        maxlength: 512,
        default:
          'Official SSoma digital products bot — browse subscriptions, gift cards, and verify orders securely.',
      },
      connectionStatus: {
        type: String,
        enum: ['CONNECTED', 'UNCONFIGURED', 'ERROR'],
        default: 'UNCONFIGURED',
      },
      connectionError: { type: String, default: '' },
      lastHealthCheckAt: { type: Date, default: null },
      lastCommandsSyncAt: { type: Date, default: null },
    },
    menuLayout: {
      keyboardType: { type: String, enum: ['INLINE', 'REPLY'], default: 'INLINE' },
      buttons: { type: [botMenuButtonSchema], default: () => DEFAULT_BOT_MENU_BUTTONS },
    },
    productBrowsing: {
      browseMethod: {
        type: String,
        enum: ['CATEGORIES_FIRST', 'ALL_PRODUCTS'],
        default: 'ALL_PRODUCTS',
      },
      categoriesPerRow: { type: Number, default: 2, min: 1, max: 3 },
      productsPerPage: { type: Number, default: 6, min: 2, max: 12 },
      categoryOrder: [{ type: String }],
      showDescription: { type: Boolean, default: true },
      showStockStatus: { type: Boolean, default: true },
      showDeliveryType: { type: Boolean, default: true },
      purchaseButtonLabel: { type: String, trim: true, maxlength: 48, default: 'Buy Now' },
    },
    welcomeMessage: {
      parseMode: { type: String, enum: ['HTML', 'Markdown'], default: 'HTML' },
      defaultLanguage: { type: String, enum: ['en', 'so', 'ar'], default: 'en' },
      enabledLanguages: {
        type: [{ type: String, enum: ['en', 'so', 'ar'] }],
        default: ['en', 'so', 'ar'],
      },
      messages: {
        en: { type: String, maxlength: 3500, default: DEFAULT_WELCOME_MESSAGES.en },
        so: { type: String, maxlength: 3500, default: DEFAULT_WELCOME_MESSAGES.so },
        ar: { type: String, maxlength: 3500, default: DEFAULT_WELCOME_MESSAGES.ar },
      },
    },
    botCommands: { type: [botCommandSchema], default: () => DEFAULT_BOT_COMMANDS },
    helpAndPolicy: {
      helpText: {
        en: { type: String, maxlength: 2500, default: DEFAULT_HELP_TEXT.en },
        so: { type: String, maxlength: 2500, default: DEFAULT_HELP_TEXT.so },
        ar: { type: String, maxlength: 2500, default: DEFAULT_HELP_TEXT.ar },
      },
      policyText: {
        en: { type: String, maxlength: 2500, default: DEFAULT_POLICY_TEXT.en },
        so: { type: String, maxlength: 2500, default: DEFAULT_POLICY_TEXT.so },
        ar: { type: String, maxlength: 2500, default: DEFAULT_POLICY_TEXT.ar },
      },
    },
    groupsAndChannels: {
      publicGroup: { type: telegramDestinationSchema, default: () => ({}) },
      publicChannel: { type: telegramDestinationSchema, default: () => ({}) },
    },
    updatesChannel: {
      enabled: { type: Boolean, default: false },
      chatId: { type: String, trim: true, default: '' },
      username: { type: String, trim: true, default: '' },
      title: { type: String, trim: true, default: '' },
      inviteLink: { type: String, trim: true, default: '' },
      autoAnnounceNewProducts: { type: Boolean, default: true },
      autoAnnounceRestock: { type: Boolean, default: true },
      autoAnnounceSoldOut: { type: Boolean, default: false },
      autoAnnouncePromotions: { type: Boolean, default: false },
      autoPublishCatalogAfterSync: { type: Boolean, default: false },
      catalogHeaderTitle: { type: String, trim: true, maxlength: 120, default: '📦 Available Products' },
      lastCatalogPublishedAt: { type: Date, default: null },
      lastCatalogMessageIds: [{ type: Number }],
      lastCatalogProductCount: { type: Number, default: 0 },
      verification: { type: destinationVerifyDetailSchema, default: null },
      verificationCheckedAt: { type: Date, default: null },
    },
    purchaseNotifications: {
      enabled: { type: Boolean, default: false },
      usePublicGroup: { type: Boolean, default: true },
      targetChatId: { type: String, trim: true, default: '' },
      template: {
        type: String,
        maxlength: 2000,
        default: DEFAULT_PURCHASE_NOTIFICATION_TEMPLATE,
      },
      lastSentAt: { type: Date, default: null },
      totalSentCount: { type: Number, default: 0 },
    },
    customerAccess: {
      requireMandatoryJoin: { type: Boolean, default: false },
      requirePublicGroup: { type: Boolean, default: false },
      requirePublicChannel: { type: Boolean, default: false },
      verification: {
        status: { type: String, enum: ['UNVERIFIED', 'VERIFIED', 'FAILED'], default: 'UNVERIFIED' },
        checkedAt: { type: Date, default: null },
        group: { type: destinationVerifyDetailSchema, default: null },
        channel: { type: destinationVerifyDetailSchema, default: null },
        summaryError: { type: String, default: null },
      },
    },
    telemetry: {
      totalInteractions: { type: Number, default: 0 },
      lastInteractionAt: { type: Date, default: null },
      commandCounts: { type: Map, of: Number, default: () => ({}) },
    },
  },
  { timestamps: true },
);

export type BotConfigDoc = HydratedDocument<InferSchemaType<typeof botConfigSchema>>;
export const BotConfig = model<BotConfigDoc>('BotConfig', botConfigSchema);

/** Atomically read or initialize the singleton Customer Bot configuration document. */
export async function getBotConfig(): Promise<BotConfigDoc> {
  const doc = await BotConfig.findOneAndUpdate(
    { _id: '_ssoma_bot' },
    {
      $setOnInsert: {
        _id: '_ssoma_bot',
        configVersion: 1,
      },
    },
    { upsert: true, returnDocument: 'after' },
  );
  if (!doc) {
    throw new Error('Failed to load or initialize bot configuration');
  }
  return doc;
}
