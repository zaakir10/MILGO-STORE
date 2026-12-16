import { Types } from 'mongoose';
import {
  Product,
  Supplier,
  SupplierApiLog,
  SupplierSyncLog,
  Transaction,
  type SupplierAdapterKey,
  type SupplierDoc,
  type SupplierStatus,
  type SupplierType,
} from '../models/index.js';
import { env, readiness } from '../config/env.js';
import { ggSoma } from '../integrations/gg-soma/client.js';
import { AppError } from '../utils/errors.js';
import { pageParams, type Paged } from '../utils/domain.js';
import { decryptSensitivePayload, encryptSensitivePayload } from '../utils/security.js';
import { recordAudit } from './auditService.js';
import { ensureGgSomaSupplierRecord, normalizeSupplierAmountToMinor } from './ggSomaService.js';

export interface StoredSupplierCredentials {
  apiKey?: string;
  apiSecret?: string;
  authHeader?: string;
}

export interface SupplierAdminDTO {
  id: string;
  name: string;
  code: string;
  logo: string;
  type: SupplierType;
  adapterKey: SupplierAdapterKey;
  baseUrl: string;
  hasCredentials: boolean;
  credentialHint: string;
  status: SupplierStatus;
  isEnabled: boolean;
  cachedBalance: number;
  cachedCurrency: string;
  cachedBalanceAt?: Date | null;
  lastHealthStatus: string;
  lastHealthAt?: Date | null;
  lastSuccessfulSyncAt?: Date | null;
  lastSyncAt?: Date | null;
  lastSyncStatus: string;
  lastSyncError: string;
  productCount: number;
  inStockProductCount: number;
  outOfStockProductCount: number;
  notes: string;
  createdAt?: Date;
  updatedAt?: Date;
}

function maskSecretHint(secret: string): string {
  const clean = secret.trim();
  if (!clean) return '';
  if (clean.length <= 6) return '••••••';
  return `••••••${clean.slice(-4)}`;
}

function normalizeSupplierCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

/**
 * Loads decrypted credentials for GG Soma from MongoDB (if saved by admin) and wires
 * them onto the shared `ggSoma` client, gracefully falling back to `env.GG_SOMA_API_KEY`.
 */
export async function syncGgSomaRuntimeCredentialsFromDb(): Promise<SupplierDoc> {
  const doc = await ensureGgSomaSupplierRecord();
  let decryptedKey: string | undefined;
  if (doc.encryptedCredentials) {
    try {
      const creds = decryptSensitivePayload<StoredSupplierCredentials>(doc.encryptedCredentials);
      if (creds?.apiKey?.trim()) {
        decryptedKey = creds.apiKey.trim();
      }
    } catch {
      // Fall back safely to env key if encryption key changed
    }
  }

  ggSoma.setRuntimeConfig({
    apiKey: decryptedKey ?? null,
    baseUrl: doc.baseUrl || env.GG_SOMA_BASE_URL,
    supplierId: String(doc._id),
    supplierCode: doc.code,
    supplierName: doc.name,
  });

  return doc;
}

export function computeEffectiveSupplierStatus(doc: SupplierDoc): SupplierStatus {
  if (!doc.isEnabled) return 'DISABLED';
  if (doc.type === 'MANUAL') return 'ACTIVE';
  const hasDbCreds = Boolean(doc.encryptedCredentials);
  const configured = doc.code === 'GG_SOMA' ? hasDbCreds || readiness.ggSoma() || ggSoma.configured : hasDbCreds;
  if (!configured) return 'UNCONFIGURED';
  if (doc.lastHealthStatus === 'DEGRADED') return 'DEGRADED';
  return 'ACTIVE';
}

export function toSupplierAdminDTO(
  doc: SupplierDoc,
  counts?: { total: number; inStock: number; outOfStock: number },
): SupplierAdminDTO {
  const hasDbCreds = Boolean(doc.encryptedCredentials);
  const envFallback = doc.code === 'GG_SOMA' && (readiness.ggSoma() || ggSoma.configured);
  const hasCredentials = doc.type === 'MANUAL' ? true : hasDbCreds || envFallback;
  const credentialHint =
    doc.type === 'MANUAL'
      ? 'Local Encrypted Vault'
      : hasDbCreds
        ? doc.credentialHint || 'Encrypted API Key'
        : envFallback
          ? 'Server ENV (GG_SOMA_API_KEY)'
          : 'Not configured';

  return {
    id: String(doc._id),
    name: doc.name,
    code: doc.code,
    logo: doc.logo ?? '',
    type: (doc.type as SupplierType) ?? 'API',
    adapterKey: (doc.adapterKey as SupplierAdapterKey) ?? (doc.code === 'GG_SOMA' ? 'GG_SOMA' : 'CUSTOM_API'),
    baseUrl: doc.baseUrl ?? '',
    hasCredentials,
    credentialHint,
    status: computeEffectiveSupplierStatus(doc),
    isEnabled: Boolean(doc.isEnabled),
    cachedBalance: doc.cachedBalance ?? 0,
    cachedCurrency: doc.cachedCurrency ?? 'USD',
    cachedBalanceAt: doc.cachedBalanceAt ?? null,
    lastHealthStatus: doc.lastHealthStatus ?? 'UNKNOWN',
    lastHealthAt: doc.lastHealthAt ?? null,
    lastSuccessfulSyncAt: doc.lastSuccessfulSyncAt ?? null,
    lastSyncAt: doc.lastSyncAt ?? null,
    lastSyncStatus: doc.lastSyncStatus ?? 'IDLE',
    lastSyncError: doc.lastSyncError ?? '',
    productCount: counts?.total ?? 0,
    inStockProductCount: counts?.inStock ?? 0,
    outOfStockProductCount: counts?.outOfStock ?? 0,
    notes: doc.notes ?? '',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function listSuppliersForAdmin(): Promise<{
  items: SupplierAdminDTO[];
  summary: {
    totalSuppliers: number;
    activeSuppliers: number;
    apiSuppliers: number;
    manualSuppliers: number;
    totalWalletMinor: number;
    totalImportedProducts: number;
  };
}> {
  const ggDoc = await syncGgSomaRuntimeCredentialsFromDb();
  const ggId = String(ggDoc._id);

  const [suppliers, productAgg, manualCountAgg] = await Promise.all([
    Supplier.find({}).sort({ createdAt: 1, name: 1 }),
    Product.aggregate<{ _id: string; total: number; inStock: number; outOfStock: number }>([
      { $match: { source: 'SUPPLIER' } },
      {
        $group: {
          _id: { $ifNull: ['$supplierId', ''] },
          total: { $sum: 1 },
          inStock: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ['$isAvailable', false] },
                    { $ne: ['$availability', 'OUT_OF_STOCK'] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          outOfStock: {
            $sum: {
              $cond: [
                {
                  $or: [
                    { $eq: ['$isAvailable', false] },
                    { $eq: ['$availability', 'OUT_OF_STOCK'] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
    Product.aggregate<{ _id: string; total: number; inStock: number; outOfStock: number }>([
      { $match: { source: 'MANUAL' } },
      {
        $group: {
          _id: { $ifNull: ['$supplierId', ''] },
          total: { $sum: 1 },
          inStock: {
            $sum: {
              $cond: [{ $ne: ['$availability', 'OUT_OF_STOCK'] }, 1, 0],
            },
          },
          outOfStock: {
            $sum: {
              $cond: [{ $eq: ['$availability', 'OUT_OF_STOCK'] }, 1, 0],
            },
          },
        },
      },
    ]),
  ]);

  const countsMap = new Map<string, { total: number; inStock: number; outOfStock: number }>();
  for (const row of productAgg) {
    const key = row._id || ggId;
    const prev = countsMap.get(key) ?? { total: 0, inStock: 0, outOfStock: 0 };
    prev.total += row.total;
    prev.inStock += row.inStock;
    prev.outOfStock += row.outOfStock;
    countsMap.set(key, prev);
  }
  for (const row of manualCountAgg) {
    if (!row._id) continue;
    const prev = countsMap.get(row._id) ?? { total: 0, inStock: 0, outOfStock: 0 };
    prev.total += row.total;
    prev.inStock += row.inStock;
    prev.outOfStock += row.outOfStock;
    countsMap.set(row._id, prev);
  }

  const items = suppliers.map((s) => toSupplierAdminDTO(s, countsMap.get(String(s._id))));
  const summary = {
    totalSuppliers: items.length,
    activeSuppliers: items.filter((s) => s.status === 'ACTIVE').length,
    apiSuppliers: items.filter((s) => s.type === 'API').length,
    manualSuppliers: items.filter((s) => s.type === 'MANUAL').length,
    totalWalletMinor: items
      .filter((s) => s.type === 'API')
      .reduce((acc, s) => acc + (s.cachedBalance || 0), 0),
    totalImportedProducts: items.reduce((acc, s) => acc + s.productCount, 0),
  };

  return { items, summary };
}

export async function createSupplierByAdmin(
  actorClerkId: string,
  input: {
    name: string;
    code?: string;
    logo?: string;
    type: SupplierType;
    adapterKey?: SupplierAdapterKey;
    baseUrl?: string;
    apiKey?: string;
    apiSecret?: string;
    authHeader?: string;
    isEnabled?: boolean;
    notes?: string;
  },
): Promise<SupplierAdminDTO> {
  const code = normalizeSupplierCode(input.code || input.name);
  if (!code || code.length < 2) {
    throw AppError.badRequest('Supplier code must contain at least 2 alphanumeric characters');
  }

  const existing = await Supplier.findOne({ $or: [{ code }, { name: input.name.trim() }] });
  if (existing) {
    throw AppError.conflict(`Supplier "${input.name}" or code "${code}" already exists`);
  }

  const adapterKey: SupplierAdapterKey =
    input.type === 'MANUAL'
      ? 'MANUAL'
      : input.adapterKey ?? (code === 'GG_SOMA' ? 'GG_SOMA' : 'CUSTOM_API');

  let encryptedCredentials: unknown = null;
  let credentialHint = '';
  if (input.type === 'API' && (input.apiKey?.trim() || input.apiSecret?.trim())) {
    encryptedCredentials = encryptSensitivePayload({
      apiKey: input.apiKey?.trim() || undefined,
      apiSecret: input.apiSecret?.trim() || undefined,
      authHeader: input.authHeader?.trim() || undefined,
    } satisfies StoredSupplierCredentials);
    credentialHint = input.apiKey?.trim()
      ? maskSecretHint(input.apiKey.trim())
      : 'Encrypted Credentials';
  }

  const isEnabled = input.isEnabled ?? true;
  const status: SupplierStatus = !isEnabled
    ? 'DISABLED'
    : input.type === 'MANUAL' || Boolean(encryptedCredentials)
      ? 'ACTIVE'
      : 'UNCONFIGURED';

  const created = await Supplier.create({
    name: input.name.trim(),
    code,
    logo: input.logo?.trim() ?? '',
    type: input.type,
    adapterKey,
    baseUrl: input.type === 'API' ? (input.baseUrl?.trim() ?? '') : '',
    encryptedCredentials,
    credentialHint,
    status,
    isEnabled,
    lastHealthStatus: input.type === 'MANUAL' ? 'HEALTHY' : encryptedCredentials ? 'UNKNOWN' : 'UNCONFIGURED',
    notes: input.notes?.trim() ?? '',
  });

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    action: 'supplier.create',
    entityType: 'Supplier',
    entityId: String(created._id),
    meta: { code: created.code, type: created.type, adapterKey: created.adapterKey },
  });

  return toSupplierAdminDTO(created);
}

export async function updateSupplierByAdmin(
  actorClerkId: string,
  supplierId: string,
  input: {
    name?: string;
    logo?: string;
    type?: SupplierType;
    adapterKey?: SupplierAdapterKey;
    baseUrl?: string;
    apiKey?: string;
    apiSecret?: string;
    authHeader?: string;
    clearCredentials?: boolean;
    isEnabled?: boolean;
    notes?: string;
  },
): Promise<SupplierAdminDTO> {
  if (!Types.ObjectId.isValid(supplierId)) {
    throw AppError.badRequest('Invalid supplier ID');
  }
  const doc = await Supplier.findById(supplierId);
  if (!doc) {
    throw AppError.notFound('Supplier not found');
  }

  if (input.name !== undefined && input.name.trim()) {
    const conflict = await Supplier.findOne({ _id: { $ne: doc._id }, name: input.name.trim() });
    if (conflict) throw AppError.conflict(`Supplier name "${input.name}" is already in use`);
    doc.name = input.name.trim();
  }
  if (input.logo !== undefined) doc.logo = input.logo.trim();
  if (input.type !== undefined) {
    doc.type = input.type;
    if (input.type === 'MANUAL') doc.adapterKey = 'MANUAL';
  }
  if (input.adapterKey !== undefined) doc.adapterKey = input.adapterKey;
  if (input.baseUrl !== undefined) doc.baseUrl = input.baseUrl.trim();
  if (input.isEnabled !== undefined) doc.isEnabled = input.isEnabled;
  if (input.notes !== undefined) doc.notes = input.notes.trim();

  if (input.clearCredentials) {
    doc.encryptedCredentials = null;
    doc.credentialHint = '';
  } else if (input.apiKey?.trim() || input.apiSecret?.trim() || input.authHeader?.trim()) {
    const current = doc.encryptedCredentials
      ? (decryptSensitivePayload<StoredSupplierCredentials>(doc.encryptedCredentials) ?? {})
      : {};
    const nextCreds: StoredSupplierCredentials = {
      apiKey: input.apiKey?.trim() || current.apiKey,
      apiSecret: input.apiSecret?.trim() || current.apiSecret,
      authHeader: input.authHeader?.trim() || current.authHeader,
    };
    doc.encryptedCredentials = encryptSensitivePayload(nextCreds);
    doc.credentialHint = nextCreds.apiKey ? maskSecretHint(nextCreds.apiKey) : 'Encrypted Credentials';
  }

  doc.status = computeEffectiveSupplierStatus(doc);
  await doc.save();

  if (doc.code === 'GG_SOMA') {
    await syncGgSomaRuntimeCredentialsFromDb();
  }

  await recordAudit({
    actor: `admin:${actorClerkId}`,
    action: 'supplier.update',
    entityType: 'Supplier',
    entityId: String(doc._id),
    meta: {
      code: doc.code,
      isEnabled: doc.isEnabled,
      credentialsRotated: Boolean(input.apiKey?.trim() || input.clearCredentials),
    },
  });

  const countFilter: Record<string, unknown> =
    doc.code === 'GG_SOMA'
      ? {
          $or: [
            { supplierId: String(doc._id) },
            { source: 'SUPPLIER', supplierId: { $in: ['', null] } },
          ],
        }
      : { supplierId: String(doc._id) };
  const productCount = await Product.countDocuments(countFilter);

  return toSupplierAdminDTO(doc, { total: productCount, inStock: productCount, outOfStock: 0 });
}

export async function testSupplierConnectionByAdmin(
  actorClerkId: string,
  supplierId: string,
): Promise<{
  supplier: SupplierAdminDTO;
  ok: boolean;
  latencyMs: number;
  message: string;
  balanceMinor?: number;
  currency?: string;
}> {
  if (!Types.ObjectId.isValid(supplierId)) {
    throw AppError.badRequest('Invalid supplier ID');
  }
  const doc = await Supplier.findById(supplierId);
  if (!doc) {
    throw AppError.notFound('Supplier not found');
  }

  const startedMs = Date.now();
  if (doc.type === 'MANUAL') {
    doc.lastHealthStatus = 'HEALTHY';
    doc.lastHealthAt = new Date();
    doc.status = doc.isEnabled ? 'ACTIVE' : 'DISABLED';
    await doc.save();
    return {
      supplier: toSupplierAdminDTO(doc),
      ok: true,
      latencyMs: Date.now() - startedMs,
      message: 'Manual local fulfillment supplier is ready.',
    };
  }

  if (doc.code === 'GG_SOMA' || doc.adapterKey === 'GG_SOMA') {
    await syncGgSomaRuntimeCredentialsFromDb();
    if (!ggSoma.configured) {
      doc.lastHealthStatus = 'UNCONFIGURED';
      doc.lastHealthAt = new Date();
      doc.status = doc.isEnabled ? 'UNCONFIGURED' : 'DISABLED';
      await doc.save();
      return {
        supplier: toSupplierAdminDTO(doc),
        ok: false,
        latencyMs: Date.now() - startedMs,
        message: 'Missing GG Soma API key (configure encrypted credential or backend GG_SOMA_API_KEY).',
      };
    }

    try {
      await ggSoma.health();
      const bal = await ggSoma.getBalance();
      const balanceMinor = normalizeSupplierAmountToMinor(bal.balance);
      doc.cachedBalance = balanceMinor;
      doc.cachedCurrency = bal.currency || 'USD';
      doc.cachedBalanceAt = new Date();
      doc.lastHealthStatus = 'HEALTHY';
      doc.lastHealthAt = new Date();
      doc.status = doc.isEnabled ? 'ACTIVE' : 'DISABLED';
      await doc.save();

      await recordAudit({
        actor: `admin:${actorClerkId}`,
        action: 'supplier.connection_test',
        entityType: 'Supplier',
        entityId: String(doc._id),
        meta: { code: doc.code, ok: true, balanceMinor },
      });

      return {
        supplier: toSupplierAdminDTO(doc),
        ok: true,
        latencyMs: Date.now() - startedMs,
        message: `Connected to ${doc.name} successfully.`,
        balanceMinor,
        currency: doc.cachedCurrency,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'GG Soma connection probe failed';
      doc.lastHealthStatus = 'DEGRADED';
      doc.lastHealthAt = new Date();
      doc.status = doc.isEnabled ? 'DEGRADED' : 'DISABLED';
      await doc.save();
      return {
        supplier: toSupplierAdminDTO(doc),
        ok: false,
        latencyMs: Date.now() - startedMs,
        message: msg,
      };
    }
  }

  // Generic CUSTOM_API read-only connectivity check
  if (!doc.baseUrl) {
    return {
      supplier: toSupplierAdminDTO(doc),
      ok: false,
      latencyMs: 0,
      message: 'API Base URL is not set for this supplier.',
    };
  }

  try {
    const parsedUrl = new URL(doc.baseUrl);
    if (!['https:', 'http:'].includes(parsedUrl.protocol)) {
      throw new Error('Only HTTP/HTTPS endpoints are allowed');
    }
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (doc.encryptedCredentials) {
      const creds = decryptSensitivePayload<StoredSupplierCredentials>(doc.encryptedCredentials);
      if (creds?.apiKey) {
        headers[creds.authHeader || 'Authorization'] = creds.authHeader
          ? creds.apiKey
          : `Bearer ${creds.apiKey}`;
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(parsedUrl.toString(), {
      method: 'GET',
      headers,
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    const durationMs = Date.now() - startedMs;
    const ok = res.status >= 200 && res.status < 500;
    await SupplierApiLog.create({
      supplierId: String(doc._id),
      supplierCode: doc.code,
      supplierName: doc.name,
      method: 'GET',
      endpoint: parsedUrl.pathname || '/',
      action: 'connection_test',
      statusCode: res.status,
      success: ok,
      durationMs,
      errorMessage: ok ? '' : `HTTP ${res.status}`,
    }).catch(() => undefined);

    doc.lastHealthStatus = ok ? 'HEALTHY' : 'DEGRADED';
    doc.lastHealthAt = new Date();
    doc.status = !doc.isEnabled ? 'DISABLED' : ok ? 'ACTIVE' : 'DEGRADED';
    await doc.save();

    return {
      supplier: toSupplierAdminDTO(doc),
      ok,
      latencyMs: durationMs,
      message: ok
        ? `Endpoint reachable (HTTP ${res.status}, ${durationMs}ms).`
        : `Endpoint returned HTTP ${res.status}.`,
    };
  } catch (err) {
    const durationMs = Date.now() - startedMs;
    const msg = err instanceof Error ? err.message : 'Unable to reach supplier API';
    await SupplierApiLog.create({
      supplierId: String(doc._id),
      supplierCode: doc.code,
      supplierName: doc.name,
      method: 'GET',
      endpoint: doc.baseUrl,
      action: 'connection_test',
      statusCode: 0,
      success: false,
      durationMs,
      errorMessage: msg,
    }).catch(() => undefined);

    doc.lastHealthStatus = 'DEGRADED';
    doc.lastHealthAt = new Date();
    doc.status = doc.isEnabled ? 'DEGRADED' : 'DISABLED';
    await doc.save();

    return {
      supplier: toSupplierAdminDTO(doc),
      ok: false,
      latencyMs: durationMs,
      message: msg,
    };
  }
}

export async function listSupplierApiLogs(params: {
  supplierId?: string;
  supplierCode?: string;
  success?: boolean;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<Paged<Record<string, unknown>>> {
  const { page, limit, skip } = pageParams(params.page ?? 1, params.limit ?? 30, 100);
  const filter: Record<string, unknown> = {};
  if (params.supplierId?.trim()) filter.supplierId = params.supplierId.trim();
  if (params.supplierCode?.trim()) filter.supplierCode = params.supplierCode.trim().toUpperCase();
  if (params.success !== undefined) filter.success = params.success;
  if (params.search?.trim()) {
    const escaped = params.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(escaped, 'i');
    filter.$or = [{ endpoint: rx }, { action: rx }, { requestId: rx }, { errorMessage: rx }, { supplierName: rx }];
  }

  const [items, total] = await Promise.all([
    SupplierApiLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    SupplierApiLog.countDocuments(filter),
  ]);

  return {
    items: items as unknown as Record<string, unknown>[],
    total,
    page,
    limit,
    hasMore: skip + items.length < total,
  };
}

export async function getSupplierWalletsOverview() {
  const { items } = await listSuppliersForAdmin();
  const apiSuppliers = items.filter((s) => s.type === 'API');

  const [recentCharges, spendAgg, recentSyncs] = await Promise.all([
    Transaction.find({ type: 'SUPPLIER_CHARGE' }).sort({ createdAt: -1 }).limit(25).lean(),
    Transaction.aggregate<{ _id: null; totalMinor: number; count: number }>([
      { $match: { type: 'SUPPLIER_CHARGE' } },
      { $group: { _id: null, totalMinor: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]),
    SupplierSyncLog.find({}).sort({ startedAt: -1 }).limit(5).lean(),
  ]);

  const totalBalanceMinor = apiSuppliers.reduce((acc, s) => acc + (s.cachedBalance || 0), 0);
  const lowBalanceSuppliers = apiSuppliers.filter(
    (s) => s.isEnabled && s.hasCredentials && (s.cachedBalance || 0) < 2500,
  );

  return {
    suppliers: apiSuppliers,
    summary: {
      totalBalanceMinor,
      totalSpendMinor: spendAgg[0]?.totalMinor ?? 0,
      chargeCount: spendAgg[0]?.count ?? 0,
      lowBalanceCount: lowBalanceSuppliers.length,
    },
    recentCharges,
    recentSyncs,
  };
}
