import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/**
 * Tracks every Telegram user who started or interacted with the Customer Bot,
 * including both web-linked customers and unlinked visitors, enabling accurate
 * Broadcast audiences, per-user language preference, blocked-chat suppression,
 * and idempotent Update Cycle completion tracking.
 */
const botSubscriberSchema = new Schema(
  {
    tgUserId: { type: String, required: true, unique: true, index: true },
    chatId: { type: String, required: true },
    username: { type: String, trim: true, default: '' },
    firstName: { type: String, trim: true, default: '' },
    lastName: { type: String, trim: true, default: '' },
    language: { type: String, enum: ['en', 'so', 'ar'], default: 'en' },
    startedAt: { type: Date, default: Date.now, index: true },
    lastInteractionAt: { type: Date, default: Date.now, index: true },
    lastCommand: { type: String, trim: true, default: '' },
    isBlockedByUser: { type: Boolean, default: false, index: true },
    completedCycleRef: { type: Number, default: 0, index: true },
  },
  { timestamps: true },
);

export type BotSubscriberDoc = HydratedDocument<InferSchemaType<typeof botSubscriberSchema>>;
export const BotSubscriber = model<BotSubscriberDoc>('BotSubscriber', botSubscriberSchema);
