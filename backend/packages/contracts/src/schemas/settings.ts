import { z } from 'zod';
import { weekdaySchema } from './common';

export const updateSettingsSchema = z.object({
  timezone: z.string().min(1).optional(),
  weekStartsOn: weekdaySchema.optional(),
  offsPerWeek: z.number().int().min(0).max(6).optional(),
  quotaCountsHoliday: z.boolean().optional(),
  maxConsecutiveWorkDays: z.number().int().min(1).max(31).nullable().optional(),
  maxAssignmentsPerEmployeePerDay: z.number().int().min(1).max(10).optional(),
  searchBudgetNodes: z.number().int().min(100).max(500000).optional(),
  defaultMinStaff: z.number().int().min(0).max(500).optional(),
  expectedRevision: z.number().int().min(0).optional(),
});

export type UpdateSettingsRequest = z.infer<typeof updateSettingsSchema>;
