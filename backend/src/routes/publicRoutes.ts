import { Router } from 'express';
import {
  getCatalogCategories,
  getCatalogProductDetail,
  getCatalogProducts,
  getCatalogProviders,
  getHealth,
  getPublicPlatformConfig,
  submitContactInquiry,
} from '../controllers/publicController.js';
import { validateRequest } from '../middleware/validate.js';
import { authSensitiveLimiter } from '../middleware/security.js';
import {
  ContactFormBodySchema,
  PublicProductsQuerySchema,
} from '../validators/schemas.js';

export const publicRouter = Router();

publicRouter.get('/health', getHealth);
publicRouter.get('/config', getPublicPlatformConfig);
publicRouter.get('/catalog/categories', getCatalogCategories);
publicRouter.get('/catalog/providers', getCatalogProviders);
publicRouter.get(
  '/catalog/products',
  validateRequest({ query: PublicProductsQuerySchema }),
  getCatalogProducts,
);
publicRouter.get('/catalog/products/:slugOrId', getCatalogProductDetail);
publicRouter.post(
  '/contact',
  authSensitiveLimiter,
  validateRequest({ body: ContactFormBodySchema }),
  submitContactInquiry,
);
