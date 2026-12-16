import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import {
  FULFILLMENT_METHODS,
  MANUAL_DELIVERY_METHODS,
} from '../utils/domain.js';

/**
 * Auditable fulfillment execution & delivery record per Order.
 * - Sensitive delivery credentials/codes are encrypted with AES-256-GCM before persistence.
 * - Partial unique index on `{ orderCode: 1 }` where `status === 'COMPLETED'` enforces
 *   at the database layer that a customer order can NEVER receive two completed fulfillments.
 */
const orderFulfillmentSchema = new Schema(
  {
    fulfillmentCode: { type: String, required: true, unique: true, index: true },
    orderCode: { type: String, required: true, index: true },
    userClerkId: { type: String, required: true, index: true },

    method: {
      type: String,
      enum: FULFILLMENT_METHODS,
      required: true,
      index: true,
    },
    manualDeliveryMethod: {
      type: String,
      enum: [...MANUAL_DELIVERY_METHODS, null],
      default: null,
    },

    status: {
      type: String,
      enum: ['STARTED', 'COMPLETED', 'UPDATED', 'FAILED'],
      required: true,
      index: true,
    },

    /** Encrypted AES-256-GCM envelope. Never returned in plaintext logs or lists. */
    encryptedDelivery: { type: Schema.Types.Mixed },
    deliveryInstructions: { type: String },

    /** Private admin-only notes; NEVER serialized to customer responses. */
    adminInternalNotes: { type: String },

    performedBy: { type: String, required: true, index: true },
    performedByRole: { type: String },

    supplierOrderCode: { type: String },
    supplierRequestId: { type: String },
    errorMessage: { type: String },
    emailNotificationId: { type: String },

    completedAt: { type: Date },
  },
  { timestamps: true },
);

orderFulfillmentSchema.index({ orderCode: 1, createdAt: -1 });
orderFulfillmentSchema.index(
  { orderCode: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'COMPLETED' },
    name: 'uniq_completed_fulfillment_per_order',
  },
);

export type OrderFulfillmentDoc = HydratedDocument<InferSchemaType<typeof orderFulfillmentSchema>>;
export const OrderFulfillment = model<OrderFulfillmentDoc>('OrderFulfillment', orderFulfillmentSchema);
