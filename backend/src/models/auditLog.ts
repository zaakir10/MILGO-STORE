import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/**
 * Append-only audit trail of administrative, financial, and security-relevant events.
 */
const auditLogSchema = new Schema(
  {
    actor: { type: String, required: true, index: true },
    actorRole: { type: String },
    action: { type: String, required: true, index: true },
    entityType: { type: String, index: true },
    entityId: { type: String, index: true },
    meta: { type: Schema.Types.Mixed },
    ip: { type: String },
    userAgent: { type: String },
  },
  { timestamps: true },
);

auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ createdAt: -1 });

export type AuditLogDoc = HydratedDocument<InferSchemaType<typeof auditLogSchema>>;
export const AuditLog = model<AuditLogDoc>('AuditLog', auditLogSchema);
