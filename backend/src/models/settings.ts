import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/**
 * Singleton runtime configuration document (`_id = "_ssoma"`).
 * Holds non-secret business & operational settings. All secrets remain strictly in env vars.
 */
const settingsSchema = new Schema(
  {
    _id: { type: String, default: '_ssoma' },
    siteName: { type: String, default: 'SSoma' },
    supportEmail: { type: String, default: 'support@ssoma.store' },
    supportTelegram: { type: String, default: '@SSomaSupport' },
    maintenanceMode: { type: Boolean, default: false },
    maintenanceMessage: {
      type: String,
      default: 'SSoma is undergoing scheduled maintenance. Please check back shortly.',
    },
    enabledPaymentMethods: {
      type: [{ type: String, enum: ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY'] }],
      default: ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY'],
    },
    binanceMode: {
      type: String,
      enum: ['BINANCE_PAY', 'USDT_WALLET'],
      default: 'USDT_WALLET',
    },
    manualPaymentFallback: { type: Boolean, default: true },
    defaultMarkupPercent: { type: Number, default: 20, min: 0, max: 500 },
    ggSomaAutoSyncEnabled: { type: Boolean, default: true },
    ggSomaSyncIntervalMinutes: { type: Number, default: 15, min: 5, max: 1440 },
    ggSomaPublishNewProducts: { type: Boolean, default: false },
    ggSomaFetchDetailsOnSync: { type: Boolean, default: true },
    evcDisplayNumber: { type: String, default: '*712*61XXXXXXX*AMOUNT#' },
    usdtNetwork: { type: String, enum: ['TRC20', 'BEP20', 'ERC20'], default: 'TRC20' },
    usdtWalletAddress: { type: String, default: '' },
    adminBotOwnerClerkUserIds: [{ type: String }],
  },
  { timestamps: true },
);

export type SettingsDoc = HydratedDocument<InferSchemaType<typeof settingsSchema>>;
export const Settings = model<SettingsDoc>('Settings', settingsSchema);

/** Atomically read or initialize the singleton settings document. */
export async function getSettings(): Promise<SettingsDoc> {
  const doc = await Settings.findOneAndUpdate(
    { _id: '_ssoma' },
    {
      $setOnInsert: {
        siteName: 'SSoma',
        enabledPaymentMethods: ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY'],
        manualPaymentFallback: true,
        defaultMarkupPercent: 20,
      },
    },
    { upsert: true, returnDocument: 'after' },
  );
  if (!doc) {
    throw new Error('Failed to load or initialize platform settings');
  }
  return doc;
}
