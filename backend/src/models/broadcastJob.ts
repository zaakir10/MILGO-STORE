import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

export type BroadcastAudience =
  | 'ALL_SUBSCRIBERS'
  | 'ACTIVE_30D'
  | 'LINKED_CUSTOMERS'
  | 'UNLINKED_SUBSCRIBERS';

export type BroadcastStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'CANCELLED' | 'FAILED';

const broadcastButtonSchema = new Schema(
  {
    text: { type: String, required: true, trim: true, maxlength: 64 },
    actionType: { type: String, enum: ['URL', 'CALLBACK'], required: true },
    value: { type: String, required: true, trim: true, maxlength: 300 },
  },
  { _id: false },
);

const broadcastFailureSchema = new Schema(
  {
    tgUserId: { type: String, required: true },
    errorCode: { type: Number, default: 0 },
    reason: { type: String, required: true, maxlength: 300 },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const broadcastJobSchema = new Schema(
  {
    jobCode: { type: String, required: true, unique: true, index: true },
    createdByClerkId: { type: String, required: true, index: true },
    format: { type: String, enum: ['HTML', 'Markdown'], default: 'HTML' },
    message: { type: String, required: true, maxlength: 4000 },
    mediaType: { type: String, enum: ['NONE', 'PHOTO'], default: 'NONE' },
    mediaUrl: { type: String, trim: true, maxlength: 500, default: '' },
    buttons: { type: [broadcastButtonSchema], default: [] },
    audience: {
      type: String,
      enum: ['ALL_SUBSCRIBERS', 'ACTIVE_30D', 'LINKED_CUSTOMERS', 'UNLINKED_SUBSCRIBERS'],
      default: 'ALL_SUBSCRIBERS',
    },
    status: {
      type: String,
      enum: ['PENDING', 'RUNNING', 'COMPLETED', 'CANCELLED', 'FAILED'],
      default: 'PENDING',
      index: true,
    },
    totalRecipients: { type: Number, default: 0 },
    acceptedByTelegramCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    pendingCount: { type: Number, default: 0 },
    recipientTgIds: [{ type: String }],
    dispatchedTgIds: [{ type: String }],
    failures: { type: [broadcastFailureSchema], default: [] },
    cancelRequested: { type: Boolean, default: false },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export type BroadcastJobDoc = HydratedDocument<InferSchemaType<typeof broadcastJobSchema>>;
export const BroadcastJob = model<BroadcastJobDoc>('BroadcastJob', broadcastJobSchema);
