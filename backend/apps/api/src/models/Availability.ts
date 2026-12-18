import mongoose, { Schema, Types } from 'mongoose';
import { APPROVAL_STATUSES, ApprovalStatus } from '@datastraw/contracts';

export interface AvailabilityDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  employeeId: Types.ObjectId;
  fixedWeeklyOffs: number[];
  preferredWeeklyOffs: number[];
  unavailableDates: string[];
  effectiveFrom: string;
  effectiveTo?: string | null;
  status: ApprovalStatus;
  notes?: string | null;
  decidedBy?: Types.ObjectId | null;
  decidedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const availabilitySchema = new Schema<AvailabilityDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    fixedWeeklyOffs: { type: [Number], default: [] },
    preferredWeeklyOffs: { type: [Number], default: [] },
    unavailableDates: { type: [String], default: [] },
    effectiveFrom: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    effectiveTo: { type: String, default: null },
    status: { type: String, enum: APPROVAL_STATUSES, default: 'approved', required: true },
    notes: { type: String, default: null, maxlength: 500 },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    decidedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: 'throw', collection: 'availability' },
);

availabilitySchema.index({ organizationId: 1, employeeId: 1, effectiveFrom: 1, effectiveTo: 1, status: 1 });
availabilitySchema.index({ organizationId: 1, status: 1 });

export const AvailabilityModel = mongoose.model<AvailabilityDoc>('Availability', availabilitySchema);
