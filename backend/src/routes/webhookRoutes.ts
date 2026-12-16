import express, { Router } from 'express';
import {
  binancePayWebhookHandler,
  clerkWebhookHandler,
  evcWebhookHandler,
  sifaloWebhookHandler,
} from '../controllers/webhookController.js';

export const webhookRouter = Router();

// Raw body parser preserves exact payload bytes for Svix / HMAC signature verification
const rawJson = express.raw({
  type: ['application/json', 'application/*+json', 'text/plain'],
  limit: '256kb',
});

webhookRouter.post('/clerk', rawJson, clerkWebhookHandler);
webhookRouter.post('/evc', rawJson, evcWebhookHandler);
webhookRouter.post('/binance-pay', rawJson, binancePayWebhookHandler);
webhookRouter.post('/sifalo', rawJson, sifaloWebhookHandler);
