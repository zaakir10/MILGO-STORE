import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { connectDB, isDbConnected } from '../config/db.js';
import { env, readiness } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { Category, Migration, Order, Payment, Product, Supplier, SupplierOrder } from '../models/index.js';

export interface MigrationStep {
  name: string;
  run: () => Promise<Record<string, unknown>>;
}

const DEFAULT_INITIAL_CATEGORIES = [
  {
    name: 'AI Subscriptions',
    slug: 'ai-subscriptions',
    description: 'ChatGPT, Claude, Midjourney, and verified AI productivity subscriptions.',
    icon: 'Sparkles',
    sortOrder: 10,
  },
  {
    name: 'Design & Editing',
    slug: 'design-editing',
    description: 'Creative design suites, video editors, and graphic creation plans.',
    icon: 'Palette',
    sortOrder: 20,
  },
  {
    name: 'Software',
    slug: 'software',
    description: 'Desktop software licenses, developer tools, and digital activations.',
    icon: 'Cpu',
    sortOrder: 30,
  },
  {
    name: 'Cloud Storage',
    slug: 'cloud-storage',
    description: 'Secure cloud backup, storage expansions, and workspace drives.',
    icon: 'Cloud',
    sortOrder: 40,
  },
  {
    name: 'Productivity',
    slug: 'productivity',
    description: 'Office suites, note-taking workspaces, and workflow tools.',
    icon: 'Briefcase',
    sortOrder: 50,
  },
  {
    name: 'Other Digital Products',
    slug: 'other-digital-products',
    description: 'Digital gift cards, vouchers, entertainment plans, and specialty services.',
    icon: 'Layers',
    sortOrder: 60,
  },
];

export const MIGRATIONS: MigrationStep[] = [
  {
    name: '001_seed_default_categories',
    run: async () => {
      const existingCurated = await Category.countDocuments({ isProviderCategory: { $ne: true } });
      if (existingCurated > 0) {
        return { skipped: true, reason: 'Curated categories already exist', existingCurated };
      }

      let created = 0;
      for (const item of DEFAULT_INITIAL_CATEGORIES) {
        const exists = await Category.findOne({ slug: item.slug });
        if (!exists) {
          await Category.create({
            ...item,
            isActive: true,
            isPublished: true,
            websiteVisible: true,
            telegramVisible: true,
            isProviderCategory: false,
          });
          created++;
        }
      }
      return { created };
    },
  },
  {
    name: '002_upgrade_suppliers_products_categories',
    run: async () => {
      // 1. Ensure GG_SOMA primary API supplier exists with upgraded multi-supplier fields
      const ggSomaSupplier = await Supplier.findOneAndUpdate(
        { code: 'GG_SOMA' },
        {
          $set: {
            baseUrl: env.GG_SOMA_BASE_URL,
            type: 'API',
            adapterKey: 'GG_SOMA',
          },
          $setOnInsert: {
            name: 'GG Soma Partner API',
            code: 'GG_SOMA',
            isEnabled: true,
            status: readiness.ggSoma() ? 'ACTIVE' : 'UNCONFIGURED',
            credentialHint: readiness.ggSoma() ? 'Server ENV (GG_SOMA_API_KEY)' : '',
            cachedBalance: 0,
            cachedCurrency: 'USD',
            lastHealthStatus: readiness.ggSoma() ? 'UNKNOWN' : 'UNCONFIGURED',
          },
        },
        { upsert: true, returnDocument: 'after' },
      );

      const ggSomaId = ggSomaSupplier ? String(ggSomaSupplier._id) : '';
      if (ggSomaSupplier && !ggSomaSupplier.name) {
        ggSomaSupplier.name = 'GG Soma Partner API';
        await ggSomaSupplier.save();
      }
      if (ggSomaSupplier && !ggSomaSupplier.credentialHint && readiness.ggSoma()) {
        ggSomaSupplier.credentialHint = 'Server ENV (GG_SOMA_API_KEY)';
        if (ggSomaSupplier.status === 'UNCONFIGURED' && ggSomaSupplier.isEnabled) {
          ggSomaSupplier.status = 'ACTIVE';
        }
        await ggSomaSupplier.save();
      }

      // 2. Backfill Category visibility & active status fields
      const categories = await Category.find({});
      let categoriesBackfilled = 0;
      for (const cat of categories) {
        let dirty = false;
        if (cat.isActive === undefined) {
          cat.isActive = cat.isPublished !== false;
          dirty = true;
        }
        if (cat.websiteVisible === undefined) {
          cat.websiteVisible = true;
          dirty = true;
        }
        if (cat.telegramVisible === undefined) {
          cat.telegramVisible = true;
          dirty = true;
        }
        if (dirty) {
          await cat.save();
          categoriesBackfilled++;
        }
      }

      // 3. Backfill Product supplierId, externalProductSlug, externalProductCode, visibility & stockStatus
      const products = await Product.find({});
      let productsBackfilled = 0;
      for (const prod of products) {
        let dirty = false;
        const ref = (prod.supplierRef ?? {}) as {
          productId?: string;
          productSlug?: string;
          productCode?: string;
        };

        if (prod.source === 'SUPPLIER' && !prod.supplierId && ggSomaId) {
          prod.supplierId = ggSomaId;
          dirty = true;
        }
        if (!prod.externalProductSlug && ref.productSlug) {
          prod.externalProductSlug = String(ref.productSlug).toLowerCase().trim();
          dirty = true;
        }
        if (!prod.externalProductCode && (prod.productCode || ref.productCode)) {
          prod.externalProductCode = String(prod.productCode || ref.productCode || '').trim();
          dirty = true;
        }
        if (prod.isActive === undefined) {
          prod.isActive = prod.isPublished !== false;
          dirty = true;
        }
        if (prod.websiteVisible === undefined) {
          prod.websiteVisible = prod.visibleOnWebsite !== false;
          dirty = true;
        }
        if (prod.telegramVisible === undefined) {
          prod.telegramVisible = prod.visibleOnTelegram !== false;
          dirty = true;
        }
        const expectedStatus = prod.availability || 'IN_STOCK';
        if (!prod.stockStatus || prod.stockStatus !== expectedStatus) {
          prod.stockStatus = expectedStatus;
          dirty = true;
        }
        const expectedAvailable = expectedStatus !== 'OUT_OF_STOCK' && prod.supplierActive !== false;
        if (prod.isAvailable === undefined) {
          prod.isAvailable = expectedAvailable;
          dirty = true;
        }

        if (dirty) {
          await prod.save();
          productsBackfilled++;
        }
      }

      return {
        ggSomaSupplierId: ggSomaId,
        categoriesBackfilled,
        productsBackfilled,
      };
    },
  },
  {
    name: '003_repair_legacy_object_object_categories',
    run: async () => {
      const toSlug = (input: string) =>
        input
          .toLowerCase()
          .trim()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 80);

      const isInvalidSlug = (val?: string | null) => {
        const clean = String(val ?? '').trim().toLowerCase();
        return !clean || clean === 'object-object' || clean === '[object object]';
      };

      const categories = await Category.find({});
      const bySlug = new Map<string, string>();
      const byExtKey = new Map<string, string>();
      const byExtProviderId = new Map<string, string>();
      const byName = new Map<string, string>();

      for (const c of categories) {
        if (!isInvalidSlug(c.slug)) {
          bySlug.set(c.slug.toLowerCase(), c.slug);
          if (c.externalKey) byExtKey.set(c.externalKey.toLowerCase(), c.slug);
          if (c.externalProviderId) byExtProviderId.set(c.externalProviderId.toLowerCase(), c.slug);
          if (c.name) byName.set(c.name.trim().toLowerCase(), c.slug);
        }
      }

      const brokenProducts = await Product.find({
        $or: [
          { categorySlug: 'object-object' },
          { categorySlug: '[object Object]' },
          { categorySlug: '' },
          { categorySlug: null },
          { categorySlug: { $exists: false } },
        ],
      });

      let productsRepaired = 0;
      let categoriesCreated = 0;

      for (const prod of brokenProducts) {
        if (prod.manualOverrides?.category) continue;
        const ref = (prod.supplierRef ?? {}) as {
          provider?: string;
          providerKey?: string;
          providerId?: string;
        };

        const rawProviderKey = String(prod.providerKey || ref.providerKey || '').trim();
        const rawProviderId = String(prod.providerId || ref.providerId || '').trim();
        const rawProviderName = String(prod.providerName || ref.provider || '').trim();

        let targetSlug = '';
        if (!isInvalidSlug(rawProviderKey)) {
          const normalizedKey = toSlug(rawProviderKey);
          targetSlug =
            bySlug.get(normalizedKey) ||
            byExtKey.get(rawProviderKey.toLowerCase()) ||
            byExtKey.get(normalizedKey) ||
            '';
        }
        if (!targetSlug && rawProviderId) {
          targetSlug = byExtProviderId.get(rawProviderId.toLowerCase()) || '';
        }
        if (!targetSlug && !isInvalidSlug(rawProviderName)) {
          const nameSlug = toSlug(rawProviderName);
          targetSlug =
            byName.get(rawProviderName.toLowerCase()) ||
            bySlug.get(nameSlug) ||
            '';
        }

        if (!targetSlug) {
          const fallbackName = !isInvalidSlug(rawProviderName) ? rawProviderName : '';
          const candidateSlug = !isInvalidSlug(rawProviderKey)
            ? toSlug(rawProviderKey)
            : fallbackName
              ? toSlug(fallbackName)
              : '';

          if (candidateSlug && !isInvalidSlug(candidateSlug)) {
            const exists = await Category.findOne({ slug: candidateSlug });
            if (!exists) {
              await Category.create({
                name: fallbackName || candidateSlug.replace(/-/g, ' '),
                slug: candidateSlug,
                description: `Digital products & subscriptions from ${fallbackName || candidateSlug}`,
                isActive: true,
                isPublished: true,
                websiteVisible: true,
                telegramVisible: true,
                externalKey: candidateSlug,
                externalProviderId: rawProviderId || undefined,
                isProviderCategory: true,
              });
              categoriesCreated++;
            }
            bySlug.set(candidateSlug, candidateSlug);
            targetSlug = candidateSlug;
          } else {
            targetSlug = bySlug.get('other-digital-products') || 'other-digital-products';
          }
        }

        if (targetSlug && prod.categorySlug !== targetSlug) {
          prod.categorySlug = targetSlug;
          await prod.save();
          productsRepaired++;
        }
      }

      // Remove stray corrupted 'object-object' category if zero products reference it
      let strayCategoriesRemoved = 0;
      const remainingBroken = await Product.countDocuments({ categorySlug: 'object-object' });
      if (remainingBroken === 0) {
        const del = await Category.deleteMany({ slug: 'object-object' });
        strayCategoriesRemoved = del.deletedCount ?? 0;
      }

      return {
        scanned: brokenProducts.length,
        productsRepaired,
        categoriesCreated,
        strayCategoriesRemoved,
      };
    },
  },
  {
    name: '004_upgrade_orders_manual_fulfillment_and_refunds',
    run: async () => {
      // Read raw BSON documents so Mongoose schema defaults do not mask missing legacy fields
      const rawOrders = await Order.collection.find({}).toArray();
      let ordersBackfilled = 0;

      for (const ord of rawOrders) {
        const status = String(ord.status ?? '');
        const orderCode = String(ord.orderCode ?? '');
        const patch: Record<string, unknown> = {};

        if (!ord.fulfillmentStatus) {
          switch (status) {
            case 'DELIVERED':
            case 'COMPLETED':
              patch.fulfillmentStatus = 'COMPLETED';
              break;
            case 'REFUNDED':
              patch.fulfillmentStatus = 'REFUNDED';
              break;
            case 'REFUND_PENDING':
              patch.fulfillmentStatus = 'REFUND_PENDING';
              break;
            case 'CANCELLED':
              patch.fulfillmentStatus = 'CANCELLED';
              break;
            case 'PROCESSING':
              patch.fulfillmentStatus = 'PROCESSING';
              break;
            case 'SUPPLIER_FAILED':
              patch.fulfillmentStatus = 'SUPPLIER_FAILED';
              break;
            case 'MANUAL_REVIEW':
              patch.fulfillmentStatus = 'MANUAL_REVIEW';
              break;
            case 'MANUAL_FULFILLING':
              patch.fulfillmentStatus = 'MANUAL_FULFILLING';
              break;
            case 'FAILED': {
              const [supExists, paidExists] = await Promise.all([
                SupplierOrder.exists({ orderCode }),
                Payment.exists({ orderCode, status: 'COMPLETED' }),
              ]);
              patch.fulfillmentStatus = supExists || paidExists ? 'SUPPLIER_FAILED' : 'PENDING';
              break;
            }
            default:
              patch.fulfillmentStatus = 'PENDING';
              break;
          }
        }

        if (!ord.refundStatus) {
          if (status === 'REFUNDED') {
            patch.refundStatus = 'REFUNDED';
          } else if (status === 'REFUND_PENDING') {
            patch.refundStatus = 'REFUND_PENDING';
          } else {
            patch.refundStatus = 'NONE';
          }
        }

        if ((status === 'DELIVERED' || status === 'COMPLETED') && !ord.fulfillmentMethod) {
          const supExists = await SupplierOrder.exists({ orderCode });
          patch.fulfillmentMethod = supExists ? 'SUPPLIER_API' : 'MANUAL_INVENTORY';
          if (!ord.fulfilledAt) {
            patch.fulfilledAt = ord.deliveredAt ?? ord.updatedAt ?? new Date();
          }
          if (!ord.fulfilledBy) {
            patch.fulfilledBy = supExists ? 'system:gg_soma' : 'system:manual_stock';
          }
        }

        if (!ord.emailNotificationStatus) {
          patch.emailNotificationStatus = 'NONE';
        }

        if (Object.keys(patch).length > 0) {
          await Order.updateOne({ _id: ord._id }, { $set: patch });
          ordersBackfilled++;
        }
      }

      return {
        scanned: rawOrders.length,
        ordersBackfilled,
      };
    },
  },
];

export async function runPendingMigrations(): Promise<{
  applied: string[];
  skipped: string[];
}> {
  if (!isDbConnected()) {
    return { applied: [], skipped: MIGRATIONS.map((m) => m.name) };
  }

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const step of MIGRATIONS) {
    const exists = await Migration.findOne({ name: step.name }).lean();
    if (exists) {
      skipped.push(step.name);
      continue;
    }

    const meta = await step.run();
    await Migration.create({
      name: step.name,
      appliedAt: new Date(),
      meta,
    }).catch((err: unknown) => {
      // Ignore race condition on duplicate migration name across clustered startups
      if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
        return;
      }
      throw err;
    });
    applied.push(step.name);
    logger.info({ migration: step.name, meta }, 'Database migration applied');
  }

  return { applied, skipped };
}

// Standalone CLI execution (`npm run migrate`)
const isDirectRun =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectRun) {
  (async () => {
    try {
      const ok = await connectDB();
      if (!ok) {
        console.error('MongoDB URI is not configured. Aborting migrations.');
        process.exit(1);
      }
      const res = await runPendingMigrations();
      console.log('Migrations finished:', JSON.stringify(res, null, 2));
      await mongoose.disconnect();
      process.exit(0);
    } catch (err) {
      console.error('Migration failed:', err);
      await mongoose.disconnect().catch(() => undefined);
      process.exit(1);
    }
  })();
}
