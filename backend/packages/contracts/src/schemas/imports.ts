import { z } from 'zod';
import { IMPORT_DATA_TYPES, IMPORT_JOB_STATUSES, IMPORT_MODES } from '../enums';
import { paginationQuerySchema } from './common';

export const uploadImportSchema = z.object({
  dataType: z.enum(IMPORT_DATA_TYPES),
  sheetName: z.string().trim().optional(),
});

export const mapColumnsSchema = z.object({
  columnMapping: z.record(z.string(), z.string()),
  sheetName: z.string().trim().optional(),
});

export const validateImportSchema = z.object({
  importMode: z.enum(IMPORT_MODES).default('create_only'),
});

export const commitImportSchema = z.object({
  importMode: z.enum(IMPORT_MODES).default('create_only'),
  importValidOnly: z.boolean().default(false),
  confirmed: z.literal(true),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export const listImportsQuerySchema = paginationQuerySchema.extend({
  dataType: z.enum(IMPORT_DATA_TYPES).optional(),
  status: z.enum(IMPORT_JOB_STATUSES).optional(),
});

export const batchFileMappingItemSchema = z.object({
  fileId: z.string().trim().min(1),
  dataType: z.enum(IMPORT_DATA_TYPES).nullable().optional(),
  columnMapping: z.record(z.string(), z.string()).optional(),
  sheetName: z.string().trim().optional(),
  include: z.boolean().optional(),
});

export const batchMapFilesSchema = z.object({
  files: z.array(batchFileMappingItemSchema).min(1),
});

export const batchValidateSchema = z.object({
  importMode: z.enum(IMPORT_MODES).default('create_only'),
  files: z.array(batchFileMappingItemSchema).optional(),
});

export const batchCommitSchema = z.object({
  importMode: z.enum(IMPORT_MODES).default('create_only'),
  importValidOnly: z.boolean().default(false),
  confirmed: z.literal(true),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});
