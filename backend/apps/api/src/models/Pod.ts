import mongoose, { Schema, Types } from 'mongoose';
import { ACTIVE_STATUSES, ActiveStatus } from '@datastraw/contracts';

export interface PodDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  code: string;
  name: string;
  description?: string | null;
  podLeadEmployeeId?: Types.ObjectId | null;
  status: ActiveStatus;
  createdAt: Date;
  updatedAt: Date;
}

const podSchema = new Schema<PodDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: null, trim: true, maxlength: 500 },
    podLeadEmployeeId: { type: Schema.Types.ObjectId, ref: 'Employee', default: null },
    status: { type: String, enum: ACTIVE_STATUSES, default: 'active', required: true },
  },
  { timestamps: true, strict: 'throw', collection: 'pods' },
);

podSchema.index({ organizationId: 1, code: 1 }, { unique: true });
podSchema.index({ organizationId: 1, status: 1 });
podSchema.index({ podLeadEmployeeId: 1 });

export const PodModel = mongoose.model<PodDoc>('Pod', podSchema);
