import mongoose, { Schema, Types } from 'mongoose';
import {
  BATCH_IMPORT_STATUSES,
  BatchImportStatus,
  DETECTION_CONFIDENCES,
  DetectionConfidence,
  IMPORT_DATA_TYPES,
  IMPORT_FILE_TYPES,
  IMPORT_MODES,
  ImportDataType,
  ImportFileType,
  ImportMode,
  ImportRowErrorDto,
} from '@datastraw/contracts';

export interface BatchRowErrorSubdoc extends ImportRowErrorDto {
  fileId?: string;
  fileName?: string;
  dataType?: ImportDataType;
}

export interface BatchFileSubdoc {
  fileId: string;
  originalFileName: string;
  archiveEntryPath?: string | null;
  fileType: ImportFileType;
  fileSize: number;
  tempFilePath?: string | null;
  fileSha256: string;
  sheetName?: string | null;
  availableSheets: string[];
  detectedDataType?: ImportDataType | null;
  detectionConfidence: DetectionConfidence;
  detectionReason: string;
  dataType?: ImportDataType | null;
  include: boolean;
  detectedHeaders: string[];
  columnMapping: Record<string, string>;
  ambiguousFields: Array<{ field: string; candidates: string[]; message: string }>;
  missingRequiredFields: string[];
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  missingReferenceRows: number;
  willCreate: number;
  willUpdate: number;
  importedRows: number;
  skippedRows: number;
  failedRows: number;
  errors: BatchRowErrorSubdoc[];
}

export interface ImportBatchDoc {
  _id: Types.ObjectId;
  organizationId?: Types.ObjectId | null;
  batchId: string;
  uploadedBy: Types.ObjectId;
  uploadType: 'multi_file' | 'zip';
  archiveFileName?: string | null;
  status: BatchImportStatus;
  importMode?: ImportMode | null;
  idempotencyKey?: string;
  files: BatchFileSubdoc[];
  ignoredFiles: Array<{ fileName: string; reason: string }>;
  warnings: string[];
  errors: BatchRowErrorSubdoc[];
  progress: {
    stage: string;
    currentStepIndex: number;
    totalSteps: number;
    processedRecords: number;
    totalRecords: number;
    message: string;
  };
  totals: {
    totalFiles: number;
    includedFiles: number;
    totalRows: number;
    validRows: number;
    invalidRows: number;
    duplicateRows: number;
    missingReferenceRows: number;
    willCreate: number;
    willUpdate: number;
    importedRows: number;
    skippedRows: number;
    failedRows: number;
  };
  summary: Record<string, unknown>;
  completedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const batchRowErrorSchema = new Schema<BatchRowErrorSubdoc>(
  {
    fileId: { type: String, default: undefined },
    fileName: { type: String, default: undefined },
    dataType: { type: String, enum: IMPORT_DATA_TYPES, default: undefined },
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

const ambiguousFieldSchema = new Schema(
  {
    field: { type: String, required: true },
    candidates: { type: [String], default: [] },
    message: { type: String, required: true },
  },
  { _id: false },
);

const ignoredFileSchema = new Schema(
  {
    fileName: { type: String, required: true },
    reason: { type: String, required: true },
  },
  { _id: false },
);

const batchFileSchema = new Schema<BatchFileSubdoc>(
  {
    fileId: { type: String, required: true },
    originalFileName: { type: String, required: true, maxlength: 260 },
    archiveEntryPath: { type: String, default: null },
    fileType: { type: String, enum: IMPORT_FILE_TYPES, required: true },
    fileSize: { type: Number, required: true, min: 0 },
    tempFilePath: { type: String, default: null },
    fileSha256: { type: String, required: true },
    sheetName: { type: String, default: null },
    availableSheets: { type: [String], default: [] },
    detectedDataType: { type: String, enum: [...IMPORT_DATA_TYPES, null], default: null },
    detectionConfidence: { type: String, enum: DETECTION_CONFIDENCES, default: 'unknown' },
    detectionReason: { type: String, default: '' },
    dataType: { type: String, enum: [...IMPORT_DATA_TYPES, null], default: null },
    include: { type: Boolean, default: true },
    detectedHeaders: { type: [String], default: [] },
    columnMapping: { type: Schema.Types.Mixed, default: {} },
    ambiguousFields: { type: [ambiguousFieldSchema], default: [] },
    missingRequiredFields: { type: [String], default: [] },
    totalRows: { type: Number, default: 0 },
    validRows: { type: Number, default: 0 },
    invalidRows: { type: Number, default: 0 },
    duplicateRows: { type: Number, default: 0 },
    missingReferenceRows: { type: Number, default: 0 },
    willCreate: { type: Number, default: 0 },
    willUpdate: { type: Number, default: 0 },
    importedRows: { type: Number, default: 0 },
    skippedRows: { type: Number, default: 0 },
    failedRows: { type: Number, default: 0 },
    errors: { type: [batchRowErrorSchema], default: [] },
  },
  { _id: false, suppressReservedKeysWarning: true },
);

const importBatchSchema = new Schema<ImportBatchDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    batchId: { type: String, required: true, trim: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    uploadType: { type: String, enum: ['multi_file', 'zip'], required: true },
    archiveFileName: { type: String, default: null },
    status: { type: String, enum: BATCH_IMPORT_STATUSES, default: 'uploaded', required: true },
    importMode: { type: String, enum: [...IMPORT_MODES, null], default: null },
    idempotencyKey: { type: String, default: undefined },
    files: { type: [batchFileSchema], default: [] },
    ignoredFiles: { type: [ignoredFileSchema], default: [] },
    warnings: { type: [String], default: [] },
    errors: { type: [batchRowErrorSchema], default: [] },
    progress: {
      type: Schema.Types.Mixed,
      default: () => ({
        stage: 'uploaded',
        currentStepIndex: 0,
        totalSteps: 11,
        processedRecords: 0,
        totalRecords: 0,
        message: 'Files uploaded and ready for mapping',
      }),
    },
    totals: {
      type: Schema.Types.Mixed,
      default: () => ({
        totalFiles: 0,
        includedFiles: 0,
        totalRows: 0,
        validRows: 0,
        invalidRows: 0,
        duplicateRows: 0,
        missingReferenceRows: 0,
        willCreate: 0,
        willUpdate: 0,
        importedRows: 0,
        skippedRows: 0,
        failedRows: 0,
      }),
    },
    summary: { type: Schema.Types.Mixed, default: {} },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: 'throw', suppressReservedKeysWarning: true, collection: 'importBatches' },
);

importBatchSchema.index({ organizationId: 1, batchId: 1 }, { unique: true });
importBatchSchema.index({ organizationId: 1, uploadedBy: 1, createdAt: -1 });
importBatchSchema.index(
  { organizationId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);

export const ImportBatchModel = mongoose.model<ImportBatchDoc>('ImportBatch', importBatchSchema);
