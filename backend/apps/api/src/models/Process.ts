import mongoose, { Schema, Types } from 'mongoose';
import { ACTIVE_STATUSES, ActiveStatus } from '@datastraw/contracts';

export interface ProcessDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  code: string;
  name: string;
  description?: string | null;
  status: ActiveStatus;
  createdAt: Date;
  updatedAt: Date;
}

const processSchema = new Schema<ProcessDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: null, trim: true, maxlength: 500 },
    status: { type: String, enum: ACTIVE_STATUSES, default: 'active', required: true },
  },
  { timestamps: true, strict: 'throw', collection: 'processes' },
);

processSchema.index({ organizationId: 1, code: 1 }, { unique: true });
processSchema.index({ organizationId: 1, status: 1, name: 1 });

export const ProcessModel = mongoose.model<ProcessDoc>('Process', processSchema);
