import type { Request, Response, NextFunction } from 'express';
import { verifyWebhook } from '@clerk/express/webhooks';
import { getClerkWebhookSecret } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { processClerkWebhook } from '../services/userService.js';
import {
  processBinancePayWebhook,
  processEvcWebhook,
  processSifaloWebhook,
} from '../services/paymentService.js';
import { recordAudit } from '../services/auditService.js';

export async function clerkWebhookHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const signingSecret = getClerkWebhookSecret();
    if (!signingSecret) {
      throw AppError.serviceUnavailable(
        'Clerk webhook signing secret is not configured',
        'CLERK_WEBHOOK_UNCONFIGURED',
      );
    }

    const svixId = req.header('svix-id');
    if (!svixId) {
      throw AppError.badRequest('Missing svix-id header', 'MISSING_SVIX_ID');
    }

    let evt;
    try {
      evt = await verifyWebhook(req, { signingSecret });
    } catch {
      await recordAudit({
        actor: 'webhook:forged',
        action: 'security.forged_clerk_webhook',
        entityType: 'Webhook',
        entityId: 'clerk',
        req,
      });
      throw AppError.unauthorized('Clerk webhook signature verification failed', 'INVALID_WEBHOOK_SIGNATURE');
    }

    const result = await processClerkWebhook(evt, svixId);
    res.status(200).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function evcWebhookHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body.toString('utf8')
      : req.rawBody
        ? req.rawBody.toString('utf8')
        : JSON.stringify(req.body ?? {});

    const signature = req.header('x-evc-signature');
    const result = await processEvcWebhook(rawBody, signature);
    res.status(200).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function binancePayWebhookHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body.toString('utf8')
      : req.rawBody
        ? req.rawBody.toString('utf8')
        : JSON.stringify(req.body ?? {});

    const result = await processBinancePayWebhook({
      rawBody,
      timestamp: req.header('binancepay-timestamp'),
      nonce: req.header('binancepay-nonce'),
      signature: req.header('binancepay-signature'),
    });
    res.status(200).json({ returnCode: 'SUCCESS', returnMessage: null, data: result });
  } catch (err) {
    next(err);
  }
}

export async function sifaloWebhookHandler(req: Request, res: Response, next: NextFunction) {
  try {
    if (!Buffer.isBuffer(req.body) && !Buffer.isBuffer(req.rawBody)) {
      throw AppError.badRequest(
        'Webhook payload must be sent as a raw JSON body (Content-Type: application/json).',
        'INVALID_WEBHOOK_BODY',
      );
    }

    const rawBody = Buffer.isBuffer(req.body)
      ? req.body.toString('utf8')
      : (req.rawBody as Buffer).toString('utf8');

    const result = await processSifaloWebhook({
      rawBody,
      timestampHeader: req.header('x-sifalo-timestamp'),
      signatureHeader: req.header('x-sifalo-signature'),
      deliveryIdHeader: req.header('x-sifalo-delivery-id'),
    });
    res.status(200).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}
