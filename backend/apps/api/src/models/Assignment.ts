import mongoose, { Schema, Types } from 'mongoose';
import {
  ACTIVE_STATUSES,
  ActiveStatus,
  ASSIGNMENT_ROLES,
  AssignmentRole,
} from '@datastraw/contracts';

export interface AssignmentDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  employeeId: Types.ObjectId;
  brandProcessId: Types.ObjectId;
  brandId: Types.ObjectId;
  processId: Types.ObjectId;
  role: AssignmentRole;
  priority: number;
  exclusive: boolean;
  shiftStart?: string | null;
  shiftEnd?: string | null;
  effectiveFrom: string;
  effectiveTo?: string | null;
  status: ActiveStatus;
  createdAt: Date;
  updatedAt: Date;
}

const assignmentSchema = new Schema<AssignmentDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    brandProcessId: { type: Schema.Types.ObjectId, ref: 'BrandProcess', required: true },
    brandId: { type: Schema.Types.ObjectId, ref: 'Brand', required: true },
    processId: { type: Schema.Types.ObjectId, ref: 'Process', required: true },
    role: { type: String, enum: ASSIGNMENT_ROLES, default: 'primary', required: true },
    priority: { type: Number, default: 100, min: 1, max: 1000, required: true },
    exclusive: { type: Boolean, default: false, required: true },
    shiftStart: { type: String, default: null },
    shiftEnd: { type: String, default: null },
    effectiveFrom: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    effectiveTo: { type: String, default: null },
    status: { type: String, enum: ACTIVE_STATUSES, default: 'active', required: true },
  },
  { timestamps: true, strict: 'throw', collection: 'assignments' },
);

assignmentSchema.index({ organizationId: 1, employeeId: 1, effectiveFrom: 1, effectiveTo: 1, status: 1 });
assignmentSchema.index({ organizationId: 1, brandProcessId: 1, effectiveFrom: 1, effectiveTo: 1, status: 1 });
assignmentSchema.index({ employeeId: 1, brandProcessId: 1, effectiveFrom: 1 });
assignmentSchema.index({ organizationId: 1, brandId: 1, processId: 1, status: 1 });

export const AssignmentModel = mongoose.model<AssignmentDoc>('Assignment', assignmentSchema);
