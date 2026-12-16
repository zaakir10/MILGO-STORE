import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/**
 * Customer internal USD wallet account (1-to-1 per `userClerkId`).
 *
 * Security & Precision Invariants:
 * - All monetary counters (`availableBalanceMinor`, `pendingBalanceMinor`, totals)
 *   are stored strictly as non-negative integer minor USD cents (never floats).
 * - Balances may ONLY change via atomic MongoDB `$inc` / CAS `findOneAndUpdate`
 *   paired with an immutable `WalletTransaction` ledger entry.
 */
const walletSchema = new Schema(
  {
    userClerkId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    currency: {
      type: String,
      default: 'USD',
      enum: ['USD'],
    },
    availableBalanceMinor: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    pendingBalanceMinor: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    totalDepositedMinor: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    totalSpentMinor: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    totalRefundedMinor: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    isFrozen: {
      type: Boolean,
      default: false,
      index: true,
    },
    frozenReason: {
      type: String,
      trim: true,
      default: '',
    },
    lastActivityAt: {
      type: Date,
    },
  },
  { timestamps: true },
);

export type WalletDoc = HydratedDocument<InferSchemaType<typeof walletSchema>>;
export const Wallet = model<WalletDoc>('Wallet', walletSchema);
