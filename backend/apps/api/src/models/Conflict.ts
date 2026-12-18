import mongoose, { Schema, Types } from 'mongoose';
import {
  CONFLICT_ROOT_CAUSES,
  CONFLICT_SEVERITIES,
  CONFLICT_STATUSES,
  CONFLICT_TYPES,
  ConflictRootCause,
  ConflictSeverity,
  ConflictStatus,
  ConflictType,
  SUGGESTION_ACTION_TYPES,
  SUGGESTION_SCOPES,
  SuggestionActionType,
  SuggestionScope,
} from '@datastraw/contracts';

export interface SuggestedActionSubdoc {
  actionType: SuggestionActionType;
  scope: SuggestionScope;
  title: string;
  description: string;
  params: Record<string, unknown>;
}

export interface ConflictDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  rosterId: Types.ObjectId;
  fingerprint: string;
  type: ConflictType;
  severity: ConflictSeverity;
  rootCause?: ConflictRootCause | null;
  status: ConflictStatus;
  date: string;
  brandProcessId?: Types.ObjectId | null;
  brandId?: Types.ObjectId | null;
  processId?: Types.ObjectId | null;
  employeeId?: Types.ObjectId | null;
  requiredStaffing?: number;
  assignedPool?: number;
  eligiblePool?: number;
  assignableCapacity?: number;
  actualCoverage?: number;
  eligibleEmployeeIds: string[];
  scheduledEmployeeIds: string[];
  blockedEmployees: Array<{ employeeId: string; reason: string }>;
  explanation: string;
  suggestions: SuggestedActionSubdoc[];
  resolutionNote?: string | null;
  resolvedBy?: Types.ObjectId | null;
  resolvedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const suggestedActionSchema = new Schema<SuggestedActionSubdoc>(
  {
    actionType: { type: String, enum: SUGGESTION_ACTION_TYPES, required: true },
    scope: { type: String, enum: SUGGESTION_SCOPES, required: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    params: { type: Schema.Types.Mixed, default: {} },
  },
  { _id: false },
);

const blockedEmployeeSchema = new Schema(
  {
    employeeId: { type: String, required: true },
    reason: { type: String, required: true },
  },
  { _id: false },
);

const conflictSchema = new Schema<ConflictDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    rosterId: { type: Schema.Types.ObjectId, ref: 'Roster', required: true },
    fingerprint: { type: String, required: true },
    type: { type: String, enum: CONFLICT_TYPES, required: true },
    severity: { type: String, enum: CONFLICT_SEVERITIES, required: true },
    rootCause: { type: String, enum: CONFLICT_ROOT_CAUSES, default: null },
    status: { type: String, enum: CONFLICT_STATUSES, default: 'open', required: true },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    brandProcessId: { type: Schema.Types.ObjectId, ref: 'BrandProcess', default: null },
    brandId: { type: Schema.Types.ObjectId, ref: 'Brand', default: null },
    processId: { type: Schema.Types.ObjectId, ref: 'Process', default: null },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', default: null },
    requiredStaffing: { type: Number, default: undefined },
    assignedPool: { type: Number, default: undefined },
    eligiblePool: { type: Number, default: undefined },
    assignableCapacity: { type: Number, default: undefined },
    actualCoverage: { type: Number, default: undefined },
    eligibleEmployeeIds: { type: [String], default: [] },
    scheduledEmployeeIds: { type: [String], default: [] },
    blockedEmployees: { type: [blockedEmployeeSchema], default: [] },
    explanation: { type: String, required: true },
    suggestions: { type: [suggestedActionSchema], default: [] },
    resolutionNote: { type: String, default: null, maxlength: 500 },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: 'throw', collection: 'conflicts' },
);

conflictSchema.index({ rosterId: 1, fingerprint: 1 }, { unique: true });
conflictSchema.index({ rosterId: 1, status: 1, severity: 1 });
conflictSchema.index({ rosterId: 1, date: 1 });
conflictSchema.index({ rosterId: 1, brandId: 1, processId: 1 });

export const ConflictModel = mongoose.model<ConflictDoc>('Conflict', conflictSchema);
