import pino from 'pino';
import { getEnv } from './env';

export function createLogger() {
  const env = getEnv();
  return pino({
    level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.body.password',
        'req.body.passwordHash',
        'req.body.token',
        'password',
        'passwordHash',
        'token',
      ],
      censor: '[REDACTED]',
    },
  });
}

export const logger = createLogger();
