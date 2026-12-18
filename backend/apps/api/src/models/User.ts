import mongoose, { Schema, Types } from 'mongoose';
import { USER_ROLES, UserRole } from '@datastraw/contracts';

export interface UserDoc {
  _id: Types.ObjectId;
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
  organizationId?: Types.ObjectId | null;
  employeeId?: Types.ObjectId | null;
  podId?: Types.ObjectId | null;
  tokenVersion: number;
  status: 'active' | 'inactive';
  isActive: boolean;
  lastLoginAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<UserDoc>(
  {
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 160 },
    passwordHash: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    role: { type: String, enum: USER_ROLES, required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', default: null },
    podId: { type: Schema.Types.ObjectId, ref: 'Pod', default: null },
    tokenVersion: { type: Number, default: 0, required: true },
    status: { type: String, enum: ['active', 'inactive'], default: 'active', required: true },
    isActive: { type: Boolean, default: true, required: true },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true, strict: 'throw', collection: 'users' },
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ organizationId: 1, role: 1, isActive: 1 });
userSchema.index({ role: 1, isActive: 1 });
userSchema.index({ employeeId: 1 });

export const UserModel = mongoose.model<UserDoc>('User', userSchema);
