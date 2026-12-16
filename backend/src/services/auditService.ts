import type { Request } from 'express';
import { AuditLog } from '../models/index.js';
import { isDbConnected } from '../config/db.js';
import { logger } from '../utils/logger.js';

export interface RecordAuditInput {
  actor: string;
  actorRole?: string;
  action: string;
  entityType?: string;
  entityId?: string;
  meta?: Record<string, unknown>;
  req?: Request;
}

/**
 * Append-only audit logger. Never throws into the caller's critical path if DB is unreachable,
 * while always emitting a structured security log entry.
 */
export async function recordAudit(input: RecordAuditInput): Promise<void> {
  const ip =
    input.req?.ip ||
    (typeof input.req?.headers['x-forwarded-for'] === 'string'
      ? input.req.headers['x-forwarded-for'].split(',')[0]?.trim()
      : undefined);
  const userAgent =
    typeof input.req?.headers['user-agent'] === 'string'
      ? input.req.headers['user-agent'].slice(0, 256)
      : undefined;

  logger.info(
    {
      audit: true,
      actor: input.actor,
      actorRole: input.actorRole,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
    },
    'Audit event recorded',
  );

  if (!isDbConnected()) return;

  try {
    await AuditLog.create({
      actor: input.actor,
      actorRole: input.actorRole,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      meta: input.meta ?? {},
      ip,
      userAgent,
    });
  } catch (err) {
    logger.error({ err, action: input.action }, 'Failed to persist AuditLog entry');
  }
}
