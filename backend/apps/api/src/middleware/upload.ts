import { AppError } from '@datastraw/contracts';
import { randomUUID } from 'crypto';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { getEnv } from '../config/env';

export function getTempUploadDir(): string {
  const env = getEnv();
  const dir = path.resolve(process.cwd(), env.TEMP_UPLOAD_DIR);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function createUploadMiddleware() {
  const env = getEnv();
  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, getTempUploadDir());
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ext === '.csv' || ext === '.xlsx' ? ext : '.bin';
      cb(null, `${randomUUID()}${safeExt}`);
    },
  });

  return multer({
    storage,
    limits: {
      fileSize: env.UPLOAD_MAX_SIZE,
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (ext !== '.csv' && ext !== '.xlsx') {
        cb(new AppError('VALIDATION_ERROR', 'Only .csv and .xlsx files are supported', [
          { field: 'file', message: `Unsupported file extension: ${ext || '(none)'}` },
        ]));
        return;
      }
      cb(null, true);
    },
  });
}

export function createBatchUploadMiddleware() {
  const env = getEnv();
  const maxBatchFileSize = Math.max(env.UPLOAD_MAX_SIZE, 20 * 1024 * 1024);
  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, getTempUploadDir());
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ext === '.csv' || ext === '.xlsx' || ext === '.zip' ? ext : '.bin';
      cb(null, `${randomUUID()}${safeExt}`);
    },
  });

  return multer({
    storage,
    limits: {
      fileSize: maxBatchFileSize,
      files: 25,
    },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (ext !== '.csv' && ext !== '.xlsx' && ext !== '.zip') {
        cb(
          new AppError(
            'VALIDATION_ERROR',
            'Batch upload only supports .csv, .xlsx, and .zip files',
            [{ field: 'files', message: `Unsupported file extension: ${ext || '(none)'}` }],
          ),
        );
        return;
      }
      cb(null, true);
    },
  });
}
