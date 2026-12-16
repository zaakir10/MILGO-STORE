import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

export type TelegramAnnouncementType =
  | 'PURCHASE_NOTIFICATION'
  | 'NEW_PRODUCT'
  | 'RESTOCK'
  | 'SOLD_OUT'
  | 'AVAILABLE_CATALOG'
  | 'CUSTOM_ANNOUNCEMENT';

export type TelegramAnnouncementStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'SKIPPED';

/**
 * Idempotent delivery and audit log for Telegram group purchase alerts, channel product/stock
 * announcements, available-catalog publications, and custom admin channel posts.
 *
 * `dedupeKey` enforces unique at-most-once delivery for order purchase notifications
 * (`purchase_notify:<orderCode>`) and new product announcements (`channel_new_product:<productId>`).
 */
const telegramAnnouncementLogSchema = new Schema(
  {
    type: {
      type: String,
      enum: [
        'PURCHASE_NOTIFICATION',
        'NEW_PRODUCT',
        'RESTOCK',
        'SOLD_OUT',
        'AVAILABLE_CATALOG',
        'CUSTOM_ANNOUNCEMENT',
      ],
      required: true,
      index: true,
    },
    dedupeKey: { type: String, trim: true, sparse: true, unique: true },
    productId: { type: String, trim: true, index: true },
    orderCode: { type: String, trim: true, index: true },
    targetChatId: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: ['PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'SKIPPED'],
      default: 'PENDING',
      index: true,
    },
    messageIds: [{ type: Number }],
    messageCount: { type: Number, default: 0 },
    productCount: { type: Number, default: 0 },
    summary: { type: String, trim: true, maxlength: 500, default: '' },
    errorMessage: { type: String, trim: true, maxlength: 500, default: '' },
    createdByClerkId: { type: String, trim: true, default: 'system' },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

telegramAnnouncementLogSchema.index({ type: 1, productId: 1, createdAt: -1 });
telegramAnnouncementLogSchema.index({ createdAt: -1 });

export type TelegramAnnouncementLogDoc = HydratedDocument<
  InferSchemaType<typeof telegramAnnouncementLogSchema>
>;
export const TelegramAnnouncementLog = model<TelegramAnnouncementLogDoc>(
  'TelegramAnnouncementLog',
  telegramAnnouncementLogSchema,
);
