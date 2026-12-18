import { z } from 'zod';
import { REGISTRATION_ACCOUNT_TYPES, USER_ROLES } from '../enums';
import { objectIdSchema } from './common';

export const loginRequestSchema = z.object({
  email: z.string().email().trim().toLowerCase(),
  password: z.string().min(1),
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const registerRequestSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(120),
    email: z.string().email().trim().toLowerCase(),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
    confirmPassword: z.string().min(1).optional(),
    accountType: z.enum(REGISTRATION_ACCOUNT_TYPES),
    companyName: z.string().trim().min(2).max(120).optional(),
    invitationCode: z.string().trim().min(4).max(64).optional(),
    organizationCode: z.string().trim().min(2).max(64).optional(),
  })
  .refine((v) => !v.confirmPassword || v.password === v.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })
  .refine((v) => v.accountType !== 'company_owner' || (v.companyName && v.companyName.trim().length >= 2), {
    message: 'Company name is required for Company Owner registration',
    path: ['companyName'],
  })
  .refine((v) => v.accountType !== 'employee' || (v.invitationCode && v.invitationCode.trim().length >= 4), {
    message: 'A valid company invitation code is required for Employee registration',
    path: ['invitationCode'],
  });

export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const verifyInvitationSchema = z.object({
  code: z.string().trim().min(4).max(64),
  organizationCode: z.string().trim().optional(),
});

export const acceptInvitationSchema = z.object({
  code: z.string().trim().min(4).max(64),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().email().trim().toLowerCase(),
  password: z.string().min(8).max(128),
});

export const createOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(120),
});

export const createInvitationSchema = z.object({
  email: z.string().email().trim().toLowerCase().nullable().optional(),
  role: z.enum(['employee', 'pod_lead']).default('employee'),
  podId: objectIdSchema.nullable().optional(),
  expiresInHours: z.coerce.number().int().min(1).max(720).default(72),
});

export const organizationSummarySchema = z.object({
  id: objectIdSchema,
  organizationCode: z.string(),
  name: z.string(),
  slug: z.string(),
  status: z.enum(['active', 'inactive']),
});

export type OrganizationSummary = z.infer<typeof organizationSummarySchema>;

export const userSummarySchema = z.object({
  id: objectIdSchema,
  email: z.string().email(),
  name: z.string(),
  role: z.enum(USER_ROLES),
  organizationId: objectIdSchema.nullable().optional(),
  employeeId: objectIdSchema.nullable().optional(),
  podId: objectIdSchema.nullable().optional(),
  isActive: z.boolean(),
});

export type UserSummary = z.infer<typeof userSummarySchema>;

export const loginResponseSchema = z.object({
  token: z.string(),
  expiresIn: z.string(),
  user: userSummarySchema,
  organization: organizationSummarySchema.nullable().optional(),
});

export type LoginResponse = z.infer<typeof loginResponseSchema>;
