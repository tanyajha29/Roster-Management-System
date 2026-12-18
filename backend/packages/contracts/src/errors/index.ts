import { z } from 'zod';

export const APP_ERROR_CODES = [
  'VALIDATION_ERROR',
  'INVALID_ID',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'DUPLICATE',
  'REVISION_MISMATCH',
  'ACTIVE_DRAFT_EXISTS',
  'BUSINESS_RULE',
  'BLOCKING_CONFLICTS',
  'STALE_VALIDATION',
  'ROSTER_PUBLISHED',
  'IMPORT_VALIDATION_FAILED',
  'IMPORT_COMMIT_FAILED',
  'INTERNAL',
] as const;

export type AppErrorCode = (typeof APP_ERROR_CODES)[number];

export const errorDetailSchema = z.object({
  field: z.string().optional(),
  message: z.string(),
  code: z.string().optional(),
});

export type ErrorDetail = z.infer<typeof errorDetailSchema>;

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.enum(APP_ERROR_CODES),
    message: z.string(),
    details: z.array(errorDetailSchema).default([]),
    requestId: z.string(),
  }),
});

export type ErrorResponse = z.infer<typeof errorResponseSchema>;

export const ERROR_HTTP_STATUS: Record<AppErrorCode, number> = {
  VALIDATION_ERROR: 400,
  INVALID_ID: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  DUPLICATE: 409,
  REVISION_MISMATCH: 409,
  ACTIVE_DRAFT_EXISTS: 409,
  BUSINESS_RULE: 422,
  BLOCKING_CONFLICTS: 422,
  STALE_VALIDATION: 409,
  ROSTER_PUBLISHED: 409,
  IMPORT_VALIDATION_FAILED: 422,
  IMPORT_COMMIT_FAILED: 422,
  INTERNAL: 500,
};

export class AppError extends Error {
  public readonly code: AppErrorCode;
  public readonly statusCode: number;
  public readonly details: ErrorDetail[];

  constructor(
    code: AppErrorCode,
    message: string,
    details: ErrorDetail[] = [],
    statusCode?: number,
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode ?? ERROR_HTTP_STATUS[code];
    this.details = details;
  }
}
