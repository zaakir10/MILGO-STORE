import { z } from 'zod';
import {
  DELIVERY_TYPES,
  MANUAL_DELIVERY_METHODS,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  ROLES,
  TOPUP_PAYMENT_METHODS,
  WALLET_TRANSACTION_TYPES,
} from '../utils/domain.js';

/**
 * Strict Zod request validation schemas across public, customer, bot, and admin endpoints.
 */

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const PublicProductsQuerySchema = PaginationQuerySchema.extend({
  search: z.string().trim().max(120).optional(),
  category: z.string().trim().max(80).optional(),
  provider: z.string().trim().max(80).optional(),
  deliveryType: z.enum(DELIVERY_TYPES as [string, ...string[]]).optional(),
  availability: z.enum(['IN_STOCK', 'LIMITED', 'OUT_OF_STOCK']).optional(),
  featured: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  popular: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  offers: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  sort: z.enum(['newest', 'price_asc', 'price_desc', 'popular']).optional(),
});

export const UpdateProfileBodySchema = z
  .object({
    fullName: z.string().trim().min(1).max(120).optional(),
    phone: z.string().trim().max(32).optional(),
  })
  .strict();

export const CreateOrderBodySchema = z
  .object({
    productIdOrSlug: z.string().trim().min(1).max(120),
    quantity: z.coerce.number().int().min(1).max(20).default(1),
    paymentMethod: z.enum(PAYMENT_METHODS as ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY', 'WALLET']),
    notes: z.string().trim().max(500).optional(),
    idempotencyKey: z.string().trim().max(120).optional(),
  })
  .strict();

export const InitiatePaymentBodySchema = z
  .object({
    orderCode: z.string().trim().min(4).max(64),
    method: z.enum(TOPUP_PAYMENT_METHODS as ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY']),
    payerPhone: z.string().trim().max(24).optional(),
    sifaloGateway: z.enum(['checkout', 'waafi', 'edahab', 'pbwallet']).optional(),
  })
  .strict();

export const VerifySifaloPaymentBodySchema = z
  .object({
    orderCode: z.string().trim().min(4).max(64),
    sid: z.string().trim().min(2).max(120).optional(),
    paymentCode: z.string().trim().min(4).max(64).optional(),
  })
  .strict();

export const CancelPaymentBodySchema = z
  .object({
    orderCode: z.string().trim().min(4).max(64),
    sid: z.string().trim().min(2).max(120).optional(),
    reason: z.string().trim().max(240).optional(),
  })
  .strict();

export const SubmitPaymentClaimBodySchema = z
  .object({
    orderCode: z.string().trim().min(4).max(64),
    reference: z.string().trim().max(160).optional(),
    payerPhone: z.string().trim().max(24).optional(),
    txHash: z.string().trim().max(160).optional(),
    network: z.enum(['TRC20', 'BEP20', 'ERC20']).optional(),
    sid: z.string().trim().max(120).optional(),
    proofNote: z.string().trim().max(300).optional(),
  })
  .strict();

export const ContactFormBodySchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().email().max(160),
    subject: z.string().trim().min(3).max(160),
    message: z.string().trim().min(10).max(2000),
  })
  .strict();

// --- Admin Schemas ----------------------------------------------------------

export const AdminUpsertCategoryBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    slug: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9-]+$/, 'Slug must contain lowercase letters, numbers, and hyphens only'),
    description: z.string().trim().max(500).optional(),
    image: z.string().trim().max(1024).optional(),
    icon: z.string().trim().max(50).optional(),
    sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
    isActive: z.boolean().optional(),
    isPublished: z.boolean().optional(),
    websiteVisible: z.boolean().optional(),
    telegramVisible: z.boolean().optional(),
  })
  .strict();

export const AdminUpdateCategoryBodySchema = AdminUpsertCategoryBodySchema.partial().strict();

export const AdminAssignCategoryProductsBodySchema = z
  .object({
    productIds: z.array(z.string().trim().min(1).max(64)).max(500),
    mode: z.enum(['ADD', 'SET']).optional(),
  })
  .strict();

export const AdminCreateProductBodySchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    slug: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .regex(/^[a-z0-9-]+$/, 'Slug must contain lowercase letters, numbers, and hyphens only'),
    shortDescription: z.string().trim().max(320).optional(),
    description: z.string().trim().max(16000).optional(),
    descriptionFormat: z.enum(['HTML', 'TEXT', 'MARKDOWN']).optional(),
    instructions: z.string().trim().max(4000).optional(),
    benefits: z.array(z.string().trim().min(1).max(240)).max(20).optional(),
    features: z.array(z.string().trim().min(1).max(240)).max(20).optional(),
    image: z.string().trim().max(1024).optional(),
    imageUrl: z.string().trim().max(1024).optional(),
    images: z.array(z.string().trim().min(1).max(1024)).max(20).optional(),
    localImage: z.string().trim().max(512).optional(),
    categoryId: z.string().trim().max(64).optional(),
    categorySlug: z.string().trim().max(80).optional(),
    providerName: z.string().trim().max(80).optional(),
    price: z.coerce.number().int().min(1).max(100_000_00),
    currency: z.string().trim().length(3).default('USD'),
    compareAtPrice: z.coerce.number().int().min(0).max(100_000_00).nullable().optional(),
    stockCount: z.coerce.number().int().min(0).max(1_000_000).optional(),
    stockStatus: z.enum(['IN_STOCK', 'LIMITED', 'OUT_OF_STOCK']).optional(),
    availability: z.enum(['IN_STOCK', 'LIMITED', 'OUT_OF_STOCK']).optional(),
    isAvailable: z.boolean().optional(),
    durationDays: z.coerce.number().int().min(0).max(36500).nullable().optional(),
    warrantyEnabled: z.boolean().optional(),
    warrantyDays: z.coerce.number().int().min(0).max(36500).nullable().optional(),
    bulkDiscountEnabled: z.boolean().optional(),
    bulkPricingTiers: z
      .array(
        z
          .object({
            minQuantity: z.coerce.number().int().min(2).max(10000),
            discountPercent: z.coerce.number().min(0).max(100).optional(),
            unitPrice: z.coerce.number().int().min(0).max(100_000_00),
            supplierUnitPrice: z.coerce.number().int().min(0).max(100_000_00).optional(),
          })
          .strict(),
      )
      .max(20)
      .optional(),
    deliveryType: z.enum(DELIVERY_TYPES as ['LINK', 'COUPON', 'READY_ACCOUNT']),
    deliveryInstructions: z.string().trim().max(4000).optional(),
    minQuantity: z.coerce.number().int().min(1).max(20).optional(),
    maxQuantity: z.coerce.number().int().min(1).max(50).optional(),
    isFeatured: z.boolean().optional(),
    isPopular: z.boolean().optional(),
    source: z.enum(['SUPPLIER', 'MANUAL']).optional(),
    supplierId: z.string().trim().max(64).optional(),
    supplierCost: z.coerce.number().int().min(0).max(100_000_00).optional(),
    supplierPrice: z.coerce.number().int().min(0).max(100_000_00).optional(),
    supplierRef: z
      .object({
        provider: z.string().trim().max(80).optional(),
        providerId: z.string().trim().max(64).optional(),
        providerKey: z.string().trim().max(80).optional(),
        productId: z.string().trim().max(120).optional(),
        productSlug: z.string().trim().max(120).optional(),
        productCode: z.string().trim().max(120).optional(),
      })
      .optional(),
    manualStockItems: z.array(z.unknown()).max(200).optional(),
    isActive: z.boolean().optional(),
    isPublished: z.boolean().optional(),
    websiteVisible: z.boolean().optional(),
    visibleOnWebsite: z.boolean().optional(),
    telegramVisible: z.boolean().optional(),
    visibleOnTelegram: z.boolean().optional(),
    resetManualOverrides: z
      .array(
        z.enum([
          'name',
          'description',
          'shortDescription',
          'instructions',
          'image',
          'price',
          'category',
        ]),
      )
      .max(7)
      .optional(),
  })
  .strict();

export const AdminUpdateProductBodySchema = AdminCreateProductBodySchema.partial().strict();

export const AdminOrdersQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(ORDER_STATUSES as [string, ...string[]]).optional(),
  view: z
    .enum([
      'ALL',
      'SUPPLIER_FAILED',
      'MANUAL_REVIEW',
      'MANUAL_FULFILLMENT',
      'PROCESSING',
      'COMPLETED',
      'REFUNDED',
    ])
    .optional(),
  search: z.string().trim().max(120).optional(),
});

export const AdminOrderActionBodySchema = z
  .object({
    action: z.enum(['RETRY_FULFILLMENT', 'REOPEN_PAYMENT', 'CANCEL', 'REFUND']),
    note: z.string().trim().max(400).optional(),
    refundDestination: z.enum(['WALLET', 'ORIGINAL_METHOD']).optional(),
  })
  .strict();

export const AdminManualFulfillOrderBodySchema = z
  .object({
    deliveryMethod: z.enum(
      MANUAL_DELIVERY_METHODS as [
        'REDEEM_CODE',
        'ACTIVATION_LINK',
        'ACCOUNT_DETAILS',
        'CUSTOM_INSTRUCTIONS',
      ],
    ),
    payload: z
      .object({
        code: z.string().trim().max(4000).optional(),
        activationLink: z.string().trim().max(2000).optional(),
        username: z.string().trim().max(500).optional(),
        email: z.string().trim().max(500).optional(),
        password: z.string().max(1000).optional(),
        pin: z.string().trim().max(200).optional(),
        twoFactorCode: z.string().trim().max(500).optional(),
        region: z.string().trim().max(200).optional(),
        extraNotes: z.string().trim().max(4000).optional(),
        customText: z.string().trim().max(4000).optional(),
      })
      .strict(),
    deliveryInstructions: z.string().trim().max(4000).optional(),
    adminInternalNotes: z.string().trim().max(4000).optional(),
    confirm: z.boolean().optional(),
  })
  .strict();

export const AdminUpdateManualFulfillmentNotesBodySchema = z
  .object({
    deliveryInstructions: z.string().trim().max(4000).optional(),
    adminInternalNotes: z.string().trim().max(4000).optional(),
  })
  .strict();

export const AdminMarkManualReviewBodySchema = z
  .object({
    reason: z.string().trim().max(400).optional(),
    adminInternalNotes: z.string().trim().max(4000).optional(),
    notifyCustomer: z.boolean().optional(),
  })
  .strict();

export const AdminRetrySupplierBodySchema = z
  .object({
    note: z.string().trim().max(400).optional(),
  })
  .strict();

export const AdminRefundOrderBodySchema = z
  .object({
    reason: z.string().trim().min(5).max(500),
    amountMinor: z.coerce.number().int().min(1).max(100_000_00).optional(),
    destination: z.enum(['WALLET', 'ORIGINAL_METHOD']).optional(),
  })
  .strict();

export const AdminPaymentsQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(PAYMENT_STATUSES as [string, ...string[]]).optional(),
  method: z.enum(PAYMENT_METHODS as ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY']).optional(),
  search: z.string().trim().max(120).optional(),
});

export const AdminPaymentReviewBodySchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reviewNote: z.string().trim().max(400).optional(),
  })
  .strict();

const emptyToUndefined = (val: unknown) =>
  typeof val === 'string' && val.trim() === '' ? undefined : val;

export const AdminAccountsQuerySchema = PaginationQuerySchema.extend({
  category: z.preprocess(
    emptyToUndefined,
    z.enum(ROLES as ['USER', 'CUSTOMER', 'ADMIN', 'SUPER_ADMIN']).optional(),
  ),
  role: z.preprocess(
    emptyToUndefined,
    z.enum(ROLES as ['USER', 'CUSTOMER', 'ADMIN', 'SUPER_ADMIN']).optional(),
  ),
  status: z.preprocess(emptyToUndefined, z.enum(['ACTIVE', 'SUSPENDED']).optional()),
  channel: z.preprocess(emptyToUndefined, z.enum(['TELEGRAM', 'CLERK']).optional()),
  search: z.string().trim().max(120).optional(),
});

export const AdminUpdateUserRoleBodySchema = z
  .object({
    role: z.enum(ROLES as ['USER', 'CUSTOMER', 'ADMIN', 'SUPER_ADMIN']).optional(),
    isActive: z.boolean().optional(),
    allowAdminBot: z.boolean().optional(),
  })
  .strict();

export const AdminUpdateAccountStatusBodySchema = z
  .object({
    isActive: z.boolean(),
  })
  .strict();

export const AdminSyncCatalogBodySchema = z
  .object({
    overwritePrices: z.boolean().optional(),
    publishNewProducts: z.boolean().optional(),
    fetchDetails: z.boolean().optional(),
    waitForDetails: z.boolean().optional(),
    stockOnly: z.boolean().optional(),
  })
  .strict();

export const AdminCreateSupplierBodySchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    code: z.string().trim().min(2).max(40).optional(),
    logo: z.string().trim().max(1024).optional(),
    type: z.enum(['API', 'MANUAL']).default('API'),
    adapterKey: z.enum(['GG_SOMA', 'CUSTOM_API', 'MANUAL']).optional(),
    baseUrl: z.string().trim().max(500).optional(),
    apiKey: z.string().trim().max(500).optional(),
    apiSecret: z.string().trim().max(500).optional(),
    authHeader: z.string().trim().max(80).optional(),
    isEnabled: z.boolean().optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

export const AdminUpdateSupplierBodySchema = AdminCreateSupplierBodySchema.partial()
  .extend({
    clearCredentials: z.boolean().optional(),
  })
  .strict();

export const AdminUpdateSupplierSyncSettingsBodySchema = z
  .object({
    ggSomaAutoSyncEnabled: z.boolean().optional(),
    ggSomaSyncIntervalMinutes: z.coerce.number().int().min(5).max(1440).optional(),
    ggSomaPublishNewProducts: z.boolean().optional(),
    ggSomaFetchDetailsOnSync: z.boolean().optional(),
    defaultMarkupPercent: z.coerce.number().min(0).max(500).optional(),
  })
  .strict();

export const AdminUploadProductImageBodySchema = z
  .object({
    dataUrl: z.string().min(20).max(4_000_000),
    filename: z.string().trim().max(120).optional(),
  })
  .strict();

export const AdminUpdateSettingsBodySchema = z
  .object({
    siteName: z.string().trim().min(2).max(60).optional(),
    supportEmail: z.string().trim().email().max(120).optional(),
    supportTelegram: z.string().trim().max(80).optional(),
    maintenanceMode: z.boolean().optional(),
    maintenanceMessage: z.string().trim().max(400).optional(),
    enabledPaymentMethods: z
      .array(z.enum(['EVC_PLUS', 'BINANCE', 'SIFALO_PAY']))
      .min(1)
      .optional(),
    binanceMode: z.enum(['BINANCE_PAY', 'USDT_WALLET']).optional(),
    manualPaymentFallback: z.boolean().optional(),
    defaultMarkupPercent: z.coerce.number().min(0).max(500).optional(),
    evcDisplayNumber: z.string().trim().max(80).optional(),
    usdtNetwork: z.enum(['TRC20', 'BEP20', 'ERC20']).optional(),
    usdtWalletAddress: z.string().trim().max(160).optional(),
  })
  .strict();

// --- Telegram Bot Schemas ---------------------------------------------------

export const IssueTelegramLinkTokenBodySchema = z
  .object({
    expectedTgUserId: z
      .string()
      .trim()
      .regex(/^\d{5,20}$/, 'Telegram User ID must be a numeric ID')
      .optional(),
  })
  .strict();

export const BotLinkAccountBodySchema = z
  .object({
    token: z.string().trim().min(10).max(128),
    tgUserId: z.string().trim().regex(/^\d+$/),
    tgUsername: z.string().trim().max(80).optional(),
    tgFirstName: z.string().trim().max(120).optional(),
  })
  .strict();

export const BotAdminMaintenanceBodySchema = z
  .object({
    maintenanceMode: z.boolean(),
    maintenanceMessage: z.string().trim().max(400).optional(),
  })
  .strict();

// --- Bot Studio & Broadcast Schemas -----------------------------------------

const BotMenuButtonSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    label: z.string().trim().min(1).max(64),
    labelSo: z.string().trim().max(64).optional(),
    labelAr: z.string().trim().max(64).optional(),
    emoji: z.string().trim().max(16).optional(),
    actionType: z.enum([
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
    ]),
    actionValue: z.string().trim().max(300).optional(),
    row: z.coerce.number().int().min(0).max(24),
    order: z.coerce.number().int().min(0).max(8),
    visible: z.boolean().default(true),
    section: z.enum(['main_menu', 'quick_actions']).default('main_menu'),
  })
  .strict();

const BotCommandSchema = z
  .object({
    command: z.string().trim().min(1).max(32),
    description: z.string().trim().min(1).max(256),
    descriptionSo: z.string().trim().max(256).optional(),
    descriptionAr: z.string().trim().max(256).optional(),
    enabled: z.boolean(),
    visibleInMenu: z.boolean(),
    locked: z.boolean().optional(),
  })
  .strict();

const TelegramDestinationSchema = z
  .object({
    chatId: z.string().trim().max(64).optional(),
    username: z.string().trim().max(80).optional(),
    title: z.string().trim().max(120).optional(),
    inviteLink: z.string().trim().max(256).optional(),
  })
  .strict();

export const AdminUpdateBotConfigBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1).optional(),
    syncToTelegram: z.boolean().optional(),
    identity: z
      .object({
        descriptionText: z.string().trim().max(512).optional(),
      })
      .strict()
      .optional(),
    menuLayout: z
      .object({
        keyboardType: z.enum(['INLINE', 'REPLY']).optional(),
        buttons: z.array(BotMenuButtonSchema).max(40).optional(),
      })
      .strict()
      .optional(),
    productBrowsing: z
      .object({
        browseMethod: z.enum(['CATEGORIES_FIRST', 'ALL_PRODUCTS']).optional(),
        categoriesPerRow: z.coerce.number().int().min(1).max(3).optional(),
        productsPerPage: z.coerce.number().int().min(2).max(12).optional(),
        categoryOrder: z.array(z.string().trim().max(120)).max(100).optional(),
        showDescription: z.boolean().optional(),
        showStockStatus: z.boolean().optional(),
        showDeliveryType: z.boolean().optional(),
        purchaseButtonLabel: z.string().trim().min(1).max(48).optional(),
      })
      .strict()
      .optional(),
    welcomeMessage: z
      .object({
        parseMode: z.enum(['HTML', 'Markdown']).optional(),
        defaultLanguage: z.enum(['en', 'so', 'ar']).optional(),
        enabledLanguages: z.array(z.enum(['en', 'so', 'ar'])).min(1).max(3).optional(),
        messages: z
          .object({
            en: z.string().max(3500).optional(),
            so: z.string().max(3500).optional(),
            ar: z.string().max(3500).optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    botCommands: z.array(BotCommandSchema).max(40).optional(),
    helpAndPolicy: z
      .object({
        helpText: z
          .object({
            en: z.string().max(2500).optional(),
            so: z.string().max(2500).optional(),
            ar: z.string().max(2500).optional(),
          })
          .strict()
          .optional(),
        policyText: z
          .object({
            en: z.string().max(2500).optional(),
            so: z.string().max(2500).optional(),
            ar: z.string().max(2500).optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    groupsAndChannels: z
      .object({
        publicGroup: TelegramDestinationSchema.optional(),
        publicChannel: TelegramDestinationSchema.optional(),
      })
      .strict()
      .optional(),
    updatesChannel: z
      .object({
        enabled: z.boolean().optional(),
        chatId: z.string().trim().max(64).optional(),
        username: z.string().trim().max(80).optional(),
        title: z.string().trim().max(120).optional(),
        inviteLink: z.string().trim().max(256).optional(),
        autoAnnounceNewProducts: z.boolean().optional(),
        autoAnnounceRestock: z.boolean().optional(),
        autoAnnounceSoldOut: z.boolean().optional(),
        autoAnnouncePromotions: z.boolean().optional(),
        autoPublishCatalogAfterSync: z.boolean().optional(),
        catalogHeaderTitle: z.string().trim().max(120).optional(),
      })
      .strict()
      .optional(),
    purchaseNotifications: z
      .object({
        enabled: z.boolean().optional(),
        usePublicGroup: z.boolean().optional(),
        targetChatId: z.string().trim().max(64).optional(),
        template: z.string().trim().min(1).max(2000).optional(),
      })
      .strict()
      .optional(),
    customerAccess: z
      .object({
        requireMandatoryJoin: z.boolean().optional(),
        requirePublicGroup: z.boolean().optional(),
        requirePublicChannel: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const AdminStartUpdateCycleBodySchema = z
  .object({
    promptMessage: z.string().trim().max(600).optional(),
  })
  .strict();

export const AdminStopUpdateCycleBodySchema = z
  .object({
    outcome: z.enum(['CANCELLED', 'COMPLETED']).default('CANCELLED'),
  })
  .strict();

const BroadcastButtonSchema = z
  .object({
    text: z.string().trim().min(1).max(64),
    actionType: z.enum(['URL', 'CALLBACK']),
    value: z.string().trim().min(1).max(300),
  })
  .strict();

export const AdminSendBroadcastTestBodySchema = z
  .object({
    format: z.enum(['HTML', 'Markdown']).default('HTML'),
    message: z.string().trim().min(1).max(4000),
    mediaType: z.enum(['NONE', 'PHOTO']).default('NONE'),
    mediaUrl: z.string().trim().max(500).optional(),
    buttons: z.array(BroadcastButtonSchema).max(6).optional(),
    testTgUserId: z.string().trim().regex(/^\d{5,20}$/).optional(),
  })
  .strict();

export const AdminCreateBroadcastBodySchema = z
  .object({
    format: z.enum(['HTML', 'Markdown']).default('HTML'),
    message: z.string().trim().min(1).max(4000),
    mediaType: z.enum(['NONE', 'PHOTO']).default('NONE'),
    mediaUrl: z.string().trim().max(500).optional(),
    buttons: z.array(BroadcastButtonSchema).max(6).optional(),
    audience: z
      .enum(['ALL_SUBSCRIBERS', 'ACTIVE_30D', 'LINKED_CUSTOMERS', 'UNLINKED_SUBSCRIBERS'])
      .default('ALL_SUBSCRIBERS'),
  })
  .strict();

export const BotCustomerAccessCheckBodySchema = z
  .object({
    tgUserId: z.string().trim().regex(/^\d+$/),
    chatId: z.string().trim().max(64).optional(),
    username: z.string().trim().max(80).optional(),
    firstName: z.string().trim().max(120).optional(),
    lastName: z.string().trim().max(120).optional(),
    command: z.string().trim().max(64).optional(),
    isStart: z.boolean().optional(),
  })
  .strict();

export const AdminPublishChannelAnnouncementBodySchema = z
  .object({
    format: z.enum(['HTML', 'Markdown']).default('HTML'),
    message: z.string().trim().min(1).max(4000),
    mediaType: z.enum(['NONE', 'PHOTO']).default('NONE'),
    mediaUrl: z.string().trim().max(500).optional(),
    buttons: z
      .array(
        z
          .object({
            text: z.string().trim().min(1).max(64),
            url: z.string().trim().min(1).max(300),
          })
          .strict(),
      )
      .max(6)
      .optional(),
  })
  .strict();

export const AdminTestPurchaseNotificationBodySchema = z
  .object({
    template: z.string().trim().max(2000).optional(),
  })
  .strict();

export const BotSetSubscriberLanguageBodySchema = z
  .object({
    tgUserId: z.string().trim().regex(/^\d+$/),
    language: z.enum(['en', 'so', 'ar']),
  })
  .strict();

// --- Customer & Admin Wallet Schemas ----------------------------------------

export const WalletTransactionsQuerySchema = PaginationQuerySchema.extend({
  type: z.enum(WALLET_TRANSACTION_TYPES as [string, ...string[]]).optional(),
});

export const WalletDepositsQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(PAYMENT_STATUSES as [string, ...string[]]).optional(),
});

export const WalletTopUpInitiateBodySchema = z
  .object({
    amountMinor: z.coerce.number().int().min(100).max(500_000).optional(),
    amountUsd: z
      .union([z.number(), z.string().trim()])
      .optional(),
    method: z.enum(TOPUP_PAYMENT_METHODS as ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY']),
    payerPhone: z.string().trim().max(24).optional(),
    sifaloGateway: z.enum(['checkout', 'waafi', 'edahab', 'pbwallet']).optional(),
    idempotencyKey: z.string().trim().max(120).optional(),
  })
  .strict()
  .refine((v) => v.amountMinor !== undefined || v.amountUsd !== undefined, {
    message: 'Specify amountMinor or amountUsd for wallet top-up',
  });

export const WalletTopUpClaimBodySchema = z
  .object({
    depositCode: z.string().trim().min(4).max(64),
    reference: z.string().trim().max(160).optional(),
    payerPhone: z.string().trim().max(24).optional(),
    txHash: z.string().trim().max(160).optional(),
    network: z.enum(['TRC20', 'BEP20', 'ERC20']).optional(),
    sid: z.string().trim().max(120).optional(),
    proofNote: z.string().trim().max(300).optional(),
    proofUrl: z
      .string()
      .trim()
      .max(500)
      .refine((u) => u.startsWith('https://') || u.startsWith('/uploads/'), {
        message: 'proofUrl must be an HTTPS or uploaded asset URL',
      })
      .optional(),
  })
  .strict();

export const VerifyWalletTopUpSifaloBodySchema = z
  .object({
    depositId: z.string().trim().min(4).max(64).optional(),
    depositCode: z.string().trim().min(4).max(64).optional(),
    paymentCode: z.string().trim().min(4).max(64).optional(),
    sid: z.string().trim().min(2).max(120).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.depositId || v.depositCode || v.paymentCode || v.sid), {
    message: 'depositId, depositCode, paymentCode, or sid is required',
  });

export const CancelWalletTopUpBodySchema = z
  .object({
    depositId: z.string().trim().min(4).max(64).optional(),
    depositCode: z.string().trim().min(4).max(64).optional(),
    sid: z.string().trim().min(2).max(120).optional(),
    reason: z.string().trim().max(240).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.depositId || v.depositCode), {
    message: 'depositId or depositCode is required',
  });

export const AdminWalletsQuerySchema = PaginationQuerySchema.extend({
  search: z.string().trim().max(120).optional(),
});

export const AdminWalletDepositsQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(PAYMENT_STATUSES as [string, ...string[]]).optional(),
  method: z.enum(TOPUP_PAYMENT_METHODS as ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY']).optional(),
  search: z.string().trim().max(120).optional(),
});

export const AdminWalletTransactionsQuerySchema = PaginationQuerySchema.extend({
  type: z.enum(WALLET_TRANSACTION_TYPES as [string, ...string[]]).optional(),
  userClerkId: z.string().trim().max(120).optional(),
  search: z.string().trim().max(120).optional(),
});

export const AdminWalletDepositReviewBodySchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reviewNote: z.string().trim().max(400).optional(),
  })
  .strict();

export const AdminWalletAdjustBodySchema = z
  .object({
    direction: z.enum(['CREDIT', 'DEBIT']),
    amountMinor: z.coerce.number().int().min(1).max(10_000_000).optional(),
    amountUsd: z.union([z.number(), z.string().trim()]).optional(),
    reason: z.string().trim().min(5).max(400),
    idempotencyKey: z.string().trim().max(120).optional(),
  })
  .strict()
  .refine((v) => v.amountMinor !== undefined || v.amountUsd !== undefined, {
    message: 'Specify amountMinor or amountUsd for adjustment',
  });

export const AdminWalletFreezeBodySchema = z
  .object({
    isFrozen: z.boolean(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();
