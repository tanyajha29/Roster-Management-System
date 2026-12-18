import { AppError, ErrorDetail, ERROR_HTTP_STATUS } from '@datastraw/contracts';
import { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { ZodError } from 'zod';
import { getEnv } from '../config/env';
import { logger } from '../config/logger';

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = req.requestId || 'unknown';
  const env = getEnv();

  if (err instanceof AppError || (err instanceof Error && err.name === 'AppError' && 'code' in err)) {
    const appErr = err as AppError;
    res.status(appErr.statusCode).json({
      error: {
        code: appErr.code,
        message: appErr.message,
        details: appErr.details ?? [],
        requestId,
      },
    });
    return;
  }

  if (err instanceof ZodError || (err instanceof Error && err.name === 'ZodError' && 'issues' in err)) {
    const zodErr = err as ZodError;
    const details: ErrorDetail[] = zodErr.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
      code: issue.code,
    }));
    res.status(ERROR_HTTP_STATUS.VALIDATION_ERROR).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details,
        requestId,
      },
    });
    return;
  }

  if (err instanceof mongoose.Error.CastError) {
    res.status(ERROR_HTTP_STATUS.INVALID_ID).json({
      error: {
        code: 'INVALID_ID',
        message: `Invalid identifier for ${err.path}`,
        details: [{ field: err.path, message: err.message }],
        requestId,
      },
    });
    return;
  }

  if (err instanceof mongoose.Error.ValidationError) {
    const details: ErrorDetail[] = Object.values(err.errors).map((e) => ({
      field: e.path,
      message: e.message,
    }));
    res.status(ERROR_HTTP_STATUS.VALIDATION_ERROR).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Database schema validation failed',
        details,
        requestId,
      },
    });
    return;
  }

  if (err instanceof multer.MulterError) {
    res.status(ERROR_HTTP_STATUS.VALIDATION_ERROR).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: err.message,
        details: [{ field: err.field ?? 'file', message: err.code }],
        requestId,
      },
    });
    return;
  }

  // Mongo duplicate key error
  if (typeof err === 'object' && err !== null && 'code' in err && (err as { code: number }).code === 11000) {
    const keyValue = (err as { keyValue?: Record<string, unknown> }).keyValue ?? {};
    const details: ErrorDetail[] = Object.keys(keyValue).map((field) => ({
      field,
      message: `Duplicate value for ${field}`,
    }));
    res.status(ERROR_HTTP_STATUS.DUPLICATE).json({
      error: {
        code: 'DUPLICATE',
        message: 'Duplicate resource conflict',
        details,
        requestId,
      },
    });
    return;
  }

  logger.error({ err, requestId, path: req.originalUrl, method: req.method }, 'Unhandled error');

  res.status(ERROR_HTTP_STATUS.INTERNAL).json({
    error: {
      code: 'INTERNAL',
      message: env.NODE_ENV === 'production' ? 'Internal server error' : (err instanceof Error ? err.message : 'Internal server error'),
      details: [],
      requestId,
    },
  });
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} not found`,
      details: [],
      requestId: req.requestId || 'unknown',
    },
  });
}
