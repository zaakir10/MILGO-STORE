import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import {
  WALLET_TRANSACTION_TYPES,
  type WalletTransactionType,
} from '../utils/domain.js';

/**
 * Immutable wallet ledger entry.
 * Every deposit credit, order debit, refund credit, and admin adjustment
 * appends an unmodifiable record keyed by a unique `dedupeKey`.
 */
const walletTransactionSchema = new Schema(
  {
    transactionCode: { type: String, required: true, unique: true, index: true },
    walletId: { type: Schema.Types.ObjectId, ref: 'Wallet', required: true, index: true },
    userClerkId: { type: String, required: true, index: true },

    type: {
      type: String,
      enum: WALLET_TRANSACTION_TYPES,
      required: true,
      index: true,
    },
    direction: {
      type: String,
      enum: ['CREDIT', 'DEBIT'],
      required: true,
    },

    /** Strictly positive integer minor USD cents (`direction` conveys sign). */
    amount: { type: Number, required: true, min: 1 },
    balanceBefore: { type: Number, required: true, min: 0 },
    balanceAfter: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'USD' },

    status: {
      type: String,
      enum: ['COMPLETED', 'PENDING', 'FAILED', 'REVERSED'],
      default: 'COMPLETED',
      index: true,
    },

    reference: { type: String, trim: true, index: true },
    orderCode: { type: String, trim: true, index: true },
    depositCode: { type: String, trim: true, index: true },
    paymentCode: { type: String, trim: true, index: true },

    /** Guarantees strictly once-only execution on webhooks, checkout retries, and refunds. */
    dedupeKey: { type: String, required: true, unique: true, index: true },

    actor: { type: String, required: true, trim: true },
    note: { type: String, trim: true },
  },
  { timestamps: true },
);

walletTransactionSchema.index({ userClerkId: 1, createdAt: -1 });
walletTransactionSchema.index({ type: 1, createdAt: -1 });

export type WalletTransactionDoc = HydratedDocument<InferSchemaType<typeof walletTransactionSchema>>;
export const WalletTransaction = model<WalletTransactionDoc>(
  'WalletTransaction',
  walletTransactionSchema,
);
export type { WalletTransactionType };
