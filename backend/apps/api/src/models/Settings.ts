import mongoose, { Schema, Types } from 'mongoose';

export interface SettingsDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  key: 'company';
  timezone: string;
  weekStartsOn: number;
  offsPerWeek: number;
  quotaCountsHoliday: boolean;
  maxConsecutiveWorkDays?: number | null;
  maxAssignmentsPerEmployeePerDay: number;
  searchBudgetNodes: number;
  defaultMinStaff: number;
  masterDataRevision: number;
  revision: number;
  monthlyVersionCounters: Map<string, number>;
  createdAt: Date;
  updatedAt: Date;
}

const settingsSchema = new Schema<SettingsDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    key: { type: String, enum: ['company'], default: 'company', required: true },
    timezone: { type: String, default: 'Asia/Kolkata', required: true },
    weekStartsOn: { type: Number, default: 0, min: 0, max: 6, required: true },
    offsPerWeek: { type: Number, default: 1, min: 0, max: 6, required: true },
    quotaCountsHoliday: { type: Boolean, default: false, required: true },
    maxConsecutiveWorkDays: { type: Number, default: 6, min: 1, max: 31 },
    maxAssignmentsPerEmployeePerDay: { type: Number, default: 3, min: 1, max: 10, required: true },
    searchBudgetNodes: { type: Number, default: 20000, min: 100, max: 500000, required: true },
    defaultMinStaff: { type: Number, default: 1, min: 0, max: 500, required: true },
    masterDataRevision: { type: Number, default: 1, min: 1, required: true },
    revision: { type: Number, default: 1, min: 1, required: true },
    monthlyVersionCounters: { type: Map, of: Number, default: () => new Map() },
  },
  { timestamps: true, strict: 'throw', collection: 'settings' },
);

settingsSchema.index({ organizationId: 1, key: 1 }, { unique: true });

export const SettingsModel = mongoose.model<SettingsDoc>('Settings', settingsSchema);
