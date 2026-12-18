import mongoose, { Schema, Types } from 'mongoose';
import { ACTIVE_STATUSES, ActiveStatus } from '@datastraw/contracts';

export interface BrandProcessDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  brandId: Types.ObjectId;
  processId: Types.ObjectId;
  code: string;
  defaultMinStaff: number;
  priority: number;
  status: ActiveStatus;
  createdAt: Date;
  updatedAt: Date;
}

const brandProcessSchema = new Schema<BrandProcessDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    brandId: { type: Schema.Types.ObjectId, ref: 'Brand', required: true },
    processId: { type: Schema.Types.ObjectId, ref: 'Process', required: true },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    defaultMinStaff: { type: Number, required: true, default: 1, min: 0, max: 500 },
    priority: { type: Number, required: true, default: 100, min: 1, max: 1000 },
    status: { type: String, enum: ACTIVE_STATUSES, default: 'active', required: true },
  },
  { timestamps: true, strict: 'throw', collection: 'brandProcesses' },
);

brandProcessSchema.index({ organizationId: 1, brandId: 1, processId: 1 }, { unique: true });
brandProcessSchema.index({ organizationId: 1, code: 1 }, { unique: true });
brandProcessSchema.index({ organizationId: 1, status: 1, priority: 1 });

export const BrandProcessModel = mongoose.model<BrandProcessDoc>('BrandProcess', brandProcessSchema);
