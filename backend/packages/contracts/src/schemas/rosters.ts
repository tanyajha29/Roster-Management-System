import { z } from 'zod';
import {
  ALLOCATION_TYPES,
  OFF_REASONS,
  ROSTER_ENTRY_STATUSES,
  ROSTER_STATUSES,
} from '../enums';
import { businessDateSchema, hhmmSchema, monthSchema, objectIdSchema, paginationQuerySchema } from './common';

export const generateRosterSchema = z.object({
  month: monthSchema,
  replaceDraft: z.boolean().default(false),
  searchBudgetNodes: z.number().int().min(100).max(500000).optional(),
  notes: z.string().trim().max(500).optional(),
});

export type GenerateRosterRequest = z.infer<typeof generateRosterSchema>;

export const rosterMutationRevisionSchema = z.object({
  expectedRevision: z.number().int().min(0),
});

export const manualAllocationInputSchema = z.object({
  brandProcessId: objectIdSchema,
  brandId: objectIdSchema.optional(),
  processId: objectIdSchema.optional(),
  allocationType: z.enum(ALLOCATION_TYPES).default('WORK'),
  role: z.enum(['primary', 'backup']).optional(),
  shiftStart: hhmmSchema.nullable().optional(),
  shiftEnd: hhmmSchema.nullable().optional(),
});

export const manualEditItemSchema = z.object({
  employeeId: objectIdSchema,
  date: businessDateSchema,
  status: z.enum(ROSTER_ENTRY_STATUSES),
  offReason: z.enum(OFF_REASONS).nullable().optional(),
  allocations: z.array(manualAllocationInputSchema).default([]),
  locked: z.boolean().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

export const manualBatchEditSchema = z.object({
  expectedRevision: z.number().int().min(0),
  dryRun: z.boolean().default(false),
  edits: z.array(manualEditItemSchema).min(1).max(500),
  reason: z.string().trim().max(500).optional(),
});

export type ManualBatchEditRequest = z.infer<typeof manualBatchEditSchema>;

export const repairRosterSchema = z.object({
  expectedRevision: z.number().int().min(0),
  dryRun: z.boolean().default(false),
  targetDates: z.array(businessDateSchema).optional(),
  targetBrandProcessIds: z.array(objectIdSchema).optional(),
});

export const rebuildScopeSchema = z.object({
  expectedRevision: z.number().int().min(0),
  employeeIds: z.array(objectIdSchema).default([]),
  dates: z.array(businessDateSchema).default([]),
  brandProcessIds: z.array(objectIdSchema).default([]),
  respectLocked: z.boolean().default(true),
});

export const cloneRosterSchema = z.object({
  notes: z.string().trim().max(500).optional(),
  replaceDraft: z.boolean().default(false),
});

export const publishRosterSchema = z.object({
  expectedRevision: z.number().int().min(0),
  notes: z.string().trim().max(500).optional(),
});

export const archiveRosterSchema = z.object({
  expectedRevision: z.number().int().min(0),
  reason: z.string().trim().max(500).optional(),
});

export const listRostersQuerySchema = paginationQuerySchema.extend({
  month: monthSchema.optional(),
  status: z.enum(ROSTER_STATUSES).optional(),
});

export const rosterViewQuerySchema = z.object({
  dateFrom: businessDateSchema.optional(),
  dateTo: businessDateSchema.optional(),
  podId: objectIdSchema.optional(),
  brandId: objectIdSchema.optional(),
  processId: objectIdSchema.optional(),
  brandProcessId: objectIdSchema.optional(),
  employeeId: objectIdSchema.optional(),
});

export const rosterDiffQuerySchema = z.object({
  otherRosterId: objectIdSchema,
});
