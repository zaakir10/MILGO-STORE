import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import {
  ORDER_STATUSES,
  FULFILLMENT_STATUSES,
  FULFILLMENT_METHODS,
  MANUAL_DELIVERY_METHODS,
  REFUND_STATUSES,
  PAYMENT_METHODS,
  DELIVERY_TYPES,
  type OrderStatus,
} from '../utils/domain.js';

/**
 * Customer order record.
 * - `externalOrderId` is stable across supplier retries so duplicate supplier orders cannot happen.
 * - `delivery` is stored encrypted at rest using AES-256-GCM (`encryptSensitivePayload`)
 *   and is NEVER returned in list responses or to non-owning customers.
 * - `fulfillmentStatus`, `fulfillmentMethod`, and `refundStatus` keep payment state vs supplier
 *   fulfillment state vs customer order outcome separated cleanly.
 */
const orderSchema = new Schema(
  {
    orderCode: { type: String, required: true, unique: true, index: true },
    externalOrderId: { type: String, required: true, unique: true, index: true },
    idempotencyKey: { type: String, trim: true, sparse: true, unique: true },

    userClerkId: { type: String, required: true, index: true },
    customerEmail: { type: String, trim: true, lowercase: true },
    telegramUserId: { type: String, trim: true, index: true },
    telegramUsername: { type: String, trim: true },
    channel: {
      type: String,
      enum: ['website', 'telegram'],
      default: 'website',
      index: true,
    },

    product: { type: String, required: true, index: true },
    productSlug: { type: String },
    productName: { type: String, required: true },
    productImage: { type: String },
    quantity: { type: Number, default: 1, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 },

    /** Total price in integer minor units (USD cents) snapshotted at checkout. */
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'USD' },

    paymentMethod: { type: String, enum: PAYMENT_METHODS },
    paymentCode: { type: String, index: true },

    status: {
      type: String,
      enum: ORDER_STATUSES,
      default: 'PAYMENT_PENDING',
      index: true,
    },

    fulfillmentStatus: {
      type: String,
      enum: FULFILLMENT_STATUSES,
      default: 'PENDING',
      index: true,
    },
    fulfillmentMethod: {
      type: String,
      enum: [...FULFILLMENT_METHODS, null],
      default: null,
      index: true,
    },
    manualDeliveryMethod: {
      type: String,
      enum: [...MANUAL_DELIVERY_METHODS, null],
      default: null,
    },
    fulfilledBy: { type: String, trim: true },
    fulfilledAt: { type: Date },

    /** Private admin-only operational notes; NEVER serialized to customer responses. */
    adminInternalNotes: { type: String },

    refundStatus: {
      type: String,
      enum: REFUND_STATUSES,
      default: 'NONE',
      index: true,
    },
    refundedAt: { type: Date },
    refundReason: { type: String },

    emailNotificationStatus: {
      type: String,
      enum: ['NONE', 'PENDING', 'SENT', 'RETRY_QUEUED', 'FAILED'],
      default: 'NONE',
    },

    /** Encrypted AES-256-GCM envelope holding fulfillment payload. */
    delivery: { type: Schema.Types.Mixed },
    deliveryType: { type: String, enum: DELIVERY_TYPES },
    deliveredAt: { type: Date },

    notes: { type: String },
    failureReason: { type: String },

    history: [
      {
        status: { type: String, enum: ORDER_STATUSES, required: true },
        at: { type: Date, default: Date.now },
        note: { type: String },
        actor: { type: String, default: 'system' },
      },
    ],
  },
  { timestamps: true },
);

orderSchema.index({ userClerkId: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ fulfillmentStatus: 1, createdAt: -1 });
orderSchema.index({ fulfillmentMethod: 1, createdAt: -1 });

export type OrderDoc = HydratedDocument<InferSchemaType<typeof orderSchema>>;
export const Order = model<OrderDoc>('Order', orderSchema);
export type { OrderStatus };
