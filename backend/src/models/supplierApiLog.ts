import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/**
 * Per-request HTTP telemetry log for external Supplier API integrations.
 * SECURITY: Never logs Authorization headers, API keys, or decrypted customer delivery credentials.
 */
const supplierApiLogSchema = new Schema(
  {
    supplierId: { type: String, trim: true, index: true, default: '' },
    supplierCode: { type: String, uppercase: true, trim: true, index: true, default: 'GG_SOMA' },
    supplierName: { type: String, trim: true, default: 'GG Soma Partner API' },
    method: { type: String, uppercase: true, trim: true, default: 'GET' },
    endpoint: { type: String, trim: true, required: true },
    action: { type: String, trim: true, default: 'request', index: true },
    statusCode: { type: Number, default: 0 },
    success: { type: Boolean, required: true, index: true },
    durationMs: { type: Number, min: 0, default: 0 },
    requestId: { type: String, trim: true, default: '' },
    errorMessage: { type: String, trim: true, default: '' },
  },
  { timestamps: true },
);

supplierApiLogSchema.index({ createdAt: -1 });
supplierApiLogSchema.index({ supplierId: 1, createdAt: -1 });
supplierApiLogSchema.index({ supplierCode: 1, success: 1, createdAt: -1 });

export type SupplierApiLogDoc = HydratedDocument<InferSchemaType<typeof supplierApiLogSchema>>;
export const SupplierApiLog = model<SupplierApiLogDoc>('SupplierApiLog', supplierApiLogSchema);
