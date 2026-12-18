import mongoose, { Schema, Types } from 'mongoose';
import { ROSTER_STATUSES, RosterStatus } from '@datastraw/contracts';

export interface RosterDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  month: string;
  version: number;
  status: RosterStatus;
  revision: number;
  masterDataRevision: number;
  inputHash: string;
  contentHash: string;
  stale: boolean;
  staleReasons: string[];
  truncated: boolean;
  diagnostics: Record<string, unknown>;
  blockingConflictCount: number;
  warningCount: number;
  coverageSummary: Record<string, unknown>;
  generatedBy?: Types.ObjectId | null;
  validatedBy?: Types.ObjectId | null;
  validatedAt?: Date | null;
  publishedBy?: Types.ObjectId | null;
  publishedAt?: Date | null;
  archivedAt?: Date | null;
  clonedFromRosterId?: Types.ObjectId | null;
  notes?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const rosterSchema = new Schema<RosterDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    month: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
    version: { type: Number, required: true, min: 1 },
    status: { type: String, enum: ROSTER_STATUSES, default: 'draft', required: true },
    revision: { type: Number, required: true, default: 1, min: 1 },
    masterDataRevision: { type: Number, required: true, default: 1, min: 1 },
    inputHash: { type: String, required: true },
    contentHash: { type: String, required: true },
    stale: { type: Boolean, required: true, default: false },
    staleReasons: { type: [String], default: [] },
    truncated: { type: Boolean, required: true, default: false },
    diagnostics: { type: Schema.Types.Mixed, default: {} },
    blockingConflictCount: { type: Number, required: true, default: 0, min: 0 },
    warningCount: { type: Number, required: true, default: 0, min: 0 },
    coverageSummary: { type: Schema.Types.Mixed, default: {} },
    generatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    validatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    validatedAt: { type: Date, default: null },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    publishedAt: { type: Date, default: null },
    archivedAt: { type: Date, default: null },
    clonedFromRosterId: { type: Schema.Types.ObjectId, ref: 'Roster', default: null },
    notes: { type: String, default: null, maxlength: 500 },
  },
  { timestamps: true, strict: 'throw', collection: 'rosters' },
);

rosterSchema.index({ organizationId: 1, month: 1, version: 1 }, { unique: true });
rosterSchema.index({ organizationId: 1, month: 1, status: 1 });
rosterSchema.index(
  { organizationId: 1, month: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['draft', 'validated'] } },
    name: 'unique_active_draft_per_month',
  },
);

export const RosterModel = mongoose.model<RosterDoc>('Roster', rosterSchema);
