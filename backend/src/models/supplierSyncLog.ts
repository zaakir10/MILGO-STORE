import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

const syncSampleChangeSchema = new Schema(
  {
    slug: { type: String, trim: true },
    name: { type: String, trim: true },
    action: { type: String, trim: true }, // 'CREATED' | 'UPDATED' | 'DEACTIVATED' | 'REACTIVATED' | 'ERROR'
    detail: { type: String, trim: true },
  },
  { _id: false },
);

/**
 * Audit trail & live progress records for GG Soma Partner catalog synchronizations.
 */
const supplierSyncLogSchema = new Schema(
  {
    syncId: { type: String, required: true, unique: true, index: true },
    supplierCode: { type: String, default: 'GG_SOMA', index: true },
    trigger: {
      type: String,
      enum: ['INITIAL', 'MANUAL', 'SCHEDULED'],
      required: true,
    },
    status: {
      type: String,
      enum: ['RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED'],
      default: 'RUNNING',
      index: true,
    },
    triggeredBy: { type: String, default: 'system:scheduler' },
    startedAt: { type: Date, default: () => new Date(), index: true },
    completedAt: { type: Date },
    durationMs: { type: Number, min: 0 },

    providersFound: { type: Number, default: 0 },
    productsFetched: { type: Number, default: 0 },
    detailsTotal: { type: Number, default: 0 },
    detailsFetched: { type: Number, default: 0 },

    createdCount: { type: Number, default: 0 },
    updatedCount: { type: Number, default: 0 },
    deactivatedCount: { type: Number, default: 0 },
    reactivatedCount: { type: Number, default: 0 },
    unchangedCount: { type: Number, default: 0 },
    errorCount: { type: Number, default: 0 },
    errorMessage: { type: String, default: '' },
    sampleChanges: { type: [syncSampleChangeSchema], default: [] },
  },
  { timestamps: true },
);

supplierSyncLogSchema.index({ supplierCode: 1, startedAt: -1 });

export type SupplierSyncLogDoc = HydratedDocument<InferSchemaType<typeof supplierSyncLogSchema>>;
export const SupplierSyncLog = model<SupplierSyncLogDoc>('SupplierSyncLog', supplierSyncLogSchema);
