import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/**
 * One supplier-side fulfillment record mapped 1-to-1 with a customer Order (`orderCode` unique).
 * Guarantees that retries reuse the exact same `externalOrderId` and NEVER create two supplier orders
 * for one customer order.
 */
const supplierOrderSchema = new Schema(
  {
    orderCode: { type: String, required: true, unique: true, index: true },
    supplier: { type: String, default: 'GG_SOMA', index: true },

    externalOrderId: { type: String, required: true, unique: true, index: true },
    supplierOrderCode: { type: String, index: true },

    productId: { type: String },
    quantity: { type: Number, default: 1 },
    amount: { type: Number, min: 0 },
    currency: { type: String, default: 'USD' },

    status: {
      type: String,
      enum: ['PENDING', 'SUBMITTED', 'CONFIRMED', 'FAILED', 'UNKNOWN'],
      default: 'PENDING',
      index: true,
    },

    /** Encrypted AES-256-GCM fulfillment payload. Never logged or exposed publicly. */
    delivery: { type: Schema.Types.Mixed },
    deliveryType: { type: String },

    lastError: { type: String },
    supplierRequestId: { type: String },
    attempts: { type: Number, default: 0, min: 0 },
    retryHistory: [
      {
        attemptNumber: { type: Number, required: true, min: 1 },
        requestedBy: { type: String, default: 'system' },
        requestedAt: { type: Date, default: Date.now },
        externalOrderId: { type: String },
        supplierProductId: { type: String },
        supplierOrderCode: { type: String },
        requestId: { type: String },
        outcome: {
          type: String,
          enum: ['SUCCEEDED', 'FAILED', 'UNCERTAIN_BLOCKED', 'RESTORED_EXISTING'],
          required: true,
        },
        responseSummary: { type: String },
        errorMessage: { type: String },
      },
    ],
  },
  { timestamps: true },
);

export type SupplierOrderDoc = HydratedDocument<InferSchemaType<typeof supplierOrderSchema>>;
export const SupplierOrder = model<SupplierOrderDoc>('SupplierOrder', supplierOrderSchema);
