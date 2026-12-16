import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/** Tracks executed idempotent MongoDB schema & data migrations. */
const migrationSchema = new Schema(
  {
    name: { type: String, required: true, unique: true, index: true },
    appliedAt: { type: Date, default: () => new Date() },
    meta: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: false },
);

export type MigrationDoc = HydratedDocument<InferSchemaType<typeof migrationSchema>>;
export const Migration = model<MigrationDoc>('Migration', migrationSchema);
