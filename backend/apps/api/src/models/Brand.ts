import mongoose, { Schema, Types } from 'mongoose';
import { ACTIVE_STATUSES, ActiveStatus } from '@datastraw/contracts';

export interface BrandDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  code: string;
  name: string;
  region: string;
  description?: string | null;
  status: ActiveStatus;
  createdAt: Date;
  updatedAt: Date;
}

const brandSchema = new Schema<BrandDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    region: { type: String, required: true, trim: true, default: 'IN-DEFAULT', maxlength: 80 },
    description: { type: String, default: null, trim: true, maxlength: 500 },
    status: { type: String, enum: ACTIVE_STATUSES, default: 'active', required: true },
  },
  { timestamps: true, strict: 'throw', collection: 'brands' },
);

brandSchema.index({ organizationId: 1, code: 1 }, { unique: true });
brandSchema.index({ organizationId: 1, status: 1, name: 1 });

export const BrandModel = mongoose.model<BrandDoc>('Brand', brandSchema);
