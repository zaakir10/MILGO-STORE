import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { PAYMENT_METHODS, type PaymentMethod } from '../utils/domain.js';

/**
 * Immutable financial ledger entry. Every verified money movement
 * (payment captured, refund issued, supplier wallet debit) appends a record here.
 * Enforced idempotency via unique `dedupeKey`. Never updated or deleted.
 */
const transactionSchema = new Schema(
  {
    orderCode: { type: String, required: true, index: true },
    paymentCode: { type: String, index: true },
    userClerkId: { type: String, index: true },

    type: {
      type: String,
      enum: ['PAYMENT_CAPTURED', 'REFUND', 'SUPPLIER_CHARGE'],
      required: true,
      index: true,
    },
    method: { type: String, enum: PAYMENT_METHODS },
    reference: { type: String },

    amount: { type: Number, required: true },
    currency: { type: String, default: 'USD' },

    dedupeKey: { type: String, required: true, unique: true, index: true },
    note: { type: String },
  },
  { timestamps: true },
);

transactionSchema.index({ type: 1, createdAt: -1 });

export type TransactionDoc = HydratedDocument<InferSchemaType<typeof transactionSchema>>;
export const Transaction = model<TransactionDoc>('Transaction', transactionSchema);
export type { PaymentMethod };
