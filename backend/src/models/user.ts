import { Schema, model, type Model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { ROLES, type Role } from '../utils/domain.js';

/**
 * Customer / staff profile.
 * - Website accounts use their verified Clerk userId (`clerkUserId`, `authSource: 'CLERK'`).
 * - Standalone Telegram customers are automatically provisioned using their numeric
 *   Telegram user ID (`clerkUserId: 'tg:<tgUserId>'`, `authSource: 'TELEGRAM'`, `role: 'CUSTOMER'`)
 *   and may optionally link a website Clerk account later (which migrates their orders cleanly).
 * Roles are managed and validated strictly on the backend; a user cannot grant themselves ADMIN/SUPER_ADMIN.
 */
const userSchema = new Schema(
  {
    clerkUserId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    authSource: {
      type: String,
      enum: ['CLERK', 'TELEGRAM'],
      default: 'CLERK',
      index: true,
    },
    telegramUserId: {
      type: String,
      trim: true,
      sparse: true,
      unique: true,
      index: true,
    },
    telegramUsername: { type: String, trim: true, index: true },
    telegramFirstName: { type: String, trim: true },
    telegramChatId: { type: String, trim: true },
    email: { type: String, lowercase: true, trim: true, index: true },
    fullName: { type: String, trim: true },
    phone: { type: String, trim: true },
    avatarUrl: { type: String, trim: true },
    role: {
      type: String,
      enum: ROLES,
      default: 'CUSTOMER',
      index: true,
    },
    isActive: { type: Boolean, default: true, index: true },
    canManualFulfillOrders: { type: Boolean, default: true },
    canRefundOrders: { type: Boolean, default: true },
    roleAssignedAt: { type: Date },
    roleAssignedBy: { type: String },
  },
  { timestamps: true },
);

userSchema.index({ clerkUserId: 1, role: 1 });

export type UserDoc = HydratedDocument<InferSchemaType<typeof userSchema>>;
export type UserModel = Model<UserDoc>;
export const User = model<UserDoc>('User', userSchema);
export type { Role };
