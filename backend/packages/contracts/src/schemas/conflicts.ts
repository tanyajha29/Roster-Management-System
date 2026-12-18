import { z } from 'zod';
import {
  CONFLICT_ROOT_CAUSES,
  CONFLICT_SEVERITIES,
  CONFLICT_STATUSES,
  CONFLICT_TYPES,
  SUGGESTION_ACTION_TYPES,
} from '../enums';
import { businessDateSchema, objectIdSchema, paginationQuerySchema } from './common';

export const listConflictsQuerySchema = paginationQuerySchema.extend({
  rosterId: objectIdSchema.optional(),
  date: businessDateSchema.optional(),
  brandId: objectIdSchema.optional(),
  processId: objectIdSchema.optional(),
  brandProcessId: objectIdSchema.optional(),
  severity: z.enum(CONFLICT_SEVERITIES).optional(),
  type: z.enum(CONFLICT_TYPES).optional(),
  rootCause: z.enum(CONFLICT_ROOT_CAUSES).optional(),
  status: z.enum(CONFLICT_STATUSES).optional(),
});

export const resolveConflictSchema = z.object({
  status: z.enum(['resolved', 'acknowledged']),
  resolutionNote: z.string().trim().max(500).optional(),
});

export const actionPreviewSchema = z.object({
  expectedRevision: z.number().int().min(0),
  actionType: z.enum(SUGGESTION_ACTION_TYPES),
  params: z.record(z.unknown()),
});

export const actionApplySchema = z.object({
  expectedRevision: z.number().int().min(0),
  actionType: z.enum(SUGGESTION_ACTION_TYPES),
  params: z.record(z.unknown()),
  confirmed: z.literal(true),
});
