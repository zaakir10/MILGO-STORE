import { Router } from 'express';
import { requireAuthSession, requireRole } from '../middleware/auth.js';
import { adminRateLimiter } from '../middleware/security.js';
import { validateRequest } from '../middleware/validate.js';
import {
  AdminAccountsQuerySchema,
  AdminAssignCategoryProductsBodySchema,
  AdminCreateProductBodySchema,
  AdminCreateSupplierBodySchema,
  AdminManualFulfillOrderBodySchema,
  AdminMarkManualReviewBodySchema,
  AdminOrderActionBodySchema,
  AdminOrdersQuerySchema,
  AdminRefundOrderBodySchema,
  AdminRetrySupplierBodySchema,
  AdminUpdateManualFulfillmentNotesBodySchema,
  AdminPaymentReviewBodySchema,
  AdminPaymentsQuerySchema,
  AdminSyncCatalogBodySchema,
  AdminUpdateAccountStatusBodySchema,
  AdminUpdateCategoryBodySchema,
  AdminUpdateProductBodySchema,
  AdminUpdateSettingsBodySchema,
  AdminUpdateSupplierBodySchema,
  AdminUpdateSupplierSyncSettingsBodySchema,
  AdminUpdateUserRoleBodySchema,
  AdminUploadProductImageBodySchema,
  AdminUpsertCategoryBodySchema,
  AdminWalletAdjustBodySchema,
  AdminWalletDepositReviewBodySchema,
  AdminWalletDepositsQuerySchema,
  AdminWalletFreezeBodySchema,
  AdminWalletTransactionsQuerySchema,
  AdminWalletsQuerySchema,
  IssueTelegramLinkTokenBodySchema,
  AdminUpdateBotConfigBodySchema,
  AdminStartUpdateCycleBodySchema,
  AdminStopUpdateCycleBodySchema,
  AdminSendBroadcastTestBodySchema,
  AdminCreateBroadcastBodySchema,
  AdminPublishChannelAnnouncementBodySchema,
  AdminTestPurchaseNotificationBodySchema,
} from '../validators/schemas.js';
import {
  adminManualFulfillOrderHandler,
  adminMarkManualReviewHandler,
  adminOrderActionHandler,
  adminPaymentReviewHandler,
  adminRefundOrderHandler,
  adminRetryOrderNotificationHandler,
  adminRetrySupplierOrderHandler,
  adminUpdateManualFulfillmentNotesHandler,
  adminVerifySifaloPaymentHandler,
  getAdminOrderFulfillmentHistoryHandler,
  assignAdminCategoryProductsHandler,
  createAdminCategoryHandler,
  createAdminProductHandler,
  createAdminSupplierHandler,
  createAdminTelegramEnrollTokenHandler,
  deleteAdminCategoryHandler,
  deleteAdminProductHandler,
  getAdminAnalyticsHandler,
  getAdminOrderDetailHandler,
  getAdminOverviewHandler,
  getAdminSettingsHandler,
  getAdminStockSyncOverviewHandler,
  getAdminSupplierStatusHandler,
  getAdminSupplierWalletsHandler,
  listAdminAlertsHandler,
  listAdminAuditLogsHandler,
  listAdminCategoriesHandler,
  listAdminCustomersHandler,
  listAdminOrdersHandler,
  listAdminPaymentsHandler,
  listAdminProductsHandler,
  listAdminSupplierApiLogsHandler,
  listAdminSuppliersHandler,
  listAdminSupplierSyncLogsHandler,
  listAdminTransactionsHandler,
  syncAdminSupplierByIdHandler,
  syncAdminSupplierCatalogHandler,
  testAdminSupplierConnectionHandler,
  updateAdminAccountStatusHandler,
  updateAdminCategoryHandler,
  updateAdminCustomerRoleHandler,
  updateAdminProductHandler,
  updateAdminSettingsHandler,
  updateAdminSupplierHandler,
  updateAdminSupplierSettingsHandler,
  uploadAdminProductImageHandler,
} from '../controllers/adminController.js';
import {
  adminAdjustWalletBalanceHandler,
  adminFreezeWalletHandler,
  adminReconcileSifaloWalletDepositsHandler,
  adminReviewWalletDepositHandler,
  adminVerifyWalletDepositSifaloHandler,
  getAdminCustomerWalletDetailsHandler,
  getAdminWalletDepositDiagnosticsHandler,
  listAdminWalletDepositsHandler,
  listAdminWalletsHandler,
  listAdminWalletTransactionsHandler,
} from '../controllers/walletController.js';
import {
  cancelAdminBroadcastHandler,
  createAdminBroadcastHandler,
  getAdminBotStudioHandler,
  getAdminBroadcastAudienceHandler,
  listAdminBroadcastsHandler,
  listAdminTelegramAnnouncementsHandler,
  previewAdminChannelCatalogHandler,
  publishAdminChannelAnnouncementHandler,
  publishAdminChannelCatalogHandler,
  sendAdminBroadcastTestHandler,
  startAdminUpdateCycleHandler,
  stopAdminUpdateCycleHandler,
  testAdminBotConnectionHandler,
  testAdminBotGroupHandler,
  testAdminPurchaseNotificationHandler,
  testAdminUpdatesChannelHandler,
  updateAdminBotConfigHandler,
  verifyAdminBotDestinationsHandler,
} from '../controllers/botStudioController.js';

export const adminRouter = Router();

// Protect EVERY admin route by default: Clerk authentication + ADMIN/SUPER_ADMIN RBAC
adminRouter.use(adminRateLimiter, requireAuthSession, requireRole('ADMIN', 'SUPER_ADMIN'));

adminRouter.get('/overview', getAdminOverviewHandler);
adminRouter.get('/analytics', getAdminAnalyticsHandler);

adminRouter.get('/products', listAdminProductsHandler);
adminRouter.post(
  '/products',
  validateRequest({ body: AdminCreateProductBodySchema }),
  createAdminProductHandler,
);
adminRouter.patch(
  '/products/:id',
  validateRequest({ body: AdminUpdateProductBodySchema }),
  updateAdminProductHandler,
);
adminRouter.delete('/products/:id', deleteAdminProductHandler);

adminRouter.get('/categories', listAdminCategoriesHandler);
adminRouter.post(
  '/categories',
  validateRequest({ body: AdminUpsertCategoryBodySchema }),
  createAdminCategoryHandler,
);
adminRouter.patch(
  '/categories/:id',
  validateRequest({ body: AdminUpdateCategoryBodySchema }),
  updateAdminCategoryHandler,
);
adminRouter.delete('/categories/:id', deleteAdminCategoryHandler);
adminRouter.post(
  '/categories/:id/assign-products',
  validateRequest({ body: AdminAssignCategoryProductsBodySchema }),
  assignAdminCategoryProductsHandler,
);

adminRouter.get(
  '/orders',
  validateRequest({ query: AdminOrdersQuerySchema }),
  listAdminOrdersHandler,
);
adminRouter.get('/orders/:orderCode', getAdminOrderDetailHandler);
adminRouter.get('/orders/:orderCode/fulfillment-history', getAdminOrderFulfillmentHistoryHandler);
adminRouter.post(
  '/orders/:orderCode/manual-fulfill',
  validateRequest({ body: AdminManualFulfillOrderBodySchema }),
  adminManualFulfillOrderHandler,
);
adminRouter.patch(
  '/orders/:orderCode/manual-fulfill',
  validateRequest({ body: AdminUpdateManualFulfillmentNotesBodySchema }),
  adminUpdateManualFulfillmentNotesHandler,
);
adminRouter.post(
  '/orders/:orderCode/manual-review',
  validateRequest({ body: AdminMarkManualReviewBodySchema }),
  adminMarkManualReviewHandler,
);
adminRouter.post(
  '/orders/:orderCode/retry-supplier',
  validateRequest({ body: AdminRetrySupplierBodySchema }),
  adminRetrySupplierOrderHandler,
);
adminRouter.post(
  '/orders/:orderCode/refund',
  validateRequest({ body: AdminRefundOrderBodySchema }),
  adminRefundOrderHandler,
);
adminRouter.post('/orders/:orderCode/retry-notification', adminRetryOrderNotificationHandler);
adminRouter.post(
  '/orders/:orderCode/action',
  validateRequest({ body: AdminOrderActionBodySchema }),
  adminOrderActionHandler,
);

adminRouter.get(
  '/payments',
  validateRequest({ query: AdminPaymentsQuerySchema }),
  listAdminPaymentsHandler,
);
adminRouter.post(
  '/payments/:paymentCode/review',
  validateRequest({ body: AdminPaymentReviewBodySchema }),
  adminPaymentReviewHandler,
);
adminRouter.post('/payments/:paymentCode/verify', adminVerifySifaloPaymentHandler);

// --- Admin Wallet Management (SUPER_ADMIN enforced strictly on adjustments/freeze) ---
adminRouter.get(
  '/wallets',
  validateRequest({ query: AdminWalletsQuerySchema }),
  listAdminWalletsHandler,
);
adminRouter.get(
  '/wallets/deposits',
  validateRequest({ query: AdminWalletDepositsQuerySchema }),
  listAdminWalletDepositsHandler,
);
adminRouter.post('/wallets/deposits/reconcile', adminReconcileSifaloWalletDepositsHandler);
adminRouter.get(
  '/wallets/deposits/:depositCode/diagnostics',
  getAdminWalletDepositDiagnosticsHandler,
);
adminRouter.post(
  '/wallets/deposits/:depositCode/verify-sifalo',
  adminVerifyWalletDepositSifaloHandler,
);
adminRouter.post(
  '/wallets/deposits/:depositCode/review',
  validateRequest({ body: AdminWalletDepositReviewBodySchema }),
  adminReviewWalletDepositHandler,
);
adminRouter.get(
  '/wallets/transactions',
  validateRequest({ query: AdminWalletTransactionsQuerySchema }),
  listAdminWalletTransactionsHandler,
);
adminRouter.get('/wallets/:userClerkId', getAdminCustomerWalletDetailsHandler);
adminRouter.post(
  '/wallets/:userClerkId/adjust',
  requireRole('SUPER_ADMIN'),
  validateRequest({ body: AdminWalletAdjustBodySchema }),
  adminAdjustWalletBalanceHandler,
);
adminRouter.patch(
  '/wallets/:userClerkId/freeze',
  requireRole('SUPER_ADMIN'),
  validateRequest({ body: AdminWalletFreezeBodySchema }),
  adminFreezeWalletHandler,
);

adminRouter.get(
  '/customers',
  validateRequest({ query: AdminAccountsQuerySchema }),
  listAdminCustomersHandler,
);
adminRouter.get(
  '/accounts',
  validateRequest({ query: AdminAccountsQuerySchema }),
  listAdminCustomersHandler,
);
// Role grants & privilege changes require SUPER_ADMIN strictly
adminRouter.patch(
  '/customers/:clerkUserId/role',
  requireRole('SUPER_ADMIN'),
  validateRequest({ body: AdminUpdateUserRoleBodySchema }),
  updateAdminCustomerRoleHandler,
);
adminRouter.patch(
  '/accounts/:clerkUserId/role',
  requireRole('SUPER_ADMIN'),
  validateRequest({ body: AdminUpdateUserRoleBodySchema }),
  updateAdminCustomerRoleHandler,
);
adminRouter.patch(
  '/accounts/:clerkUserId/status',
  requireRole('ADMIN', 'SUPER_ADMIN'),
  validateRequest({ body: AdminUpdateAccountStatusBodySchema }),
  updateAdminAccountStatusHandler,
);

// --- Multi-Supplier Management, Wallets, Stock Sync & API Logs --------------
adminRouter.get('/suppliers', listAdminSuppliersHandler);
adminRouter.post(
  '/suppliers',
  validateRequest({ body: AdminCreateSupplierBodySchema }),
  createAdminSupplierHandler,
);
adminRouter.get('/suppliers/wallets', getAdminSupplierWalletsHandler);
adminRouter.get('/suppliers/api-logs', listAdminSupplierApiLogsHandler);
adminRouter.get('/stock-sync', getAdminStockSyncOverviewHandler);

adminRouter.get('/suppliers/gg-soma/status', getAdminSupplierStatusHandler);
adminRouter.get('/suppliers/gg-soma/sync-logs', listAdminSupplierSyncLogsHandler);
adminRouter.patch(
  '/suppliers/gg-soma/settings',
  validateRequest({ body: AdminUpdateSupplierSyncSettingsBodySchema }),
  updateAdminSupplierSettingsHandler,
);
adminRouter.post(
  '/suppliers/gg-soma/sync',
  validateRequest({ body: AdminSyncCatalogBodySchema }),
  syncAdminSupplierCatalogHandler,
);

adminRouter.patch(
  '/suppliers/:id',
  validateRequest({ body: AdminUpdateSupplierBodySchema }),
  updateAdminSupplierHandler,
);
adminRouter.post('/suppliers/:id/test', testAdminSupplierConnectionHandler);
adminRouter.post(
  '/suppliers/:id/sync',
  validateRequest({ body: AdminSyncCatalogBodySchema }),
  syncAdminSupplierByIdHandler,
);

adminRouter.post(
  '/uploads/product-image',
  validateRequest({ body: AdminUploadProductImageBodySchema }),
  uploadAdminProductImageHandler,
);

adminRouter.get('/transactions', listAdminTransactionsHandler);
adminRouter.get('/notifications', listAdminAlertsHandler);
adminRouter.get('/audit-logs', listAdminAuditLogsHandler);

adminRouter.post(
  '/telegram/enroll-token',
  validateRequest({ body: IssueTelegramLinkTokenBodySchema }),
  createAdminTelegramEnrollTokenHandler,
);

adminRouter.get('/settings', getAdminSettingsHandler);
// Only SUPER_ADMIN may modify security, payment gateway, and platform configuration
adminRouter.patch(
  '/settings',
  requireRole('SUPER_ADMIN'),
  validateRequest({ body: AdminUpdateSettingsBodySchema }),
  updateAdminSettingsHandler,
);

// --- Telegram Bot Management & Design Studio --------------------------------
adminRouter.get('/bot/studio', getAdminBotStudioHandler);
adminRouter.patch(
  '/bot/config',
  validateRequest({ body: AdminUpdateBotConfigBodySchema }),
  updateAdminBotConfigHandler,
);
adminRouter.post('/bot/connection/test', testAdminBotConnectionHandler);
adminRouter.post('/bot/access/verify-admin', verifyAdminBotDestinationsHandler);
adminRouter.post('/bot/group/test', testAdminBotGroupHandler);
adminRouter.post('/bot/channel/test', testAdminUpdatesChannelHandler);
adminRouter.get('/bot/channel/catalog-preview', previewAdminChannelCatalogHandler);
adminRouter.post('/bot/channel/catalog/publish', publishAdminChannelCatalogHandler);
adminRouter.post(
  '/bot/channel/announce',
  validateRequest({ body: AdminPublishChannelAnnouncementBodySchema }),
  publishAdminChannelAnnouncementHandler,
);
adminRouter.post(
  '/bot/purchase-notifications/test',
  validateRequest({ body: AdminTestPurchaseNotificationBodySchema }),
  testAdminPurchaseNotificationHandler,
);
adminRouter.get('/bot/announcements', listAdminTelegramAnnouncementsHandler);
adminRouter.post(
  '/bot/update-cycle/start',
  validateRequest({ body: AdminStartUpdateCycleBodySchema }),
  startAdminUpdateCycleHandler,
);
adminRouter.post(
  '/bot/update-cycle/stop',
  validateRequest({ body: AdminStopUpdateCycleBodySchema }),
  stopAdminUpdateCycleHandler,
);
adminRouter.get('/bot/broadcasts/audience', getAdminBroadcastAudienceHandler);
adminRouter.get('/bot/broadcasts', listAdminBroadcastsHandler);
adminRouter.post(
  '/bot/broadcasts/test',
  validateRequest({ body: AdminSendBroadcastTestBodySchema }),
  sendAdminBroadcastTestHandler,
);
adminRouter.post(
  '/bot/broadcasts',
  validateRequest({ body: AdminCreateBroadcastBodySchema }),
  createAdminBroadcastHandler,
);
adminRouter.post('/bot/broadcasts/:jobCode/cancel', cancelAdminBroadcastHandler);
