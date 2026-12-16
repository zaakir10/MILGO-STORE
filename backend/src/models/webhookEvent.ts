import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/**
 * Webhook replay-prevention & delivery diagnostic log.
 * Records processed webhook event IDs (Svix `svix-id`, Binance Pay `BinancePay-Nonce`,
 * Sifalo `X-Sifalo-Delivery-Id` / `event_id`, EVC webhook event id/fingerprint) with TTL expiration.
 */
const webhookEventSchema = new Schema(
  {
    eventKey: { type: String, required: true, unique: true, index: true },
    provider: {
      type: String,
      enum: ['CLERK', 'EVC_PLUS', 'BINANCE_PAY', 'SIFALO_PAY', 'SSOMA_WALLET'],
      required: true,
      index: true,
    },
    eventType: { type: String },
    referenceId: { type: String, trim: true, index: true },
    sid: { type: String, trim: true, index: true },
    providerCode: { type: String, trim: true },
    providerStatus: { type: String, trim: true },
    providerMessage: { type: String, trim: true },
    signatureVerified: { type: Boolean },
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  },
  { timestamps: true },
);

webhookEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type WebhookEventDoc = HydratedDocument<InferSchemaType<typeof webhookEventSchema>>;
export const WebhookEvent = model<WebhookEventDoc>('WebhookEvent', webhookEventSchema);
