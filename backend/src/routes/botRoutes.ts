import { Router } from 'express';
import {
  requireBotSignature,
  requireLinkedTelegramUser,
  requireTelegramAdmin,
  requireTelegramRole,
} from '../middleware/botAuth.js';
import { validateRequest } from '../middleware/validate.js';
import {
  AdminPaymentReviewBodySchema,
  BotAdminMaintenanceBodySchema,
  BotCustomerAccessCheckBodySchema,
  BotLinkAccountBodySchema,
  BotSetSubscriberLanguageBodySchema,
  CreateOrderBodySchema,
  InitiatePaymentBodySchema,
  PublicProductsQuerySchema,
  SubmitPaymentClaimBodySchema,
} from '../validators/schemas.js';
import {
  botAdminAlertsHandler,
  botAdminAuditLogsHandler,
  botAdminCustomerLookupHandler,
  botAdminEnrollHandler,
  botAdminGetOrderHandler,
  botAdminListOrdersHandler,
  botAdminListPaymentsHandler,
  botAdminMaintenanceHandler,
  botAdminMeHandler,
  botAdminOverviewHandler,
  botAdminProductsHandler,
  botAdminReviewPaymentHandler,
  botAdminSupplierBalanceHandler,
  botAdminTransactionsHandler,
  botAuthHealthHandler,
  botCreateOrderHandler,
  botGetCatalogSnapshotHandler,
  botGetCustomerDeliveryHandler,
  botGetCustomerMeHandler,
  botGetCustomerOrderHandler,
  botGetProductMediaHandler,
  botGetTelegramProductDetailHandler,
  botInitiatePaymentHandler,
  botLinkAccountHandler,
  botListCustomerOrdersHandler,
  botListTelegramCategoriesHandler,
  botListTelegramProductsHandler,
  botSubmitPaymentClaimHandler,
} from '../controllers/botController.js';
import {
  botEvaluateAccessHandler,
  botGetRuntimeConfigHandler,
  botSetSubscriberLanguageHandler,
} from '../controllers/botStudioController.js';

export const botRouter = Router();

// Every bot endpoint requires cryptographic HMAC-SHA256 bot signature verification
botRouter.use(requireBotSignature);

// 0. Authenticated Bot <-> Backend handshake verification & real-time catalog & studio config sync
botRouter.get('/health', botAuthHealthHandler);
botRouter.get('/catalog/products', botGetCatalogSnapshotHandler);
botRouter.get('/catalog/categories', botListTelegramCategoriesHandler);
botRouter.get(
  '/catalog/list',
  validateRequest({ query: PublicProductsQuerySchema }),
  botListTelegramProductsHandler,
);
botRouter.get('/catalog/products/:slugOrId', botGetTelegramProductDetailHandler);
botRouter.get('/media/products/:filename', botGetProductMediaHandler);
botRouter.get('/studio/config', botGetRuntimeConfigHandler);
botRouter.post(
  '/customer/access-check',
  validateRequest({ body: BotCustomerAccessCheckBodySchema }),
  botEvaluateAccessHandler,
);
botRouter.post(
  '/customer/language',
  validateRequest({ body: BotSetSubscriberLanguageBodySchema }),
  botSetSubscriberLanguageHandler,
);

// 1. Account linking (authenticated by bot signature + one-time cryptographic token)
botRouter.post(
  '/customer/link',
  validateRequest({ body: BotLinkAccountBodySchema }),
  botLinkAccountHandler,
);

// 2. Customer Bot authenticated actions (requires linked active TelegramAccount -> User)
botRouter.get('/customer/me', requireLinkedTelegramUser, botGetCustomerMeHandler);
botRouter.post(
  '/customer/orders',
  requireLinkedTelegramUser,
  validateRequest({ body: CreateOrderBodySchema }),
  botCreateOrderHandler,
);
botRouter.post(
  '/customer/payments/initiate',
  requireLinkedTelegramUser,
  validateRequest({ body: InitiatePaymentBodySchema }),
  botInitiatePaymentHandler,
);
botRouter.post(
  '/customer/payments/claim',
  requireLinkedTelegramUser,
  validateRequest({ body: SubmitPaymentClaimBodySchema }),
  botSubmitPaymentClaimHandler,
);
botRouter.get('/customer/orders', requireLinkedTelegramUser, botListCustomerOrdersHandler);
botRouter.get(
  '/customer/orders/:orderCode',
  requireLinkedTelegramUser,
  botGetCustomerOrderHandler,
);
botRouter.get(
  '/customer/orders/:orderCode/delivery',
  requireLinkedTelegramUser,
  botGetCustomerDeliveryHandler,
);

// 3. Admin Bot actions (requires linked TelegramAccount with isAdminAllowed + ADMIN/SUPER_ADMIN role)
botRouter.post(
  '/admin/enroll',
  validateRequest({ body: BotLinkAccountBodySchema }),
  botAdminEnrollHandler,
);
botRouter.get('/admin/me', requireTelegramAdmin, botAdminMeHandler);
botRouter.get('/admin/overview', requireTelegramAdmin, botAdminOverviewHandler);
botRouter.get('/admin/supplier-balance', requireTelegramAdmin, botAdminSupplierBalanceHandler);
botRouter.get('/admin/orders', requireTelegramAdmin, botAdminListOrdersHandler);
botRouter.get('/admin/orders/:orderCode', requireTelegramAdmin, botAdminGetOrderHandler);
botRouter.get('/admin/payments', requireTelegramAdmin, botAdminListPaymentsHandler);
botRouter.post(
  '/admin/payments/:paymentCode/review',
  requireTelegramAdmin,
  validateRequest({ body: AdminPaymentReviewBodySchema }),
  botAdminReviewPaymentHandler,
);
botRouter.get('/admin/transactions', requireTelegramAdmin, botAdminTransactionsHandler);
botRouter.get('/admin/customers', requireTelegramAdmin, botAdminCustomerLookupHandler);
botRouter.get('/admin/products', requireTelegramAdmin, botAdminProductsHandler);
botRouter.get('/admin/alerts', requireTelegramAdmin, botAdminAlertsHandler);
botRouter.get('/admin/audit-logs', requireTelegramAdmin, botAdminAuditLogsHandler);

// 4. SUPER_ADMIN-only sensitive security/configuration operations on Admin Bot
botRouter.post(
  '/admin/settings/maintenance',
  requireTelegramRole('SUPER_ADMIN'),
  validateRequest({ body: BotAdminMaintenanceBodySchema }),
  botAdminMaintenanceHandler,
);
