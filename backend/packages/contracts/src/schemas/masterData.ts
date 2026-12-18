import { z } from 'zod';
import { ACTIVE_STATUSES, ASSIGNMENT_ROLES } from '../enums';
import { businessDateSchema, hhmmSchema, objectIdSchema, paginationQuerySchema } from './common';

// Pods
export const createPodSchema = z.object({
  code: z.string().trim().min(1).max(40).toUpperCase(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  podLeadEmployeeId: objectIdSchema.nullable().optional(),
});

export const updatePodSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  podLeadEmployeeId: objectIdSchema.nullable().optional(),
  status: z.enum(ACTIVE_STATUSES).optional(),
});

export const assignPodEmployeesSchema = z.object({
  employeeIds: z.array(objectIdSchema).min(1),
});

export const assignPodLeadSchema = z.object({
  podLeadEmployeeId: objectIdSchema.nullable(),
});

// Employees
export const createEmployeeSchema = z.object({
  employeeCode: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9_-]*$/, 'Employee code must contain only letters, numbers, hyphens, or underscores'),
  name: z.string().trim().min(1).max(120),
  email: z.string().email().trim().toLowerCase(),
  podId: objectIdSchema,
  region: z.string().trim().max(80).default('IN-DEFAULT'),
  startDate: businessDateSchema,
  endDate: businessDateSchema.nullable().optional(),
  skills: z.array(z.string().trim().min(1)).default([]),
  maxAssignmentsPerDay: z.number().int().min(1).max(10).nullable().optional(),
  status: z.enum(ACTIVE_STATUSES).default('active'),
}).refine(
  (v) => !v.endDate || v.endDate >= v.startDate,
  { message: 'endDate must be on or after startDate', path: ['endDate'] },
);

export const updateEmployeeSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  email: z.string().email().trim().toLowerCase().optional(),
  podId: objectIdSchema.optional(),
  region: z.string().trim().max(80).optional(),
  startDate: businessDateSchema.optional(),
  endDate: businessDateSchema.nullable().optional(),
  skills: z.array(z.string().trim().min(1)).optional(),
  maxAssignmentsPerDay: z.number().int().min(1).max(10).nullable().optional(),
  status: z.enum(ACTIVE_STATUSES).optional(),
});

export const listEmployeesQuerySchema = paginationQuerySchema.extend({
  podId: objectIdSchema.optional(),
  status: z.enum(ACTIVE_STATUSES).optional(),
});

// Brands
export const createBrandSchema = z.object({
  code: z.string().trim().min(1).max(40).toUpperCase(),
  name: z.string().trim().min(1).max(120),
  region: z.string().trim().max(80).default('IN-DEFAULT'),
  description: z.string().trim().max(500).optional(),
  status: z.enum(ACTIVE_STATUSES).default('active'),
});

export const updateBrandSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  region: z.string().trim().max(80).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  status: z.enum(ACTIVE_STATUSES).optional(),
});

// Processes
export const createProcessSchema = z.object({
  code: z.string().trim().min(1).max(40).toUpperCase(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  status: z.enum(ACTIVE_STATUSES).default('active'),
});

export const updateProcessSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  status: z.enum(ACTIVE_STATUSES).optional(),
});

// BrandProcesses
export const createBrandProcessSchema = z.object({
  brandId: objectIdSchema,
  processId: objectIdSchema,
  code: z.string().trim().min(1).max(80).toUpperCase().optional(),
  defaultMinStaff: z.number().int().min(0).max(500).default(1),
  priority: z.number().int().min(1).max(1000).default(100),
  status: z.enum(ACTIVE_STATUSES).default('active'),
});

export const updateBrandProcessSchema = z.object({
  defaultMinStaff: z.number().int().min(0).max(500).optional(),
  priority: z.number().int().min(1).max(1000).optional(),
  status: z.enum(ACTIVE_STATUSES).optional(),
});

// Assignments
function validateShiftWindow(shiftStart?: string | null, shiftEnd?: string | null): boolean {
  const hasStart = shiftStart !== undefined && shiftStart !== null && shiftStart !== '';
  const hasEnd = shiftEnd !== undefined && shiftEnd !== null && shiftEnd !== '';
  if (hasStart !== hasEnd) return false;
  if (hasStart && hasEnd && shiftStart === shiftEnd) return false;
  return true;
}

export const createAssignmentSchema = z
  .object({
    employeeId: objectIdSchema,
    brandProcessId: objectIdSchema,
    role: z.enum(ASSIGNMENT_ROLES).default('primary'),
    priority: z.number().int().min(1).max(1000).default(100),
    exclusive: z.boolean().default(false),
    shiftStart: hhmmSchema.nullable().optional(),
    shiftEnd: hhmmSchema.nullable().optional(),
    effectiveFrom: businessDateSchema,
    effectiveTo: businessDateSchema.nullable().optional(),
    status: z.enum(ACTIVE_STATUSES).default('active'),
  })
  .refine((v) => !v.effectiveTo || v.effectiveTo >= v.effectiveFrom, {
    message: 'effectiveTo must be on or after effectiveFrom',
    path: ['effectiveTo'],
  })
  .refine((v) => validateShiftWindow(v.shiftStart, v.shiftEnd), {
    message: 'shiftStart and shiftEnd must both be provided (and non-zero length) or both omitted',
    path: ['shiftStart'],
  });

export const updateAssignmentSchema = z
  .object({
    role: z.enum(ASSIGNMENT_ROLES).optional(),
    priority: z.number().int().min(1).max(1000).optional(),
    exclusive: z.boolean().optional(),
    shiftStart: hhmmSchema.nullable().optional(),
    shiftEnd: hhmmSchema.nullable().optional(),
    effectiveFrom: businessDateSchema.optional(),
    effectiveTo: businessDateSchema.nullable().optional(),
    status: z.enum(ACTIVE_STATUSES).optional(),
  })
  .refine((v) => {
    if (v.shiftStart === undefined && v.shiftEnd === undefined) return true;
    return validateShiftWindow(v.shiftStart, v.shiftEnd);
  }, {
    message: 'shiftStart and shiftEnd must both be provided (and non-zero length) or both cleared',
    path: ['shiftStart'],
  });

export const listAssignmentsQuerySchema = paginationQuerySchema.extend({
  employeeId: objectIdSchema.optional(),
  brandId: objectIdSchema.optional(),
  processId: objectIdSchema.optional(),
  brandProcessId: objectIdSchema.optional(),
  podId: objectIdSchema.optional(),
  role: z.enum(ASSIGNMENT_ROLES).optional(),
  status: z.enum(ACTIVE_STATUSES).optional(),
});
