import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/**
 * Immutable refund record tied 1-to-1 with a customer Order (`orderCode` unique).
 * Prevents duplicate refunds across retries or concurrent admin clicks and records
 * exact verified paid amount, refund destination, wallet ledger code, and mandatory reason.
 */
const orderRefundSchema = new Schema(
  {
    refundCode: { type: String, required: true, unique: true, index: true },
    orderCode: { type: String, required: true, unique: true, index: true },
    userClerkId: { type: String, required: true, index: true },
    paymentCode: { type: String, index: true },

    /** Verified paid order amount and refund amount in minor units (USD cents). */
    originalPaidAmountMinor: { type: Number, required: true, min: 0 },
    refundAmountMinor: { type: Number, required: true, min: 1 },
    currency: { type: String, default: 'USD' },

    destination: {
      type: String,
      enum: ['WALLET', 'ORIGINAL_METHOD'],
      default: 'WALLET',
    },
    walletTransactionCode: { type: String, index: true },

    status: {
      type: String,
      enum: ['REFUND_PENDING', 'REFUNDED', 'FAILED'],
      default: 'REFUND_PENDING',
      index: true,
    },

    idempotencyKey: { type: String, required: true, unique: true },
    reason: { type: String, required: true, trim: true },

    performedBy: { type: String, required: true, index: true },
    performedByRole: { type: String },

    supplierBalanceAffected: { type: Boolean, default: false },
    completedAt: { type: Date },
  },
  { timestamps: true },
);

export type OrderRefundDoc = HydratedDocument<InferSchemaType<typeof orderRefundSchema>>;
export const OrderRefund = model<OrderRefundDoc>('OrderRefund', orderRefundSchema);
