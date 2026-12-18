import mongoose, { Schema, Types } from 'mongoose';
import { ACTIVE_STATUSES, ActiveStatus } from '@datastraw/contracts';

export interface EmployeeDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  employeeCode: string;
  name: string;
  email: string;
  podId: Types.ObjectId;
  region: string;
  startDate: string;
  endDate?: string | null;
  skills: string[];
  maxAssignmentsPerDay?: number | null;
  status: ActiveStatus;
  createdAt: Date;
  updatedAt: Date;
}

const employeeSchema = new Schema<EmployeeDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    employeeCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 160 },
    podId: { type: Schema.Types.ObjectId, ref: 'Pod', required: true },
    region: { type: String, required: true, trim: true, default: 'IN-DEFAULT', maxlength: 80 },
    startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDate: { type: String, default: null },
    skills: { type: [String], default: [] },
    maxAssignmentsPerDay: { type: Number, default: null, min: 1, max: 10 },
    status: { type: String, enum: ACTIVE_STATUSES, default: 'active', required: true },
  },
  { timestamps: true, strict: 'throw', collection: 'employees' },
);

employeeSchema.index({ organizationId: 1, employeeCode: 1 }, { unique: true });
employeeSchema.index({ organizationId: 1, email: 1 }, { unique: true });
employeeSchema.index({ organizationId: 1, podId: 1, status: 1 });
employeeSchema.index({ organizationId: 1, status: 1, startDate: 1, endDate: 1 });
employeeSchema.index({ name: 'text', employeeCode: 'text', email: 'text' });

export const EmployeeModel = mongoose.model<EmployeeDoc>('Employee', employeeSchema);
