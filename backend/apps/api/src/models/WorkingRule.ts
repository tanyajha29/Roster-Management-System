import mongoose, { Schema, Types } from 'mongoose';
import {
  ACTIVE_STATUSES,
  ActiveStatus,
  RULE_PRESETS,
  RulePreset,
  WORKING_RULE_SCOPES,
  WorkingRuleScope,
} from '@datastraw/contracts';

export interface DateExceptionSubdoc {
  date: string;
  isOpen: boolean;
  minStaff?: number | null;
  reason?: string;
}

export interface WorkingRuleDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  scope: WorkingRuleScope;
  scopeKey: string;
  brandId?: Types.ObjectId | null;
  brandProcessId?: Types.ObjectId | null;
  name: string;
  rulePreset: RulePreset;
  operatingWeekdays: number[];
  minStaff: number;
  weekdayStaffing: Map<string, number>;
  dateExceptions: DateExceptionSubdoc[];
  effectiveFrom: string;
  effectiveTo?: string | null;
  priority: number;
  status: ActiveStatus;
  createdAt: Date;
  updatedAt: Date;
}

const dateExceptionSchema = new Schema<DateExceptionSubdoc>(
  {
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    isOpen: { type: Boolean, required: true },
    minStaff: { type: Number, default: null, min: 0, max: 500 },
    reason: { type: String, default: undefined, maxlength: 250 },
  },
  { _id: false },
);

const workingRuleSchema = new Schema<WorkingRuleDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    scope: { type: String, enum: WORKING_RULE_SCOPES, required: true },
    scopeKey: { type: String, required: true, trim: true },
    brandId: { type: Schema.Types.ObjectId, ref: 'Brand', default: null },
    brandProcessId: { type: Schema.Types.ObjectId, ref: 'BrandProcess', default: null },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    rulePreset: { type: String, enum: RULE_PRESETS, default: 'SUNDAY_HOLIDAY_OFF', required: true },
    operatingWeekdays: { type: [Number], default: [1, 2, 3, 4, 5, 6], required: true },
    minStaff: { type: Number, required: true, default: 1, min: 0, max: 500 },
    weekdayStaffing: { type: Map, of: Number, default: () => new Map() },
    dateExceptions: { type: [dateExceptionSchema], default: [] },
    effectiveFrom: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    effectiveTo: { type: String, default: null },
    priority: { type: Number, required: true, default: 100, min: 1, max: 1000 },
    status: { type: String, enum: ACTIVE_STATUSES, default: 'active', required: true },
  },
  { timestamps: true, strict: 'throw', collection: 'workingRules' },
);

workingRuleSchema.index({ organizationId: 1, scopeKey: 1, effectiveFrom: 1, priority: 1 }, { unique: true });
workingRuleSchema.index({ organizationId: 1, scope: 1, status: 1, effectiveFrom: -1 });
workingRuleSchema.index({ brandId: 1, status: 1 });
workingRuleSchema.index({ brandProcessId: 1, status: 1 });

export const WorkingRuleModel = mongoose.model<WorkingRuleDoc>('WorkingRule', workingRuleSchema);
