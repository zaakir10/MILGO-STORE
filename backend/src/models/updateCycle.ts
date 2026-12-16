import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

export type UpdateCycleStatus =
  | 'PREPARING'
  | 'ACTIVE'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'FAILED';

/**
 * Tracks bot onboarding update cycles without broadcasting mass messages.
 * Customers who interact during an ACTIVE cycle are prompted once to run `/start`
 * so their menu and onboarding refresh cleanly.
 */
const updateCycleSchema = new Schema(
  {
    refNumber: { type: Number, required: true, unique: true, index: true },
    status: {
      type: String,
      enum: ['PREPARING', 'ACTIVE', 'COMPLETED', 'CANCELLED', 'FAILED'],
      default: 'ACTIVE',
      index: true,
    },
    promptMessage: {
      type: String,
      trim: true,
      maxlength: 600,
      default:
        'A new SSoma store bot update is available. Please tap /start below to load the latest menu and features.',
    },
    eligibleCount: { type: Number, default: 0, min: 0 },
    restartedCount: { type: Number, default: 0, min: 0 },
    startedByClerkId: { type: String, required: true },
    stoppedByClerkId: { type: String, default: '' },
    errorReason: { type: String, default: '' },
    startedAt: { type: Date, default: Date.now },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export type UpdateCycleDoc = HydratedDocument<InferSchemaType<typeof updateCycleSchema>>;
export const UpdateCycle = model<UpdateCycleDoc>('UpdateCycle', updateCycleSchema);
