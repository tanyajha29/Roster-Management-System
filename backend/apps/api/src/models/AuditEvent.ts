import mongoose, { Schema, Types } from 'mongoose';
import { AUDIT_ACTIONS, AuditAction } from '@datastraw/contracts';

export interface AuditEventDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  actorId?: Types.ObjectId | null;
  actorEmail?: string | null;
  actorRole?: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  requestId: string;
  summary: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

const auditEventSchema = new Schema<AuditEventDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    actorEmail: { type: String, default: null },
    actorRole: { type: String, default: null },
    action: { type: String, enum: AUDIT_ACTIONS, required: true },
    entityType: { type: String, required: true, trim: true },
    entityId: { type: String, required: true, trim: true },
    requestId: { type: String, required: true, trim: true },
    summary: { type: String, required: true, maxlength: 500 },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false }, strict: 'throw', collection: 'auditEvents' },
);

// Enforce append-only semantics
auditEventSchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete'], function () {
  throw new Error('Audit events are append-only and cannot be modified or deleted');
});

auditEventSchema.index({ organizationId: 1, createdAt: -1 });
auditEventSchema.index({ entityType: 1, entityId: 1, createdAt: -1 });
auditEventSchema.index({ actorId: 1, createdAt: -1 });
auditEventSchema.index({ action: 1, createdAt: -1 });
auditEventSchema.index({ createdAt: -1 });

export const AuditEventModel = mongoose.model<AuditEventDoc>('AuditEvent', auditEventSchema);
