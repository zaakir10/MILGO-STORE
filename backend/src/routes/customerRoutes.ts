import { Router } from 'express';
import { requireAuthSession } from '../middleware/auth.js';
import {
  authSensitiveLimiter,
  checkoutRateLimiter,
} from '../middleware/security.js';
import { validateRequest } from '../middleware/validate.js';
import {
  CancelPaymentBodySchema,
  CancelWalletTopUpBodySchema,
  CreateOrderBodySchema,
  InitiatePaymentBodySchema,
  IssueTelegramLinkTokenBodySchema,
  SubmitPaymentClaimBodySchema,
  UpdateProfileBodySchema,
  VerifySifaloPaymentBodySchema,
  VerifyWalletTopUpSifaloBodySchema,
  WalletDepositsQuerySchema,
  WalletTopUpClaimBodySchema,
  WalletTopUpInitiateBodySchema,
  WalletTransactionsQuerySchema,
} from '../validators/schemas.js';
import {
  cancelWalletTopUpHandler,
  getMyWalletHandler,
  initiateWalletTopUpHandler,
  listMyWalletDepositsHandler,
  listMyWalletTransactionsHandler,
  submitWalletTopUpClaimHandler,
  verifyWalletTopUpSifaloHandler,
} from '../controllers/walletController.js';
import {
  cancelPaymentHandler,
  createOrderHandler,
  createTelegramLinkTokenHandler,
  getMe,
  getMyOrderDeliveryHandler,
  getMyOrderHandler,
  getTelegramStatusHandler,
  initiatePaymentHandler,
  listMyNotificationsHandler,
  listMyOrdersHandler,
  listMyPaymentsHandler,
  markAllNotificationsReadHandler,
  markNotificationReadHandler,
  patchMe,
  submitPaymentClaimHandler,
  unlinkTelegramHandler,
  verifySifaloPaymentHandler,
} from '../controllers/customerController.js';

export const customerRouter = Router();

// Every customer route requires a verified Clerk session JWT
customerRouter.use(requireAuthSession);

customerRouter.get('/me', getMe);
customerRouter.patch('/me', validateRequest({ body: UpdateProfileBodySchema }), patchMe);

customerRouter.post(
  '/orders',
  checkoutRateLimiter,
  validateRequest({ body: CreateOrderBodySchema }),
  createOrderHandler,
);
customerRouter.get('/orders', listMyOrdersHandler);
customerRouter.get('/orders/:orderCode', getMyOrderHandler);
customerRouter.get('/orders/:orderCode/delivery', authSensitiveLimiter, getMyOrderDeliveryHandler);

// Alias router mounted at /api/v1/my-orders (also protected by Clerk JWT session)
export const myOrdersRouter = Router();
myOrdersRouter.use(requireAuthSession);
myOrdersRouter.get('/', listMyOrdersHandler);
myOrdersRouter.get('/:orderCode', getMyOrderHandler);
myOrdersRouter.get('/:orderCode/delivery', authSensitiveLimiter, getMyOrderDeliveryHandler);

customerRouter.post(
  '/payments/initiate',
  checkoutRateLimiter,
  validateRequest({ body: InitiatePaymentBodySchema }),
  initiatePaymentHandler,
);
customerRouter.post(
  '/payments/sifalo/verify',
  checkoutRateLimiter,
  validateRequest({ body: VerifySifaloPaymentBodySchema }),
  verifySifaloPaymentHandler,
);
customerRouter.post(
  '/payments/cancel',
  checkoutRateLimiter,
  validateRequest({ body: CancelPaymentBodySchema }),
  cancelPaymentHandler,
);
customerRouter.post(
  '/payments/claim',
  checkoutRateLimiter,
  validateRequest({ body: SubmitPaymentClaimBodySchema }),
  submitPaymentClaimHandler,
);
customerRouter.get('/payments', listMyPaymentsHandler);

customerRouter.get('/notifications', listMyNotificationsHandler);
customerRouter.patch('/notifications/:id/read', markNotificationReadHandler);
customerRouter.post('/notifications/read-all', markAllNotificationsReadHandler);

customerRouter.get('/telegram', getTelegramStatusHandler);
customerRouter.post(
  '/telegram/link-token',
  authSensitiveLimiter,
  validateRequest({ body: IssueTelegramLinkTokenBodySchema }),
  createTelegramLinkTokenHandler,
);
customerRouter.delete('/telegram', authSensitiveLimiter, unlinkTelegramHandler);

// --- Customer Wallet & Top-Up Routes ----------------------------------------
customerRouter.get('/wallet', getMyWalletHandler);
customerRouter.get(
  '/wallet/transactions',
  validateRequest({ query: WalletTransactionsQuerySchema }),
  listMyWalletTransactionsHandler,
);
customerRouter.get(
  '/wallet/deposits',
  validateRequest({ query: WalletDepositsQuerySchema }),
  listMyWalletDepositsHandler,
);
customerRouter.post(
  '/wallet/topup/initiate',
  checkoutRateLimiter,
  validateRequest({ body: WalletTopUpInitiateBodySchema }),
  initiateWalletTopUpHandler,
);
customerRouter.post(
  '/wallet/topup/claim',
  checkoutRateLimiter,
  validateRequest({ body: WalletTopUpClaimBodySchema }),
  submitWalletTopUpClaimHandler,
);
customerRouter.post(
  '/wallet/topup/sifalo/verify',
  checkoutRateLimiter,
  validateRequest({ body: VerifyWalletTopUpSifaloBodySchema }),
  verifyWalletTopUpSifaloHandler,
);
customerRouter.post(
  '/wallet/topup/cancel',
  checkoutRateLimiter,
  validateRequest({ body: CancelWalletTopUpBodySchema }),
  cancelWalletTopUpHandler,
);
