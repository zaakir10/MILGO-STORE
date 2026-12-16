import type { Request, Response, NextFunction } from 'express';
import { isDbConnected } from '../config/db.js';
import { env, readiness } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { getSettings } from '../models/index.js';
import {
  getPublicProductBySlugOrId,
  listPublicCategories,
  listPublicProducts,
  listPublicProviders,
  type PublicProductFilter,
} from '../services/catalogService.js';
import { dispatchNotification } from '../services/notificationService.js';
import { recordAudit } from '../services/auditService.js';

export async function getHealth(_req: Request, res: Response, next: NextFunction) {
  try {
    const dbUp = isDbConnected();
    res.status(200).json({
      success: true,
      data: {
        service: 'ssoma-backend',
        status: dbUp ? 'ok' : 'degraded',
        timestamp: new Date().toISOString(),
        database: dbUp ? 'connected' : 'disconnected',
        integrations: {
          clerk: readiness.clerk(),
          ggSoma: readiness.ggSoma(),
          botAuth: readiness.botAuth(),
          evcAutomated: readiness.evc(),
          binancePayAutomated: readiness.binancePay(),
          binanceUsdtRpcAutomated: readiness.binanceUsdt(),
          sifaloPayAutomated: readiness.sifalo(),
        },
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getPublicPlatformConfig(_req: Request, res: Response, next: NextFunction) {
  try {
    const dbUp = isDbConnected();
    const settings = dbUp ? await getSettings() : null;
    res.json({
      success: true,
      data: {
        siteName: settings?.siteName ?? 'SSoma',
        supportEmail: settings?.supportEmail ?? 'support@ssoma.store',
        supportTelegram: settings?.supportTelegram ?? '@SSomaSupport',
        maintenanceMode: settings?.maintenanceMode ?? false,
        maintenanceMessage: settings?.maintenanceMessage ?? '',
        walletEnabled: true,
        enabledPaymentMethods: settings?.enabledPaymentMethods ?? ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY'],
        paymentModes: {
          evc: readiness.evc() ? 'GATEWAY' : 'MANUAL_REVIEW',
          binance: readiness.binancePay() ? 'BINANCE_PAY' : 'USDT_WALLET',
          usdtNetwork: settings?.usdtNetwork ?? env.BINANCE_USDT_NETWORK,
          sifaloPay: {
            configured: readiness.sifalo(),
            environment: env.SIFALO_ENV,
            channels: ['WAAFI', 'EDAHAB', 'PBWALLET', 'CARD'],
            channelCatalog: [
              {
                code: 'WAAFI',
                gateway: 'waafi',
                name: 'Waafi',
                description: 'EVC Plus, ZAAD & SAHAL direct wallet push',
                requiresAccount: true,
                accountLabel: 'Waafi Phone Number (EVC / ZAAD / SAHAL)',
                accountPlaceholder: 'e.g. 25261XXXXXXX or 061XXXXXXX',
              },
              {
                code: 'EDAHAB',
                gateway: 'edahab',
                name: 'eDahab',
                description: 'Somtel eDahab mobile money wallet push',
                requiresAccount: true,
                accountLabel: 'eDahab Phone Number',
                accountPlaceholder: 'e.g. 25262XXXXXXX or 062XXXXXXX',
              },
              {
                code: 'PBWALLET',
                gateway: 'pbwallet',
                name: 'Premier Wallet',
                description: 'Premier Bank USD wallet direct push',
                requiresAccount: true,
                accountLabel: 'Premier Wallet Account Number',
                accountPlaceholder: 'Enter your Premier Wallet ID',
              },
              {
                code: 'CARD',
                gateway: 'checkout',
                name: 'Visa / Mastercard',
                description: 'Secure hosted card & multi-wallet checkout',
                requiresAccount: false,
              },
            ],
          },
        },
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getCatalogCategories(_req: Request, res: Response, next: NextFunction) {
  try {
    if (!isDbConnected()) {
      res.json({ success: true, data: [] });
      return;
    }
    const categories = await listPublicCategories();
    res.json({ success: true, data: categories });
  } catch (err) {
    next(err);
  }
}

export async function getCatalogProviders(_req: Request, res: Response, next: NextFunction) {
  try {
    if (!isDbConnected()) {
      res.json({ success: true, data: [] });
      return;
    }
    const providers = await listPublicProviders();
    res.json({ success: true, data: providers });
  } catch (err) {
    next(err);
  }
}

export async function getCatalogProducts(req: Request, res: Response, next: NextFunction) {
  try {
    if (!isDbConnected()) {
      res.json({
        success: true,
        data: { items: [], total: 0, page: 1, limit: 12, hasMore: false },
      });
      return;
    }
    const q = (req.validatedQuery ?? req.query) as PublicProductFilter;
    const paged = await listPublicProducts(q);
    res.json({ success: true, data: paged });
  } catch (err) {
    next(err);
  }
}

export async function getCatalogProductDetail(req: Request, res: Response, next: NextFunction) {
  try {
    if (!isDbConnected()) {
      throw AppError.serviceUnavailable('Catalog database temporarily unavailable', 'DB_UNAVAILABLE');
    }
    const slugOrId = String(req.params.slugOrId ?? '');
    const product = await getPublicProductBySlugOrId(slugOrId);
    res.json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
}

export async function submitContactInquiry(req: Request, res: Response, next: NextFunction) {
  try {
    const { name, email, subject, message } = req.body as {
      name: string;
      email: string;
      subject: string;
      message: string;
    };

    await dispatchNotification({
      userClerkId: 'ADMIN',
      type: 'ACCOUNT_EVENT',
      title: `Contact Inquiry: ${subject}`,
      body: `From: ${name} <${email}>\n\n${message}`,
    });

    await recordAudit({
      actor: `public:${email}`,
      action: 'public.contact_inquiry',
      entityType: 'Contact',
      meta: { name, subject },
      req,
    });

    res.status(201).json({
      success: true,
      data: { received: true, message: 'Your inquiry has been received by SSoma support.' },
    });
  } catch (err) {
    next(err);
  }
}
