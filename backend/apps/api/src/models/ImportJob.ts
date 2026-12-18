import mongoose, { Schema, Types } from 'mongoose';
import {
  IMPORT_DATA_TYPES,
  IMPORT_FILE_TYPES,
  IMPORT_JOB_STATUSES,
  IMPORT_MODES,
  ImportDataType,
  ImportFileType,
  ImportJobStatus,
  ImportMode,
  ImportRowErrorDto,
} from '@datastraw/contracts';

export interface ImportJobDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  importJobId: string;
  dataType: ImportDataType;
  originalFileName: string;
  fileType: ImportFileType;
  fileSize: number;
  uploadedBy: Types.ObjectId;
  status: ImportJobStatus;
  sheetName?: string | null;
  tempFilePath?: string | null;
  fileSha256: string;
  detectedHeaders: string[];
  columnMapping: Record<string, string>;
  importMode?: ImportMode | null;
  idempotencyKey?: string | null;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  skippedRows: number;
  importedRows: number;
  failedRows: number;
  errors: ImportRowErrorDto[];
  warnings: string[];
  summary: Record<string, unknown>;
  errorReportMeta?: {
    generatedAt: Date;
    errorCount: number;
    fileName: string;
  } | null;
  completedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const importRowErrorSchema = new Schema<ImportRowErrorDto>(
  {
    rowNumber: { type: Number, required: true },
    field: {
      type: String,
      required: true,
      default: 'row',
      set: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : 'row'),
    },
    code: { type: String, required: true },
    message: { type: String, required: true },
    originalValue: { type: String, default: undefined },
    suggestedCorrection: { type: String, default: undefined },
  },
  { _id: false },
);

const importJobSchema = new Schema<ImportJobDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    importJobId: { type: String, required: true, trim: true },
    dataType: { type: String, enum: IMPORT_DATA_TYPES, required: true },
    originalFileName: { type: String, required: true, trim: true, maxlength: 260 },
    fileType: { type: String, enum: IMPORT_FILE_TYPES, required: true },
    fileSize: { type: Number, required: true, min: 1 },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: IMPORT_JOB_STATUSES, default: 'uploaded', required: true },
    sheetName: { type: String, default: null },
    tempFilePath: { type: String, default: null, select: false },
    fileSha256: { type: String, required: true },
    detectedHeaders: { type: [String], default: [] },
    columnMapping: { type: Schema.Types.Mixed, default: {} },
    importMode: { type: String, enum: [...IMPORT_MODES, null], default: null },
    idempotencyKey: { type: String, default: undefined },
    totalRows: { type: Number, default: 0, min: 0 },
    validRows: { type: Number, default: 0, min: 0 },
    invalidRows: { type: Number, default: 0, min: 0 },
    duplicateRows: { type: Number, default: 0, min: 0 },
    skippedRows: { type: Number, default: 0, min: 0 },
    importedRows: { type: Number, default: 0, min: 0 },
    failedRows: { type: Number, default: 0, min: 0 },
    errors: { type: [importRowErrorSchema], default: [] },
    warnings: { type: [String], default: [] },
    summary: { type: Schema.Types.Mixed, default: {} },
    errorReportMeta: {
      type: new Schema(
        {
          generatedAt: { type: Date, required: true },
          errorCount: { type: Number, required: true },
          fileName: { type: String, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: 'throw', suppressReservedKeysWarning: true, collection: 'importJobs' },
);

importJobSchema.index({ organizationId: 1, importJobId: 1 }, { unique: true });
importJobSchema.index({ organizationId: 1, uploadedBy: 1, createdAt: -1 });
importJobSchema.index({ organizationId: 1, dataType: 1, status: 1, createdAt: -1 });
importJobSchema.index(
  { idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);

export const ImportJobModel = mongoose.model<ImportJobDoc>('ImportJob', importJobSchema);
