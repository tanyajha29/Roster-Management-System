import mongoose, { Schema, Types } from 'mongoose';
import { ACTIVE_STATUSES, ActiveStatus } from '@datastraw/contracts';

export interface OrganizationDoc {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  organizationCode: string;
  ownerUserId?: Types.ObjectId | null;
  status: ActiveStatus;
  createdAt: Date;
  updatedAt: Date;
}

const organizationSchema = new Schema<OrganizationDoc>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 140 },
    organizationCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    ownerUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    status: { type: String, enum: ACTIVE_STATUSES, default: 'active', required: true },
  },
  { timestamps: true, strict: 'throw', collection: 'organizations' },
);

organizationSchema.index({ organizationCode: 1 }, { unique: true });
organizationSchema.index({ slug: 1 }, { unique: true });
organizationSchema.index({ ownerUserId: 1 });
organizationSchema.index({ status: 1 });

export const OrganizationModel = mongoose.model<OrganizationDoc>('Organization', organizationSchema);
