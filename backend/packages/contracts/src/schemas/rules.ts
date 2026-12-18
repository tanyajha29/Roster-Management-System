import { z } from 'zod';
import {
  ACTIVE_STATUSES,
  APPROVAL_STATUSES,
  HOLIDAY_SCOPES,
  LEAVE_TYPES,
  RULE_PRESETS,
  WORKING_RULE_SCOPES,
} from '../enums';
import { businessDateSchema, objectIdSchema, weekdaySchema } from './common';

export const dateExceptionSchema = z.object({
  date: businessDateSchema,
  isOpen: z.boolean(),
  minStaff: z.number().int().min(0).max(500).nullable().optional(),
  reason: z.string().trim().max(250).optional(),
});

export const weekdayStaffingSchema = z.record(
  z.enum(['0', '1', '2', '3', '4', '5', '6']),
  z.number().int().min(0).max(500),
);

export const createWorkingRuleSchema = z
  .object({
    scope: z.enum(WORKING_RULE_SCOPES),
    brandId: objectIdSchema.nullable().optional(),
    brandProcessId: objectIdSchema.nullable().optional(),
    name: z.string().trim().min(1).max(160),
    rulePreset: z.enum(RULE_PRESETS).default('SUNDAY_HOLIDAY_OFF'),
    operatingWeekdays: z.array(weekdaySchema).min(0).max(7).default([1, 2, 3, 4, 5, 6]),
    minStaff: z.number().int().min(0).max(500).default(1),
    weekdayStaffing: weekdayStaffingSchema.optional(),
    dateExceptions: z.array(dateExceptionSchema).default([]),
    effectiveFrom: businessDateSchema,
    effectiveTo: businessDateSchema.nullable().optional(),
    priority: z.number().int().min(1).max(1000).default(100),
    status: z.enum(ACTIVE_STATUSES).default('active'),
  })
  .refine((v) => !v.effectiveTo || v.effectiveTo >= v.effectiveFrom, {
    message: 'effectiveTo must be on or after effectiveFrom',
    path: ['effectiveTo'],
  })
  .refine(
    (v) => {
      if (v.scope === 'company') return !v.brandId && !v.brandProcessId;
      if (v.scope === 'brand') return !!v.brandId && !v.brandProcessId;
      return !!v.brandProcessId;
    },
    {
      message: 'Working rule target fields must match scope (company, brand, or brand_process)',
      path: ['scope'],
    },
  );

export const updateWorkingRuleSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  rulePreset: z.enum(RULE_PRESETS).optional(),
  operatingWeekdays: z.array(weekdaySchema).min(0).max(7).optional(),
  minStaff: z.number().int().min(0).max(500).optional(),
  weekdayStaffing: weekdayStaffingSchema.optional(),
  dateExceptions: z.array(dateExceptionSchema).optional(),
  effectiveFrom: businessDateSchema.optional(),
  effectiveTo: businessDateSchema.nullable().optional(),
  priority: z.number().int().min(1).max(1000).optional(),
  status: z.enum(ACTIVE_STATUSES).optional(),
});

// Availability
export const createAvailabilitySchema = z.object({
  employeeId: objectIdSchema,
  fixedWeeklyOffs: z.array(weekdaySchema).max(7).default([]),
  preferredWeeklyOffs: z.array(weekdaySchema).max(7).default([]),
  unavailableDates: z.array(businessDateSchema).default([]),
  effectiveFrom: businessDateSchema,
  effectiveTo: businessDateSchema.nullable().optional(),
  status: z.enum(APPROVAL_STATUSES).default('approved'),
  notes: z.string().trim().max(500).optional(),
});

export const updateAvailabilitySchema = z.object({
  fixedWeeklyOffs: z.array(weekdaySchema).max(7).optional(),
  preferredWeeklyOffs: z.array(weekdaySchema).max(7).optional(),
  unavailableDates: z.array(businessDateSchema).optional(),
  effectiveFrom: businessDateSchema.optional(),
  effectiveTo: businessDateSchema.nullable().optional(),
  status: z.enum(APPROVAL_STATUSES).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

// Leaves
export const createLeaveSchema = z
  .object({
    employeeId: objectIdSchema,
    leaveType: z.enum(LEAVE_TYPES),
    startDate: businessDateSchema,
    endDate: businessDateSchema,
    status: z.enum(APPROVAL_STATUSES).default('pending'),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.endDate >= v.startDate, {
    message: 'endDate must be on or after startDate',
    path: ['endDate'],
  });

export const updateLeaveSchema = z.object({
  leaveType: z.enum(LEAVE_TYPES).optional(),
  startDate: businessDateSchema.optional(),
  endDate: businessDateSchema.optional(),
  status: z.enum(APPROVAL_STATUSES).optional(),
  reason: z.string().trim().max(500).nullable().optional(),
});

// Holidays
export const createHolidaySchema = z
  .object({
    date: businessDateSchema,
    name: z.string().trim().min(1).max(160),
    scope: z.enum(HOLIDAY_SCOPES).default('company'),
    brandId: objectIdSchema.nullable().optional(),
    region: z.string().trim().max(80).nullable().optional(),
    status: z.enum(ACTIVE_STATUSES).default('active'),
  })
  .refine(
    (v) => {
      if (v.scope === 'company') return !v.brandId && !v.region;
      if (v.scope === 'brand') return !!v.brandId;
      return !!v.region;
    },
    {
      message: 'Holiday target must match scope (company, brand, or region)',
      path: ['scope'],
    },
  );

export const updateHolidaySchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  status: z.enum(ACTIVE_STATUSES).optional(),
});
