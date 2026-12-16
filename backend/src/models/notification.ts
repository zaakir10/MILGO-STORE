import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/**
 * In-app / Telegram / Email notification record.
 * Sensitive credentials, passwords, or API keys are NEVER stored in notification bodies.
 */
export const NOTIFICATION_TYPES = [
  'PAYMENT_SUCCESS',
  'PAYMENT_REVIEW',
  'PAYMENT_REJECTED',
  'PAYMENT_FAILED',
  'PAYMENT_REFUNDED',
  'PAYMENT_CANCELLED',
  'WALLET_CREDITED',
  'WALLET_REFUNDED',
  'WALLET_ADJUSTMENT',
  'ORDER_PROCESSING',
  'ORDER_MANUAL_REVIEW',
  'ORDER_MANUAL_FULFILLED',
  'ORDER_DELIVERED',
  'ORDER_FAILED',
  'ACCOUNT_EVENT',
  'ADMIN_SECURITY_ALERT',
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

const notificationSchema = new Schema(
  {
    /** Target customer `clerkUserId`, or `'ADMIN'` for administrative/security alerts. */
    userClerkId: { type: String, required: true, index: true },
    orderCode: { type: String, index: true },
    type: {
      type: String,
      enum: NOTIFICATION_TYPES,
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true },
    body: { type: String, trim: true },
    isRead: { type: Boolean, default: false, index: true },
    channels: [{ type: String }],
    emailTo: { type: String, trim: true, lowercase: true },
    emailSubject: { type: String, trim: true },
    emailStatus: {
      type: String,
      enum: ['NOT_APPLICABLE', 'PENDING', 'SENT', 'RETRY_QUEUED', 'FAILED'],
      default: 'NOT_APPLICABLE',
      index: true,
    },
    emailAttempts: { type: Number, default: 0, min: 0 },
    emailLastError: { type: String },
    emailSentAt: { type: Date },
    emailNextRetryAt: { type: Date },
    emailTemplateKey: { type: String, trim: true },
  },
  { timestamps: true },
);

notificationSchema.index({ userClerkId: 1, createdAt: -1 });

export type NotificationDoc = HydratedDocument<InferSchemaType<typeof notificationSchema>>;
export const Notification = model<NotificationDoc>('Notification', notificationSchema);
