import mongoose, { Schema, Types } from 'mongoose';
import {
  ALLOCATION_SOURCES,
  ALLOCATION_TYPES,
  AllocationSource,
  AllocationType,
  ASSIGNMENT_ROLES,
  AssignmentRole,
  OFF_REASONS,
  OffReason,
  ROSTER_ENTRY_STATUSES,
  RosterEntryStatus,
} from '@datastraw/contracts';

export interface AllocationSubdoc {
  brandProcessId: Types.ObjectId;
  brandId: Types.ObjectId;
  processId: Types.ObjectId;
  allocationType: AllocationType;
  role: AssignmentRole;
  shiftStart?: string | null;
  shiftEnd?: string | null;
  source: AllocationSource;
}

export interface RosterEntryDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  rosterId: Types.ObjectId;
  employeeId: Types.ObjectId;
  podId: Types.ObjectId;
  date: string;
  status: RosterEntryStatus;
  offReason?: OffReason | null;
  allocations: AllocationSubdoc[];
  source: AllocationSource;
  locked: boolean;
  note?: string | null;
  editedBy?: Types.ObjectId | null;
  editedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const allocationSubschema = new Schema<AllocationSubdoc>(
  {
    brandProcessId: { type: Schema.Types.ObjectId, ref: 'BrandProcess', required: true },
    brandId: { type: Schema.Types.ObjectId, ref: 'Brand', required: true },
    processId: { type: Schema.Types.ObjectId, ref: 'Process', required: true },
    allocationType: { type: String, enum: ALLOCATION_TYPES, default: 'WORK', required: true },
    role: { type: String, enum: ASSIGNMENT_ROLES, default: 'primary', required: true },
    shiftStart: { type: String, default: null },
    shiftEnd: { type: String, default: null },
    source: { type: String, enum: ALLOCATION_SOURCES, default: 'engine', required: true },
  },
  { _id: false },
);

const rosterEntrySchema = new Schema<RosterEntryDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    rosterId: { type: Schema.Types.ObjectId, ref: 'Roster', required: true },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    podId: { type: Schema.Types.ObjectId, ref: 'Pod', required: true },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    status: { type: String, enum: ROSTER_ENTRY_STATUSES, required: true },
    offReason: { type: String, enum: OFF_REASONS, default: null },
    allocations: { type: [allocationSubschema], default: [] },
    source: { type: String, enum: ALLOCATION_SOURCES, default: 'engine', required: true },
    locked: { type: Boolean, default: false, required: true },
    note: { type: String, default: null, maxlength: 500 },
    editedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    editedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: 'throw', collection: 'rosterEntries' },
);

rosterEntrySchema.index({ rosterId: 1, employeeId: 1, date: 1 }, { unique: true });
rosterEntrySchema.index({ rosterId: 1, date: 1 });
rosterEntrySchema.index({ rosterId: 1, podId: 1, date: 1 });
rosterEntrySchema.index({ rosterId: 1, 'allocations.brandId': 1, date: 1 });
rosterEntrySchema.index({ rosterId: 1, 'allocations.brandProcessId': 1, date: 1 });

export const RosterEntryModel = mongoose.model<RosterEntryDoc>('RosterEntry', rosterEntrySchema);
