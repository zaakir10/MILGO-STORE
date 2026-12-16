import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import {
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  type PaymentMethod,
  type PaymentStatus,
  type VerificationSource,
} from '../utils/domain.js';

/**
 * Payment record for an order.
 *
 * Security & Idempotency invariants:
 *  - `paymentCode` and `idempotencyKey` are unique and server-generated.
 *  - `(method, reference)` has a unique partial index over string references so
 *    a transaction ID / blockchain txHash can NEVER be replayed across orders.
 *  - Customer-submitted claims ONLY transition status to `REVIEW`, NEVER `COMPLETED`.
 */
const paymentSchema = new Schema(
  {
    paymentCode: { type: String, required: true, unique: true, index: true },
    purpose: {
      type: String,
      enum: ['ORDER', 'WALLET_TOPUP'],
      default: 'ORDER',
      index: true,
    },
    orderCode: { type: String, required: true, index: true },
    depositCode: { type: String, trim: true, index: true },
    userClerkId: { type: String, required: true, index: true },

    method: { type: String, enum: PAYMENT_METHODS, required: true },
    binanceMode: { type: String, enum: ['BINANCE_PAY', 'USDT_WALLET'] },
    sifaloGateway: { type: String, enum: ['checkout', 'waafi', 'edahab', 'pbwallet', 'card'] },
    sifaloPaymentType: { type: String, trim: true },
    status: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: 'PENDING',
      index: true,
    },

    idempotencyKey: { type: String, required: true, unique: true, index: true },

    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'USD' },

    /** Verified provider transaction ID or on-chain txHash. */
    reference: { type: String },
    payerPhone: { type: String, trim: true },
    webhookFingerprint: { type: String, index: true },

    // Explicit crypto verification metadata (Binance USDT Wallet mode)
    network: { type: String },
    token: { type: String },
    recipient: { type: String },

    // Hosted Checkout / Gateway metadata (Binance Pay & Sifalo Pay)
    providerPrepayId: { type: String },
    providerCheckoutUrl: { type: String },
    providerSid: { type: String },
    providerResponseCode: { type: String },
    providerResponseMessage: { type: String },

    verifiedAt: { type: Date },
    paidAt: { type: Date },
    cancelledAt: { type: Date },
    verificationSource: {
      type: String,
      enum: ['PROVIDER_WEBHOOK', 'PROVIDER_API', 'ADMIN_MANUAL'],
    },
    verifiedBy: { type: String },

    customerClaim: {
      reference: { type: String, trim: true },
      payerPhone: { type: String, trim: true },
      txHash: { type: String, trim: true },
      network: { type: String, trim: true },
      proofNote: { type: String, trim: true },
      proofUrl: { type: String, trim: true },
      submittedAt: { type: Date },
    },
    reviewNote: { type: String },

    verificationAttempts: { type: Number, default: 0 },
    lastVerifiedAt: { type: Date },
    lastHttpStatus: { type: Number },
    lastWebhookAt: { type: Date },
    lastWebhookEventKey: { type: String, trim: true },
    diagnosticCategory: { type: String, trim: true },
    diagnosticEvents: {
      type: [
        {
          _id: false,
          at: { type: Date, default: Date.now },
          source: {
            type: String,
            enum: ['GATEWAY_INIT', 'GATEWAY_CHARGE', 'VERIFY_API', 'WEBHOOK', 'TIMEOUT_RECOVERY'],
          },
          httpStatus: { type: Number },
          durationMs: { type: Number },
          providerCode: { type: String, trim: true },
          providerStatus: { type: String, trim: true },
          category: { type: String, trim: true },
          sid: { type: String, trim: true },
          orderId: { type: String, trim: true },
          paymentType: { type: String, trim: true },
          maskedAccount: { type: String, trim: true },
          amount: { type: String, trim: true },
          currency: { type: String, trim: true },
          message: { type: String, trim: true },
        },
      ],
      default: [],
    },

    expiresAt: { type: Date, index: true },
  },
  { timestamps: true },
);

// Atomic anti-replay unique constraint across verified/claimed provider references & txHashes.
paymentSchema.index(
  { method: 1, reference: 1 },
  {
    unique: true,
    partialFilterExpression: { reference: { $type: 'string' } },
  },
);
// Atomic anti-replay constraint ensuring a Sifalo Pay `sid` maps to at most one SSoma payment.
paymentSchema.index(
  { method: 1, providerSid: 1 },
  {
    unique: true,
    partialFilterExpression: { providerSid: { $type: 'string' } },
  },
);
paymentSchema.index({ orderCode: 1, status: 1 });

export type PaymentDoc = HydratedDocument<InferSchemaType<typeof paymentSchema>>;
export const Payment = model<PaymentDoc>('Payment', paymentSchema);
export type { PaymentMethod, PaymentStatus, VerificationSource };
