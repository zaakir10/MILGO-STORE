import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

export type SupplierType = 'API' | 'MANUAL';
export type SupplierAdapterKey = 'GG_SOMA' | 'CUSTOM_API' | 'MANUAL';
export type SupplierStatus = 'ACTIVE' | 'DISABLED' | 'DEGRADED' | 'UNCONFIGURED';

/**
 * Multi-supplier registry document.
 *
 * SECURITY:
 * - `encryptedCredentials` holds AES-256-GCM encrypted API credentials (`encryptSensitivePayload`)
 *   and is STRICTLY STRIPPED from every API response (`toSupplierAdminDTO`).
 * - GG Soma also supports server-side `GG_SOMA_API_KEY` env fallback when DB credentials are unset.
 */
const supplierSchema = new Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    logo: { type: String, trim: true, default: '' },
    type: { type: String, enum: ['API', 'MANUAL'], default: 'API', index: true },
    adapterKey: {
      type: String,
      enum: ['GG_SOMA', 'CUSTOM_API', 'MANUAL'],
      default: 'CUSTOM_API',
    },
    baseUrl: { type: String, trim: true, default: '' },

    /** Encrypted AES-256-GCM envelope ({ apiKey, apiSecret?, authHeader? }). NEVER returned to UI. */
    encryptedCredentials: { type: Schema.Types.Mixed, default: null },
    /** Masked display hint only (e.g. "••••qpru4" or "Server ENV"). */
    credentialHint: { type: String, trim: true, default: '' },

    status: {
      type: String,
      enum: ['ACTIVE', 'DISABLED', 'DEGRADED', 'UNCONFIGURED'],
      default: 'UNCONFIGURED',
      index: true,
    },
    isEnabled: { type: Boolean, default: true, index: true },

    cachedBalance: { type: Number, min: 0, default: 0 },
    cachedCurrency: { type: String, default: 'USD' },
    cachedBalanceAt: { type: Date },

    lastHealthStatus: {
      type: String,
      enum: ['HEALTHY', 'DEGRADED', 'UNCONFIGURED', 'UNKNOWN'],
      default: 'UNKNOWN',
    },
    lastHealthAt: { type: Date },

    lastSuccessfulSyncAt: { type: Date },
    lastSyncAt: { type: Date },
    lastSyncStatus: {
      type: String,
      enum: ['IDLE', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED'],
      default: 'IDLE',
    },
    lastSyncError: { type: String, default: '' },
    lastSyncStats: { type: Schema.Types.Mixed, default: null },
    notes: { type: String, default: '' },
  },
  { timestamps: true },
);

export type SupplierDoc = HydratedDocument<InferSchemaType<typeof supplierSchema>>;
export const Supplier = model<SupplierDoc>('Supplier', supplierSchema);
