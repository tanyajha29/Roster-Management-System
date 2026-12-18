import { AuditAction } from '@datastraw/contracts';
import mongoose, { Types } from 'mongoose';
import { AuditEventModel } from '../models';

export interface RecordAuditParams {
  organizationId?: string | Types.ObjectId | null;
  actor?: {
    id?: string | null;
    email?: string | null;
    role?: string | null;
    organizationId?: string | null;
  } | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  requestId: string;
  summary: string;
  metadata?: Record<string, unknown>;
}

export async function recordAuditEvent(
  params: RecordAuditParams,
  session?: mongoose.ClientSession,
): Promise<void> {
  const rawOrgId = params.organizationId ?? params.actor?.organizationId ?? null;
  const organizationId = rawOrgId ? new Types.ObjectId(rawOrgId.toString()) : null;
  await AuditEventModel.create(
    [
      {
        organizationId,
        actorId: params.actor?.id ? new Types.ObjectId(params.actor.id) : null,
        actorEmail: params.actor?.email ?? null,
        actorRole: params.actor?.role ?? null,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId,
        requestId: params.requestId,
        summary: params.summary.slice(0, 500),
        metadata: params.metadata ?? {},
      },
    ],
    session ? { session } : undefined,
  );
}
