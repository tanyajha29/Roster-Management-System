import mongoose, { Schema, Types } from 'mongoose';
import {
  ACTIVE_STATUSES,
  ActiveStatus,
  HOLIDAY_SCOPES,
  HolidayScope,
} from '@datastraw/contracts';

export interface HolidayDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  date: string;
  name: string;
  scope: HolidayScope;
  scopeKey: string;
  brandId?: Types.ObjectId | null;
  region?: string | null;
  status: ActiveStatus;
  createdAt: Date;
  updatedAt: Date;
}

const holidaySchema = new Schema<HolidayDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    scope: { type: String, enum: HOLIDAY_SCOPES, default: 'company', required: true },
    scopeKey: { type: String, required: true, trim: true },
    brandId: { type: Schema.Types.ObjectId, ref: 'Brand', default: null },
    region: { type: String, default: null, trim: true, maxlength: 80 },
    status: { type: String, enum: ACTIVE_STATUSES, default: 'active', required: true },
  },
  { timestamps: true, strict: 'throw', collection: 'holidays' },
);

holidaySchema.index({ organizationId: 1, date: 1, scopeKey: 1 }, { unique: true });
holidaySchema.index({ organizationId: 1, date: 1, status: 1 });

export const HolidayModel = mongoose.model<HolidayDoc>('Holiday', holidaySchema);
