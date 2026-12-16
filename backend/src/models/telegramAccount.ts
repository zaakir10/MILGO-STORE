import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/**
 * Verified 1-to-1 mapping between a Telegram user ID (`tgUserId`) and an SSoma User (`clerkUserId`).
 * - Standalone Telegram customers map to `clerkUserId: 'tg:<tgUserId>'` with `isWebsiteLinked: false`
 *   and `isAdminAllowed: false`.
 * - Optionally linked website customers / admins map to their verified Clerk ID with `isWebsiteLinked: true`.
 * Authorization NEVER relies on mutable Telegram usernames, display names, or phone numbers.
 */
const telegramAccountSchema = new Schema(
  {
    tgUserId: { type: String, required: true, unique: true, index: true },
    tgChatId: { type: String, trim: true },
    tgUsername: { type: String, trim: true, index: true },
    tgFirstName: { type: String, trim: true },
    clerkUserId: { type: String, required: true, unique: true, index: true },
    isWebsiteLinked: { type: Boolean, default: true, index: true },
    isAdminAllowed: { type: Boolean, default: false, index: true },
    linkedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

export type TelegramAccountDoc = HydratedDocument<InferSchemaType<typeof telegramAccountSchema>>;
export const TelegramAccount = model<TelegramAccountDoc>('TelegramAccount', telegramAccountSchema);

/**
 * Single-use, short-lived cryptographic token (stored ONLY as SHA-256 hash)
 * used to securely link an authenticated SSoma Clerk account to a Telegram ID.
 */
const telegramLinkTokenSchema = new Schema(
  {
    tokenHash: { type: String, required: true, unique: true, index: true },
    clerkUserId: { type: String, required: true, index: true },
    /** Optional Telegram numeric user ID binding to prevent third-party token capture. */
    expectedTgUserId: { type: String },
    purpose: {
      type: String,
      enum: ['CUSTOMER_LINK', 'ADMIN_ENROLL'],
      default: 'CUSTOMER_LINK',
    },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

// MongoDB TTL index automatically purges expired tokens
telegramLinkTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type TelegramLinkTokenDoc = HydratedDocument<
  InferSchemaType<typeof telegramLinkTokenSchema>
>;
export const TelegramLinkToken = model<TelegramLinkTokenDoc>(
  'TelegramLinkToken',
  telegramLinkTokenSchema,
);
