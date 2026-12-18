import mongoose, { Schema, Types } from 'mongoose';
import {
  APPROVAL_STATUSES,
  ApprovalStatus,
  LEAVE_TYPES,
  LeaveType,
} from '@datastraw/contracts';

export interface LeaveDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  employeeId: Types.ObjectId;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  status: ApprovalStatus;
  reason?: string | null;
  decidedBy?: Types.ObjectId | null;
  decidedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const leaveSchema = new Schema<LeaveDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    leaveType: { type: String, enum: LEAVE_TYPES, required: true },
    startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    status: { type: String, enum: APPROVAL_STATUSES, default: 'pending', required: true },
    reason: { type: String, default: null, maxlength: 500 },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    decidedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: 'throw', collection: 'leaves' },
);

leaveSchema.index({ organizationId: 1, employeeId: 1, startDate: 1, endDate: 1, status: 1 });
leaveSchema.index({ organizationId: 1, status: 1, startDate: 1 });

export const LeaveModel = mongoose.model<LeaveDoc>('Leave', leaveSchema);
