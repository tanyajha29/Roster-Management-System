import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/datastraw'),
  JWT_SECRET: z.string().min(16).default('dev-only-jwt-secret-change-me-please'),
  JWT_EXPIRY: z.string().default('12h'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  COMPANY_TIMEZONE: z.string().default('Asia/Kolkata'),
  UPLOAD_MAX_SIZE: z.coerce.number().int().min(1024).default(5 * 1024 * 1024),
  TEMP_UPLOAD_DIR: z.string().default('./tmp/uploads'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SEED_MANAGER_EMAIL: z.string().email().default('manager@datastraw.local'),
  SEED_MANAGER_PASSWORD: z.string().default('ManagerPass123!'),
  SEED_POD_LEAD_PASSWORD: z.string().default('PodLeadPass123!'),
  SEED_EMPLOYEE_PASSWORD: z.string().default('EmployeePass123!'),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration: ${parsed.error.message}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
