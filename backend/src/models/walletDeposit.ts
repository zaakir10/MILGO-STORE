import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import {
  PAYMENT_STATUSES,
  TOPUP_PAYMENT_METHODS,
  type PaymentStatus,
  type TopUpPaymentMethod,
  type VerificationSource,
} from '../utils/domain.js';

/**
 * Dedicated Customer Wallet Deposit Record (Flow B — strictly separated from Product Orders).
 *
 * Canonical required fields:
 *  - `depositId` (unique deposit reference `DEP-...`, synced with `depositCode`)
 *  - `userId` (owning customer identity, synced with `userClerkId`)
 *  - `amount` (integer minor USD cents)
 *  - `currency` (`USD`)
 *  - `paymentProvider` (`SIFALO_PAY` | `EVC_PLUS` | `BINANCE`, synced with `method`)
 *  - `sifaloSid` (unique Sifalo Pay transaction `sid`)
 *  - `transactionReference` (verified gateway SID / EVC ref / txHash, synced with `providerReference`)
 *  - `paymentStatus` (`PENDING` | `PROCESSING` | `REVIEW` | `COMPLETED` | `FAILED` | `CANCELLED` | `EXPIRED`, synced with `status`)
 *  - `createdAt` / `updatedAt`
 *  - `confirmedAt` (timestamp when verified & credited, synced with `creditedAt`)
 *
 * Note: Does NOT require a product `order_id` or `Order` document.
 */
const walletDepositSchema = new Schema(
  {
    depositId: { type: String, required: true, trim: true },
    depositCode: { type: String, required: true, unique: true, index: true },

    userId: { type: String, required: true, index: true },
    userClerkId: { type: String, required: true, index: true },

    /** Optional legacy pointer for deposits created prior to dedicated deposit separation. */
    paymentCode: { type: String, trim: true },
    idempotencyKey: { type: String, required: true, unique: true, index: true },

    paymentProvider: { type: String, enum: TOPUP_PAYMENT_METHODS, required: true, index: true },
    method: { type: String, enum: TOPUP_PAYMENT_METHODS, required: true, index: true },

    sifaloGateway: { type: String, enum: ['checkout', 'waafi', 'edahab', 'pbwallet', 'card'] },
    sifaloPaymentType: { type: String, trim: true },
    sifaloSid: { type: String, trim: true },

    binanceMode: { type: String, enum: ['BINANCE_PAY', 'USDT_WALLET'] },
    network: { type: String, trim: true },
    token: { type: String, trim: true },
    recipient: { type: String, trim: true },
    payerPhone: { type: String, trim: true },

    providerPrepayId: { type: String, trim: true },
    providerCheckoutUrl: { type: String, trim: true },
    providerResponseCode: { type: String, trim: true },
    providerResponseMessage: { type: String, trim: true },
    webhookFingerprint: { type: String, trim: true, index: true },

    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: 'PENDING',
      index: true,
    },
    status: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: 'PENDING',
      index: true,
    },

    /** Integer minor USD cents requested by customer. */
    amount: { type: Number, required: true, min: 1 },
    currency: { type: String, default: 'USD' },

    transactionReference: { type: String, trim: true },
    providerReference: { type: String, trim: true },

    customerClaim: {
      reference: { type: String, trim: true },
      payerPhone: { type: String, trim: true },
      txHash: { type: String, trim: true },
      network: { type: String, trim: true },
      proofNote: { type: String, trim: true },
      proofUrl: { type: String, trim: true },
      submittedAt: { type: Date },
    },

    reviewNote: { type: String, trim: true },
    verifiedBy: { type: String, trim: true },
    verificationSource: {
      type: String,
      enum: ['PROVIDER_WEBHOOK', 'PROVIDER_API', 'ADMIN_MANUAL'],
    },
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
    confirmedAt: { type: Date },
    creditedAt: { type: Date },
    cancelledAt: { type: Date },
    expiresAt: { type: Date, index: true },
  },
  { timestamps: true },
);

walletDepositSchema.pre('validate', function syncCanonicalDepositFields() {
  if (this.depositId && !this.depositCode) this.depositCode = this.depositId;
  if (this.depositCode && !this.depositId) this.depositId = this.depositCode;

  if (this.userId && !this.userClerkId) this.userClerkId = this.userId;
  if (this.userClerkId && !this.userId) this.userId = this.userClerkId;

  if (this.paymentProvider && !this.method) this.method = this.paymentProvider;
  if (this.method && !this.paymentProvider) this.paymentProvider = this.method;

  if (this.paymentStatus && (!this.status || this.isModified('paymentStatus'))) {
    this.status = this.paymentStatus;
  } else if (this.status && (!this.paymentStatus || this.isModified('status'))) {
    this.paymentStatus = this.status;
  }

  if (this.transactionReference && !this.providerReference) {
    this.providerReference = this.transactionReference;
  } else if (this.providerReference && !this.transactionReference) {
    this.transactionReference = this.providerReference;
  }

  if (this.confirmedAt && !this.creditedAt) {
    this.creditedAt = this.confirmedAt;
  } else if (this.creditedAt && !this.confirmedAt) {
    this.confirmedAt = this.creditedAt;
  }
});

walletDepositSchema.index(
  { depositId: 1 },
  { unique: true, partialFilterExpression: { depositId: { $type: 'string' } } },
);
walletDepositSchema.index(
  { sifaloSid: 1 },
  { unique: true, partialFilterExpression: { sifaloSid: { $type: 'string' } } },
);
walletDepositSchema.index(
  { paymentProvider: 1, transactionReference: 1 },
  {
    unique: true,
    partialFilterExpression: { transactionReference: { $type: 'string' } },
  },
);
walletDepositSchema.index({ userClerkId: 1, createdAt: -1 });
walletDepositSchema.index({ userId: 1, createdAt: -1 });
walletDepositSchema.index({ status: 1, createdAt: -1 });
walletDepositSchema.index({ paymentStatus: 1, createdAt: -1 });

export type WalletDepositDoc = HydratedDocument<InferSchemaType<typeof walletDepositSchema>>;
export const WalletDeposit = model<WalletDepositDoc>('WalletDeposit', walletDepositSchema);
export type { TopUpPaymentMethod, PaymentStatus, VerificationSource };
