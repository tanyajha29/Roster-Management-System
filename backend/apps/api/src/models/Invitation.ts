import mongoose, { Schema, Types } from 'mongoose';
import { INVITATION_STATUSES, InvitationStatus } from '@datastraw/contracts';

export interface InvitationDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  code: string;
  email?: string | null;
  role: 'employee' | 'pod_lead';
  podId?: Types.ObjectId | null;
  status: InvitationStatus;
  expiresAt: Date;
  invitedBy: Types.ObjectId;
  acceptedBy?: Types.ObjectId | null;
  acceptedAt?: Date | null;
  revokedBy?: Types.ObjectId | null;
  revokedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const invitationSchema = new Schema<InvitationDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 48 },
    email: { type: String, default: null, trim: true, lowercase: true, maxlength: 160 },
    role: { type: String, enum: ['employee', 'pod_lead'], default: 'employee', required: true },
    podId: { type: Schema.Types.ObjectId, ref: 'Pod', default: null },
    status: { type: String, enum: INVITATION_STATUSES, default: 'pending', required: true },
    expiresAt: { type: Date, required: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    acceptedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    acceptedAt: { type: Date, default: null },
    revokedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: 'throw', collection: 'invitations' },
);

invitationSchema.index({ code: 1 }, { unique: true });
invitationSchema.index({ organizationId: 1, status: 1, createdAt: -1 });
invitationSchema.index({ organizationId: 1, email: 1, status: 1 });
invitationSchema.index({ expiresAt: 1 });

export const InvitationModel = mongoose.model<InvitationDoc>('Invitation', invitationSchema);
