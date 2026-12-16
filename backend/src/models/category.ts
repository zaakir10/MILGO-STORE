import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/**
 * SSOMA product category. Managed by administrators with independent Website & Telegram visibility.
 */
const categorySchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    description: { type: String, trim: true, default: '' },
    /** Optional category image URL or local `/uploads/products/...` path. */
    image: { type: String, trim: true, default: '' },
    icon: { type: String, trim: true, default: 'Layers' },
    sortOrder: { type: Number, default: 0 },

    /** Active status (mirrored with `isPublished` for backward compatibility). */
    isActive: { type: Boolean, default: true, index: true },
    isPublished: { type: Boolean, default: true, index: true },
    websiteVisible: { type: Boolean, default: true, index: true },
    telegramVisible: { type: Boolean, default: true, index: true },

    externalKey: { type: String, trim: true, default: '', index: true },
    externalProviderId: { type: String, trim: true, default: '' },
    isProviderCategory: { type: Boolean, default: false },
  },
  { timestamps: true },
);

categorySchema.index({ isActive: 1, isPublished: 1, sortOrder: 1 });
categorySchema.index({ isActive: 1, websiteVisible: 1, sortOrder: 1 });
categorySchema.index({ isActive: 1, telegramVisible: 1, sortOrder: 1 });

export type CategoryDoc = HydratedDocument<InferSchemaType<typeof categorySchema>>;
export const Category = model<CategoryDoc>('Category', categorySchema);
