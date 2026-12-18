import {
  AppError,
  BatchImportStatus,
  createAssignmentSchema,
  createAvailabilitySchema,
  createBrandProcessSchema,
  createBrandSchema,
  createEmployeeSchema,
  createHolidaySchema,
  createLeaveSchema,
  createPodSchema,
  createProcessSchema,
  createWorkingRuleSchema,
  DetectionConfidence,
  IMPORT_DATA_TYPES,
  ImportDataType,
  ImportFileType,
  ImportMode,
  objectIdSchema,
} from '@datastraw/contracts';
import { createHash, randomUUID } from 'crypto';
import fs from 'fs';
import { Types } from 'mongoose';
import { ClientSession } from 'mongoose';
import { withTransaction } from '../config/db';
import { AuthUser, assertSameOrg, orgFilter } from '../middleware/auth';
import {
  AssignmentModel,
  AvailabilityModel,
  BatchFileSubdoc,
  BatchRowErrorSubdoc,
  BrandModel,
  BrandProcessModel,
  EmployeeModel,
  HolidayModel,
  ImportBatchDoc,
  ImportBatchModel,
  LeaveModel,
  PodModel,
  ProcessModel,
  WorkingRuleModel,
} from '../models';
import { recordAuditEvent } from '../services/auditService';
import { handleMasterDataChangeImpact } from '../services/impactService';
import { rangesOverlap } from '../services/masterDataService';
import { buildHolidayScopeKey, buildWorkingRuleScopeKey } from '../services/rulesService';
import { bumpMasterDataRevision } from '../services/settingsService';
import { extractSafeZipBatchFiles, IgnoredArchiveEntry } from './importArchive';
import {
  AmbiguousColumnMatch,
  analyzeColumnMapping,
  detectImportDataType,
  IMPORT_SPECS,
} from './importDefinitions';
import {
  buildSafeCsvString,
  parseSpreadsheetFile,
  verifyFileMagicAndType,
} from './importParser';
import {
  cleanupTempFile,
  normalizeImportDateString,
  parseBooleanField,
  parseListField,
  parseNumberListField,
} from './importService';

export const DEPENDENCY_ORDER_TIERS: Array<{
  step: number;
  key: string;
  label: string;
  dataType: ImportDataType;
}> = [
  { step: 1, key: 'pods_base', label: 'Pods (base records)', dataType: 'pods' },
  { step: 2, key: 'employees', label: 'Employees (with Pod links)', dataType: 'employees' },
  { step: 3, key: 'pods_lead', label: 'Pods (resolve Pod Leads)', dataType: 'pods' },
  { step: 4, key: 'brands', label: 'Brands', dataType: 'brands' },
  { step: 5, key: 'processes', label: 'Processes', dataType: 'processes' },
  { step: 6, key: 'brand_processes', label: 'Brand-Process links', dataType: 'brand_processes' },
  { step: 7, key: 'assignments', label: 'Employee Assignments', dataType: 'assignments' },
  { step: 8, key: 'working_rules', label: 'Working Rules', dataType: 'working_rules' },
  { step: 9, key: 'availability', label: 'Availability', dataType: 'availability' },
  { step: 10, key: 'leaves', label: 'Leaves', dataType: 'leaves' },
  { step: 11, key: 'holidays', label: 'Holidays', dataType: 'holidays' },
];

const EVALUATION_ORDER: ImportDataType[] = [
  'pods',
  'employees',
  'brands',
  'processes',
  'brand_processes',
  'assignments',
  'working_rules',
  'availability',
  'leaves',
  'holidays',
];

const TRANSACTION_ROW_LIMIT = 1500;
const DUMMY_OID = '000000000000000000000000';

// Test-only failure injection hook to verify transaction rollback without polluting REST schemas
interface BatchImportTestHooks {
  failAfterStage?: string;
}
let activeTestHooks: BatchImportTestHooks = {};

export function setBatchImportTestHooks(hooks: BatchImportTestHooks): void {
  activeTestHooks = process.env.NODE_ENV === 'test' ? hooks : {};
}

function assertNotHookedToFail(stage: string): void {
  if (process.env.NODE_ENV === 'test' && activeTestHooks.failAfterStage === stage) {
    throw new Error(`Simulated failure after stage ${stage}`);
  }
}

export interface BatchFileClientDto {
  fileId: string;
  originalFileName: string;
  archiveEntryPath: string | null;
  fileType: ImportFileType;
  fileSize: number;
  sheetName: string | null;
  availableSheets: string[];
  detectedDataType: ImportDataType | null;
  detectionConfidence: DetectionConfidence;
  detectionReason: string;
  dataType: ImportDataType | null;
  include: boolean;
  detectedHeaders: string[];
  columnMapping: Record<string, string>;
  ambiguousFields: AmbiguousColumnMatch[];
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

export interface ImportBatchClientDto {
  id: string;
  batchId: string;
  uploadedBy: string;
  uploadType: 'multi_file' | 'zip';
  archiveFileName: string | null;
  status: BatchImportStatus;
  importMode: ImportMode | null;
  files: BatchFileClientDto[];
  ignoredFiles: Array<{ fileName: string; reason: string }>;
  warnings: string[];
  errors: BatchRowErrorSubdoc[];
  progress: ImportBatchDoc['progress'];
  totals: ImportBatchDoc['totals'];
  summary: Record<string, unknown>;
  dependencyOrder: typeof DEPENDENCY_ORDER_TIERS;
  createdAt: string;
  completedAt: string | null;
}

function toBatchFileDto(file: BatchFileSubdoc): BatchFileClientDto {
  return {
    fileId: file.fileId,
    originalFileName: file.originalFileName,
    archiveEntryPath: file.archiveEntryPath ?? null,
    fileType: file.fileType,
    fileSize: file.fileSize,
    sheetName: file.sheetName ?? null,
    availableSheets: file.availableSheets ?? [],
    detectedDataType: file.detectedDataType ?? null,
    detectionConfidence: file.detectionConfidence ?? 'unknown',
    detectionReason: file.detectionReason ?? '',
    dataType: file.dataType ?? null,
    include: file.include,
    detectedHeaders: file.detectedHeaders ?? [],
    columnMapping: file.columnMapping ?? {},
    ambiguousFields: file.ambiguousFields ?? [],
    missingRequiredFields: file.missingRequiredFields ?? [],
    totalRows: file.totalRows ?? 0,
    validRows: file.validRows ?? 0,
    invalidRows: file.invalidRows ?? 0,
    duplicateRows: file.duplicateRows ?? 0,
    missingReferenceRows: file.missingReferenceRows ?? 0,
    willCreate: file.willCreate ?? 0,
    willUpdate: file.willUpdate ?? 0,
    importedRows: file.importedRows ?? 0,
    skippedRows: file.skippedRows ?? 0,
    failedRows: file.failedRows ?? 0,
    errors: file.errors ?? [],
  };
}

function toImportBatchDto(doc: ImportBatchDoc): ImportBatchClientDto {
  const uploadedByValue =
    doc.uploadedBy && typeof doc.uploadedBy === 'object' && '_id' in doc.uploadedBy
      ? String((doc.uploadedBy as { _id: Types.ObjectId })._id)
      : String(doc.uploadedBy);
  return {
    id: doc._id.toString(),
    batchId: doc.batchId,
    uploadedBy: uploadedByValue,
    uploadType: doc.uploadType,
    archiveFileName: doc.archiveFileName ?? null,
    status: doc.status,
    importMode: doc.importMode ?? null,
    files: doc.files.map(toBatchFileDto),
    ignoredFiles: doc.ignoredFiles ?? [],
    warnings: doc.warnings ?? [],
    errors: doc.errors ?? [],
    progress: doc.progress,
    totals: doc.totals,
    summary: doc.summary ?? {},
    dependencyOrder: DEPENDENCY_ORDER_TIERS,
    createdAt: doc.createdAt.toISOString(),
    completedAt: doc.completedAt ? doc.completedAt.toISOString() : null,
  };
}

function computeFileSha256(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function computeMissingRequired(dataType: ImportDataType | null, mapping: Record<string, string>): string[] {
  if (!dataType) return [];
  return IMPORT_SPECS[dataType].fields
    .filter((f) => f.required && !mapping[f.field])
    .map((f) => f.field);
}

function cleanupBatchFiles(files: Array<{ tempFilePath?: string | null }>): void {
  for (const f of files) {
    cleanupTempFile(f.tempFilePath);
  }
}

export async function createBatchImportUpload(
  uploadedFiles: Express.Multer.File[],
  actor: AuthUser,
  requestId?: string,
): Promise<ImportBatchClientDto> {
  if (!uploadedFiles || uploadedFiles.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'At least one CSV, XLSX, or ZIP file is required');
  }

  const createdTempPaths: string[] = uploadedFiles.map((f) => f.path);

  try {
    const isSingleZip =
      uploadedFiles.length === 1 &&
      (uploadedFiles[0].originalname.toLowerCase().endsWith('.zip') ||
        uploadedFiles[0].mimetype === 'application/zip' ||
        uploadedFiles[0].mimetype === 'application/x-zip-compressed');

    if (!isSingleZip && uploadedFiles.some((f) => f.originalname.toLowerCase().endsWith('.zip'))) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Upload either one ZIP archive or multiple CSV/XLSX files, not mixed ZIP + individual files together',
      );
    }

    const rawEntries: Array<{
      originalFileName: string;
      archiveEntryPath: string | null;
      tempFilePath: string;
      fileSize: number;
      fileType: ImportFileType;
    }> = [];
    const ignoredFiles: IgnoredArchiveEntry[] = [];
    let uploadType: 'multi_file' | 'zip' = 'multi_file';
    let archiveFileName: string | null = null;

    if (isSingleZip) {
      uploadType = 'zip';
      archiveFileName = uploadedFiles[0].originalname;
      const extracted = await extractSafeZipBatchFiles(uploadedFiles[0].path);
      // Clean up the uploaded zip wrapper immediately after safe extraction
      cleanupTempFile(uploadedFiles[0].path);
      ignoredFiles.push(...extracted.ignoredFiles);
      for (const item of extracted.files) {
        createdTempPaths.push(item.tempFilePath);
        rawEntries.push({
          originalFileName: item.originalFileName,
          archiveEntryPath: item.archiveEntryPath,
          tempFilePath: item.tempFilePath,
          fileSize: item.fileSize,
          fileType: item.fileType,
        });
      }
    } else {
      for (const file of uploadedFiles) {
        const fileType = verifyFileMagicAndType(file.path, file.originalname);
        rawEntries.push({
          originalFileName: file.originalname,
          archiveEntryPath: null,
          tempFilePath: file.path,
          fileSize: file.size,
          fileType,
        });
      }
    }

    const batchFiles: BatchFileSubdoc[] = [];
    const warnings: string[] = [];

    if (ignoredFiles.length > 0) {
      warnings.push(
        `Ignored ${ignoredFiles.length} unsupported archive entry/entries: ${ignoredFiles
          .slice(0, 5)
          .map((i) => `${i.fileName} (${i.reason})`)
          .join('; ')}`,
      );
    }

    for (const entry of rawEntries) {
      const parsed = await parseSpreadsheetFile(entry.tempFilePath, entry.fileType);
      const detection = detectImportDataType(entry.originalFileName, parsed.headers);
      let mapping: Record<string, string> = {};
      let ambiguousFields: AmbiguousColumnMatch[] = [];
      let missingRequiredFields: string[] = [];

      if (detection.dataType) {
        const analysis = analyzeColumnMapping(detection.dataType, parsed.headers);
        mapping = analysis.mapping;
        ambiguousFields = analysis.ambiguousFields;
        missingRequiredFields = computeMissingRequired(detection.dataType, mapping);
      }

      if (!detection.dataType) {
        warnings.push(`Could not auto-detect data type for "${entry.originalFileName}". Select data type manually.`);
      } else if (ambiguousFields.length > 0) {
        warnings.push(
          `${entry.originalFileName}: ambiguous columns for ${ambiguousFields.map((a) => a.field).join(', ')}.`,
        );
      }

      batchFiles.push({
        fileId: randomUUID(),
        originalFileName: entry.originalFileName,
        archiveEntryPath: entry.archiveEntryPath,
        fileType: entry.fileType,
        fileSize: entry.fileSize,
        tempFilePath: entry.tempFilePath,
        fileSha256: computeFileSha256(entry.tempFilePath),
        sheetName: parsed.sheetName ?? null,
        availableSheets: parsed.availableSheets ?? [],
        detectedDataType: detection.dataType,
        detectionConfidence: detection.confidence,
        detectionReason: detection.reason,
        dataType: detection.dataType,
        include: true,
        detectedHeaders: parsed.headers,
        columnMapping: mapping,
        ambiguousFields,
        missingRequiredFields,
        totalRows: parsed.rows.length,
        validRows: 0,
        invalidRows: 0,
        duplicateRows: 0,
        missingReferenceRows: 0,
        willCreate: 0,
        willUpdate: 0,
        importedRows: 0,
        skippedRows: 0,
        failedRows: 0,
        errors: [],
      });
    }

    const totalRows = batchFiles.reduce((acc, f) => acc + f.totalRows, 0);
    const hasNeedsAttention = batchFiles.some(
      (f) => !f.dataType || f.missingRequiredFields.length > 0 || f.ambiguousFields.length > 0,
    );

    const batchId = `BATCH-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 8).toUpperCase()}`;

    const doc = await ImportBatchModel.create({
      organizationId: actor.organizationId ? new Types.ObjectId(actor.organizationId) : null,
      batchId,
      uploadedBy: new Types.ObjectId(actor.id),
      uploadType,
      archiveFileName,
      status: hasNeedsAttention ? 'uploaded' : 'mapped',
      importMode: null,
      files: batchFiles,
      ignoredFiles,
      warnings,
      errors: [],
      progress: {
        stage: hasNeedsAttention ? 'mapping' : 'ready_to_validate',
        currentStepIndex: 0,
        totalSteps: DEPENDENCY_ORDER_TIERS.length,
        processedRecords: 0,
        totalRecords: totalRows,
        message: hasNeedsAttention
          ? 'Review file detection & column mappings before validating'
          : 'All files detected & mapped automatically; ready to validate',
      },
      totals: {
        totalFiles: batchFiles.length,
        includedFiles: batchFiles.filter((f) => f.include).length,
        totalRows,
        validRows: 0,
        invalidRows: 0,
        duplicateRows: 0,
        missingReferenceRows: 0,
        willCreate: 0,
        willUpdate: 0,
        importedRows: 0,
        skippedRows: 0,
        failedRows: 0,
      },
      summary: {
        detectedTypes: [...new Set(batchFiles.map((f) => f.dataType).filter(Boolean))],
      },
    });

    await recordAuditEvent({
      actor,
      action: 'IMPORT_BATCH_UPLOAD',
      entityType: 'importBatch',
      entityId: doc._id.toString(),
      requestId: requestId ?? 'batch-upload',
      summary: `Uploaded workspace batch ${batchId} (${batchFiles.length} file(s), ${totalRows} row(s))`,
      metadata: {
        batchId,
        uploadType,
        fileCount: batchFiles.length,
        totalRows,
      },
    });

    return toImportBatchDto(doc.toObject());
  } catch (err) {
    for (const p of createdTempPaths) {
      cleanupTempFile(p);
    }
    throw err;
  }
}

export async function mapBatchFiles(
  batchId: string,
  updates: Array<{
    fileId: string;
    dataType?: ImportDataType | null;
    include?: boolean;
    sheetName?: string;
    columnMapping?: Record<string, string>;
  }>,
  actor: AuthUser,
): Promise<ImportBatchClientDto> {
  const batch = await ImportBatchModel.findById(batchId);
  if (!batch) throw new AppError('NOT_FOUND', 'Import batch not found');
  assertSameOrg(actor, batch.organizationId);
  if (batch.status === 'completed' || batch.status === 'committing' || batch.status === 'cancelled') {
    throw new AppError('BUSINESS_RULE', `Cannot update mappings when batch status is ${batch.status}`);
  }

  const updateMap = new Map(updates.map((u) => [u.fileId, u]));
  const warnings: string[] = [];

  for (const file of batch.files) {
    const upd = updateMap.get(file.fileId);
    if (!upd) continue;

    if (typeof upd.include === 'boolean') {
      file.include = upd.include;
    }

    if (upd.sheetName && upd.sheetName !== file.sheetName && file.fileType === 'xlsx') {
      if (!file.tempFilePath || !fs.existsSync(file.tempFilePath)) {
        throw new AppError('BUSINESS_RULE', `Temporary file missing for ${file.originalFileName}; re-upload batch`);
      }
      const reparsed = await parseSpreadsheetFile(file.tempFilePath, file.fileType, upd.sheetName);
      file.sheetName = reparsed.sheetName ?? upd.sheetName;
      file.detectedHeaders = reparsed.headers;
      file.totalRows = reparsed.rows.length;
    }

    const previousType = file.dataType;
    if (upd.dataType !== undefined) {
      file.dataType = upd.dataType;
    }

    if (upd.columnMapping !== undefined) {
      const sanitized: Record<string, string> = {};
      for (const [field, header] of Object.entries(upd.columnMapping)) {
        if (header && file.detectedHeaders.includes(header)) {
          sanitized[field] = header;
        }
      }
      file.columnMapping = sanitized;
      if (file.dataType) {
        const analysis = analyzeColumnMapping(file.dataType, file.detectedHeaders);
        // Clear ambiguity for fields the user explicitly chose
        file.ambiguousFields = analysis.ambiguousFields.filter((a) => !sanitized[a.field]);
      } else {
        file.ambiguousFields = [];
      }
    } else if (upd.dataType && upd.dataType !== previousType) {
      const analysis = analyzeColumnMapping(upd.dataType, file.detectedHeaders);
      file.columnMapping = analysis.mapping;
      file.ambiguousFields = analysis.ambiguousFields;
    }

    file.missingRequiredFields = computeMissingRequired(file.dataType ?? null, file.columnMapping);
  }

  const includedFiles = batch.files.filter((f) => f.include);
  if (includedFiles.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'At least one file must be included in the workspace import batch');
  }

  for (const f of includedFiles) {
    if (!f.dataType) {
      warnings.push(`${f.originalFileName}: data type must be assigned`);
    }
    if (f.ambiguousFields.length > 0) {
      warnings.push(`${f.originalFileName}: resolve ambiguous mapping for ${f.ambiguousFields.map((a) => a.field).join(', ')}`);
    }
    if (f.missingRequiredFields.length > 0) {
      warnings.push(`${f.originalFileName}: missing required column(s) ${f.missingRequiredFields.join(', ')}`);
    }
  }

  batch.warnings = warnings;
  batch.status = warnings.length === 0 ? 'mapped' : 'uploaded';
  batch.totals = {
    ...batch.totals,
    includedFiles: includedFiles.length,
    totalRows: includedFiles.reduce((s, f) => s + f.totalRows, 0),
  };
  await batch.save();

  return toImportBatchDto(batch.toObject());
}

// =========================================================================
// Cross-File Dependency Validation & Staged Evaluation
// =========================================================================

interface EvaluatedBatchRow {
  fileId: string;
  fileName: string;
  dataType: ImportDataType;
  rowNumber: number;
  naturalKey: string;
  action: 'create' | 'update' | 'skip_duplicate' | 'invalid';
  existingRecordId: string | null;
  payload: Record<string, unknown>;
  refs: {
    podCode?: string;
    podLeadEmployeeCode?: string;
    brandCode?: string;
    processCode?: string;
    brandProcessCode?: string;
    employeeCode?: string;
    targetCode?: string;
  };
  errors: BatchRowErrorSubdoc[];
}

interface BatchEvaluationResult {
  rowsByType: Map<ImportDataType, EvaluatedBatchRow[]>;
  allRows: EvaluatedBatchRow[];
  allErrors: BatchRowErrorSubdoc[];
  warnings: string[];
  perFileStats: Map<
    string,
    {
      totalRows: number;
      validRows: number;
      invalidRows: number;
      duplicateRows: number;
      missingReferenceRows: number;
      willCreate: number;
      willUpdate: number;
      errors: BatchRowErrorSubdoc[];
    }
  >;
  totals: ImportBatchDoc['totals'];
  dependencyGraph: Array<{
    dataType: ImportDataType;
    fileCount: number;
    rowCount: number;
    validCount: number;
    invalidCount: number;
    ready: boolean;
  }>;
}

async function evaluateBatchFiles(
  batch: ImportBatchDoc,
  importMode: ImportMode,
): Promise<BatchEvaluationResult> {
  const includedFiles = batch.files.filter((f) => f.include);
  if (includedFiles.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'No included files to validate');
  }

  // Verify temp files & required mappings before parsing rows
  const mappingProblems: Array<{ field: string; message: string }> = [];
  for (const file of includedFiles) {
    if (!file.tempFilePath || !fs.existsSync(file.tempFilePath)) {
      throw new AppError(
        'BUSINESS_RULE',
        `Temporary file for "${file.originalFileName}" is no longer available; please re-upload`,
      );
    }
    if (!file.dataType) {
      mappingProblems.push({
        field: file.originalFileName,
        message: `Select a data type for "${file.originalFileName}" before validating`,
      });
      continue;
    }
    const missingReq = computeMissingRequired(file.dataType, file.columnMapping);
    if (missingReq.length > 0 || file.ambiguousFields.length > 0) {
      const ambFields = new Set(file.ambiguousFields.map((a) => a.field));
      for (const reqField of missingReq) {
        const amb = file.ambiguousFields.find((a) => a.field === reqField);
        mappingProblems.push({
          field: `${file.originalFileName}:${reqField}`,
          message: amb
            ? `${file.originalFileName}: ${amb.message}`
            : `${file.originalFileName}: missing mapping for required field ${reqField}`,
        });
      }
      for (const amb of file.ambiguousFields) {
        if (!missingReq.includes(amb.field) && !file.columnMapping[amb.field] && ambFields.has(amb.field)) {
          mappingProblems.push({
            field: `${file.originalFileName}:${amb.field}`,
            message: `${file.originalFileName}: ${amb.message}`,
          });
        }
      }
    }
  }

  if (mappingProblems.length > 0) {
    throw new AppError(
      'IMPORT_VALIDATION_FAILED',
      'Resolve file types and required/ambiguous column mappings before validating',
      mappingProblems,
    );
  }

  const orgScope = orgFilter(
    batch.organizationId ? { organizationId: batch.organizationId.toString() } : undefined,
  );

  // Preload existing DB records scoped to organization
  const [
    dbPods,
    dbEmps,
    dbBrands,
    dbProcs,
    dbBps,
    dbAssignments,
    dbRules,
    dbAvails,
    dbLeaves,
    dbHolidays,
  ] = await Promise.all([
    PodModel.find(orgScope).lean(),
    EmployeeModel.find(orgScope).lean(),
    BrandModel.find(orgScope).lean(),
    ProcessModel.find(orgScope).lean(),
    BrandProcessModel.find(orgScope).lean(),
    AssignmentModel.find(orgScope).lean(),
    WorkingRuleModel.find(orgScope).lean(),
    AvailabilityModel.find(orgScope).lean(),
    LeaveModel.find(orgScope).lean(),
    HolidayModel.find(orgScope).lean(),
  ]);

  // DB lookup indices
  const dbPodByCode = new Map(dbPods.map((p) => [p.code.toUpperCase(), p]));
  const dbPodById = new Map(dbPods.map((p) => [p._id.toString(), p]));
  const dbEmpByCode = new Map(dbEmps.map((e) => [e.employeeCode.toUpperCase(), e]));
  const dbEmpByEmail = new Map(dbEmps.map((e) => [e.email.toLowerCase(), e]));
  const dbEmpById = new Map(dbEmps.map((e) => [e._id.toString(), e]));
  const dbBrandByCode = new Map(dbBrands.map((b) => [b.code.toUpperCase(), b]));
  const dbBrandById = new Map(dbBrands.map((b) => [b._id.toString(), b]));
  const dbProcByCode = new Map(dbProcs.map((p) => [p.code.toUpperCase(), p]));
  const dbProcById = new Map(dbProcs.map((p) => [p._id.toString(), p]));

  const dbBpByPair = new Map<string, (typeof dbBps)[number]>();
  const dbBpByCode = new Map<string, (typeof dbBps)[number]>();
  const dbBpById = new Map(dbBps.map((bp) => [bp._id.toString(), bp]));
  for (const bp of dbBps) {
    dbBpByPair.set(`${bp.brandId.toString()}:${bp.processId.toString()}`, bp);
    if (bp.code) dbBpByCode.set(bp.code.toUpperCase(), bp);
    const b = dbBrandById.get(bp.brandId.toString());
    const p = dbProcById.get(bp.processId.toString());
    if (b && p) {
      dbBpByCode.set(`${b.code}-${p.code}`.toUpperCase(), bp);
      dbBpByCode.set(`${b.code}:${p.code}`.toUpperCase(), bp);
    }
  }

  const dbAssignByKey = new Map<string, (typeof dbAssignments)[number]>();
  for (const a of dbAssignments) {
    dbAssignByKey.set(`${a.employeeId.toString()}:${a.brandProcessId.toString()}:${a.effectiveFrom}`, a);
  }
  const dbRuleByKey = new Map(
    dbRules.map((r) => [`${r.scopeKey}:${r.effectiveFrom}:${r.priority}`, r]),
  );
  const dbAvailByKey = new Map(
    dbAvails.map((av) => [`${av.employeeId.toString()}:${av.effectiveFrom}`, av]),
  );
  const dbLeaveByKey = new Map(
    dbLeaves.map((lv) => [`${lv.employeeId.toString()}:${lv.startDate}:${lv.endDate}:${lv.leaveType}`, lv]),
  );
  const dbHolidayByKey = new Map(dbHolidays.map((h) => [`${h.date}:${h.scopeKey}`, h]));

  // Parse all included files upfront grouped by dataType
  const parsedFilesByType = new Map<
    ImportDataType,
    Array<{
      file: BatchFileSubdoc;
      rows: Array<{ rowNumber: number; mapped: Record<string, string> }>;
    }>
  >();

  for (const dt of IMPORT_DATA_TYPES) {
    parsedFilesByType.set(dt, []);
  }

  for (const file of includedFiles) {
    const parsed = await parseSpreadsheetFile(file.tempFilePath!, file.fileType, file.sheetName ?? undefined);
    const mappedRows = parsed.rows.map((raw, idx) => {
      const mapped: Record<string, string> = {};
      for (const [targetField, sourceHeader] of Object.entries(file.columnMapping)) {
        mapped[targetField] = (raw[sourceHeader] ?? '').trim();
      }
      return { rowNumber: idx + 2, mapped };
    });
    parsedFilesByType.get(file.dataType!)!.push({ file, rows: mappedRows });
  }

  // Cross-file virtual registry of valid DB + Batch entities (resolving dependencies across files)
  const batchPodsByCode = new Map<
    string,
    { code: string; existingId: string | null; status: 'active' | 'inactive'; row: EvaluatedBatchRow }
  >();
  const batchEmpsByCode = new Map<
    string,
    {
      employeeCode: string;
      email: string;
      podCode: string;
      status: 'active' | 'inactive';
      existingId: string | null;
      row: EvaluatedBatchRow;
    }
  >();
  const batchBrandsByCode = new Map<string, { code: string; existingId: string | null }>();
  const batchProcsByCode = new Map<string, { code: string; existingId: string | null }>();
  const batchBpByCode = new Map<
    string,
    { code: string; brandCode: string; processCode: string; existingId: string | null }
  >();
  const batchBpByPair = new Map<
    string,
    { code: string; brandCode: string; processCode: string; existingId: string | null }
  >();

  // Cross-file duplicate trackers per entity type
  const seenNaturalKeysByType = new Map<ImportDataType, Map<string, { fileName: string; rowNumber: number }>>();
  for (const dt of IMPORT_DATA_TYPES) seenNaturalKeysByType.set(dt, new Map());
  const seenEmployeeEmails = new Map<string, { fileName: string; rowNumber: number }>();

  const rowsByType = new Map<ImportDataType, EvaluatedBatchRow[]>();
  for (const dt of IMPORT_DATA_TYPES) rowsByType.set(dt, []);

  const perFileStats = new Map<
    string,
    {
      totalRows: number;
      validRows: number;
      invalidRows: number;
      duplicateRows: number;
      missingReferenceRows: number;
      willCreate: number;
      willUpdate: number;
      errors: BatchRowErrorSubdoc[];
    }
  >();
  for (const file of includedFiles) {
    perFileStats.set(file.fileId, {
      totalRows: 0,
      validRows: 0,
      invalidRows: 0,
      duplicateRows: 0,
      missingReferenceRows: 0,
      willCreate: 0,
      willUpdate: 0,
      errors: [],
    });
  }

  const pushEvalRow = (
    file: BatchFileSubdoc,
    dataType: ImportDataType,
    rowNumber: number,
    naturalKey: string,
    existingRecordId: string | null,
    payload: Record<string, unknown>,
    refs: EvaluatedBatchRow['refs'],
    rawErrors: BatchRowErrorSubdoc[],
    extraDuplicateCheck?: () => void,
  ): EvaluatedBatchRow => {
    const errors: BatchRowErrorSubdoc[] = rawErrors.map((e) => ({
      ...e,
      field: e.field?.trim() || 'row',
      fileId: file.fileId,
      fileName: file.originalFileName,
      dataType,
    }));

    const seenMap = seenNaturalKeysByType.get(dataType)!;
    let isDuplicateInBatch = false;
    if (naturalKey) {
      const prev = seenMap.get(naturalKey);
      if (prev) {
        isDuplicateInBatch = true;
        errors.push({
          fileId: file.fileId,
          fileName: file.originalFileName,
          dataType,
          rowNumber,
          field: 'naturalKey',
          code: 'DUPLICATE_IN_BATCH',
          message: `Duplicate record "${naturalKey}" (first seen in ${prev.fileName} row ${prev.rowNumber})`,
          originalValue: naturalKey,
        });
      } else {
        seenMap.set(naturalKey, { fileName: file.originalFileName, rowNumber });
      }
    }

    if (extraDuplicateCheck) extraDuplicateCheck();

    if (existingRecordId && importMode === 'create_only') {
      errors.push({
        fileId: file.fileId,
        fileName: file.originalFileName,
        dataType,
        rowNumber,
        field: 'naturalKey',
        code: 'DUPLICATE_EXISTING',
        message: `Record "${naturalKey}" already exists in database (create_only mode prohibits overwriting)`,
        originalValue: naturalKey,
        suggestedCorrection: 'Switch import mode to upsert_by_natural_key to update existing records',
      });
    }

    let action: EvaluatedBatchRow['action'] = 'create';
    if (errors.length > 0) {
      action = isDuplicateInBatch ? 'skip_duplicate' : 'invalid';
    } else if (existingRecordId) {
      action = 'update';
    }

    const row: EvaluatedBatchRow = {
      fileId: file.fileId,
      fileName: file.originalFileName,
      dataType,
      rowNumber,
      naturalKey,
      action,
      existingRecordId,
      payload,
      refs,
      errors,
    };

    rowsByType.get(dataType)!.push(row);
    return row;
  };

  // Resolve helper functions looking up DB ∪ Batch
  const resolvePod = (ref: string): { code: string; existingId: string | null } | null => {
    const trimmed = ref.trim();
    if (!trimmed) return null;
    if (objectIdSchema.safeParse(trimmed).success) {
      const dbP = dbPodById.get(trimmed);
      return dbP ? { code: dbP.code.toUpperCase(), existingId: dbP._id.toString() } : null;
    }
    const upper = trimmed.toUpperCase();
    const bP = batchPodsByCode.get(upper);
    if (bP) return { code: bP.code, existingId: bP.existingId };
    const dbP = dbPodByCode.get(upper);
    return dbP ? { code: dbP.code.toUpperCase(), existingId: dbP._id.toString() } : null;
  };

  const resolveEmployee = (
    ref: string,
  ): {
    employeeCode: string;
    podCode: string | null;
    status: 'active' | 'inactive';
    existingId: string | null;
  } | null => {
    const trimmed = ref.trim();
    if (!trimmed) return null;
    if (objectIdSchema.safeParse(trimmed).success) {
      const dbE = dbEmpById.get(trimmed);
      if (!dbE) return null;
      const dbPod = dbPodById.get(dbE.podId.toString());
      return {
        employeeCode: dbE.employeeCode.toUpperCase(),
        podCode: dbPod ? dbPod.code.toUpperCase() : null,
        status: dbE.status,
        existingId: dbE._id.toString(),
      };
    }
    const upper = trimmed.toUpperCase();
    const bE = batchEmpsByCode.get(upper);
    if (bE) {
      return {
        employeeCode: bE.employeeCode,
        podCode: bE.podCode,
        status: bE.status,
        existingId: bE.existingId,
      };
    }
    const dbE = dbEmpByCode.get(upper);
    if (!dbE) return null;
    const dbPod = dbPodById.get(dbE.podId.toString());
    return {
      employeeCode: dbE.employeeCode.toUpperCase(),
      podCode: dbPod ? dbPod.code.toUpperCase() : null,
      status: dbE.status,
      existingId: dbE._id.toString(),
    };
  };

  const resolveBrand = (ref: string): { code: string; existingId: string | null } | null => {
    const trimmed = ref.trim();
    if (!trimmed) return null;
    if (objectIdSchema.safeParse(trimmed).success) {
      const dbB = dbBrandById.get(trimmed);
      return dbB ? { code: dbB.code.toUpperCase(), existingId: dbB._id.toString() } : null;
    }
    const upper = trimmed.toUpperCase();
    const bB = batchBrandsByCode.get(upper);
    if (bB) return bB;
    const dbB = dbBrandByCode.get(upper);
    return dbB ? { code: dbB.code.toUpperCase(), existingId: dbB._id.toString() } : null;
  };

  const resolveProcess = (ref: string): { code: string; existingId: string | null } | null => {
    const trimmed = ref.trim();
    if (!trimmed) return null;
    if (objectIdSchema.safeParse(trimmed).success) {
      const dbP = dbProcById.get(trimmed);
      return dbP ? { code: dbP.code.toUpperCase(), existingId: dbP._id.toString() } : null;
    }
    const upper = trimmed.toUpperCase();
    const bP = batchProcsByCode.get(upper);
    if (bP) return bP;
    const dbP = dbProcByCode.get(upper);
    return dbP ? { code: dbP.code.toUpperCase(), existingId: dbP._id.toString() } : null;
  };

  const resolveBrandProcess = (
    ref: string,
  ): { code: string; existingId: string | null } | null => {
    const trimmed = ref.trim();
    if (!trimmed) return null;
    if (objectIdSchema.safeParse(trimmed).success) {
      const dbBp = dbBpById.get(trimmed);
      if (!dbBp) return null;
      const b = dbBrandById.get(dbBp.brandId.toString());
      const p = dbProcById.get(dbBp.processId.toString());
      const code = dbBp.code?.toUpperCase() || (b && p ? `${b.code}-${p.code}`.toUpperCase() : trimmed);
      return { code, existingId: dbBp._id.toString() };
    }
    const upper = trimmed.toUpperCase();
    const normalizedDash = upper.replace(':', '-');
    const bBp = batchBpByCode.get(upper) ?? batchBpByCode.get(normalizedDash) ?? batchBpByPair.get(upper);
    if (bBp) return { code: bBp.code, existingId: bBp.existingId };
    const dbBp = dbBpByCode.get(upper) ?? dbBpByCode.get(normalizedDash);
    if (!dbBp) return null;
    const b = dbBrandById.get(dbBp.brandId.toString());
    const p = dbProcById.get(dbBp.processId.toString());
    return {
      code: dbBp.code?.toUpperCase() || (b && p ? `${b.code}-${p.code}`.toUpperCase() : upper),
      existingId: dbBp._id.toString(),
    };
  };

  // Track in-batch active assignments for intra-batch overlap validation
  const batchActiveAssignmentsByEmpBp: Array<{
    employeeCode: string;
    brandProcessCode: string;
    effectiveFrom: string;
    effectiveTo: string | null;
    fileName: string;
    rowNumber: number;
  }> = [];

  for (const dataType of EVALUATION_ORDER) {
    const fileGroup = parsedFilesByType.get(dataType) ?? [];
    for (const { file, rows } of fileGroup) {
      for (const { rowNumber, mapped } of rows) {
        const rowErrors: BatchRowErrorSubdoc[] = [];
        let naturalKey = '';
        let existingRecordId: string | null = null;
        let payload: Record<string, unknown> = {};
        const refs: EvaluatedBatchRow['refs'] = {};
        let extraDupFn: (() => void) | undefined;

        if (dataType === 'pods') {
          const candidate = {
            code: mapped.code?.toUpperCase(),
            name: mapped.name,
            description: mapped.description || undefined,
            status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
          };
          const parsedRes = createPodSchema
            .extend({ status: createBrandSchema.shape.status })
            .safeParse(candidate);
          if (!parsedRes.success) {
            for (const iss of parsedRes.error.issues) {
              rowErrors.push({
                rowNumber,
                field: iss.path.join('.') || 'row',
                code: 'VALIDATION_ERROR',
                message: iss.message,
                originalValue: mapped[String(iss.path[0])],
              });
            }
          } else {
            naturalKey = parsedRes.data.code;
            const existing = dbPodByCode.get(naturalKey);
            if (existing) existingRecordId = existing._id.toString();
            payload = parsedRes.data;
            if (mapped.podLeadEmployeeCode) {
              refs.podLeadEmployeeCode = mapped.podLeadEmployeeCode.trim().toUpperCase();
            }
          }

          const evalRow = pushEvalRow(
            file,
            dataType,
            rowNumber,
            naturalKey,
            existingRecordId,
            payload,
            refs,
            rowErrors,
          );
          if (evalRow.action === 'create' || evalRow.action === 'update') {
            batchPodsByCode.set(naturalKey, {
              code: naturalKey,
              existingId: existingRecordId,
              status: parsedRes.success ? parsedRes.data.status : 'active',
              row: evalRow,
            });
          }
        } else if (dataType === 'employees') {
          const podRef = mapped.podCode ?? '';
          const resolvedPod = resolvePod(podRef);
          if (!resolvedPod) {
            rowErrors.push({
              rowNumber,
              field: 'podCode',
              code: 'REFERENCE_NOT_FOUND',
              message: `Pod "${podRef}" does not exist in DB or batch`,
              originalValue: podRef,
            });
          }
          const maxDaily = mapped.maxAssignmentsPerDay ? Number(mapped.maxAssignmentsPerDay) : null;
          const candidate = {
            employeeCode: mapped.employeeCode?.toUpperCase(),
            name: mapped.name,
            email: mapped.email?.toLowerCase(),
            podId: resolvedPod?.existingId ?? DUMMY_OID,
            region: mapped.region || 'IN-DEFAULT',
            startDate: normalizeImportDateString(mapped.startDate ?? ''),
            endDate: mapped.endDate ? normalizeImportDateString(mapped.endDate) : null,
            skills: parseListField(mapped.skills ?? ''),
            maxAssignmentsPerDay: maxDaily,
            status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
          };
          const parsedRes = createEmployeeSchema.safeParse(candidate);
          if (!parsedRes.success) {
            for (const iss of parsedRes.error.issues) {
              const f = String(iss.path[0] ?? 'row');
              rowErrors.push({
                rowNumber,
                field: f,
                code: 'VALIDATION_ERROR',
                message: iss.message,
                originalValue: mapped[f],
              });
            }
          } else {
            naturalKey = parsedRes.data.employeeCode;
            const existing = dbEmpByCode.get(naturalKey);
            if (existing) existingRecordId = existing._id.toString();

            const emailOwner = dbEmpByEmail.get(parsedRes.data.email);
            if (emailOwner && emailOwner._id.toString() !== existingRecordId) {
              rowErrors.push({
                rowNumber,
                field: 'email',
                code: 'DUPLICATE_EXISTING',
                message: `Email ${parsedRes.data.email} already belongs to another employee`,
                originalValue: parsedRes.data.email,
              });
            }

            extraDupFn = () => {
              const prevEmail = seenEmployeeEmails.get(parsedRes.data.email);
              if (prevEmail) {
                // Directly push onto rowErrors before pushEvalRow builds action; handled below if attached
              }
            };
            const prevEmail = seenEmployeeEmails.get(parsedRes.data.email);
            if (prevEmail) {
              rowErrors.push({
                rowNumber,
                field: 'email',
                code: 'DUPLICATE_IN_BATCH',
                message: `Duplicate email ${parsedRes.data.email} (first seen in ${prevEmail.fileName} row ${prevEmail.rowNumber})`,
                originalValue: parsedRes.data.email,
              });
            } else {
              seenEmployeeEmails.set(parsedRes.data.email, { fileName: file.originalFileName, rowNumber });
            }

            const { podId: _ignoreDummyPodId, ...restPayload } = parsedRes.data;
            payload = restPayload;
            if (resolvedPod) refs.podCode = resolvedPod.code;
          }

          const evalRow = pushEvalRow(
            file,
            dataType,
            rowNumber,
            naturalKey,
            existingRecordId,
            payload,
            refs,
            rowErrors,
            extraDupFn,
          );

          if ((evalRow.action === 'create' || evalRow.action === 'update') && resolvedPod) {
            batchEmpsByCode.set(naturalKey, {
              employeeCode: naturalKey,
              email: String(payload.email ?? ''),
              podCode: resolvedPod.code,
              status: (payload.status as 'active' | 'inactive') ?? 'active',
              existingId: existingRecordId,
              row: evalRow,
            });
          }
        } else if (dataType === 'brands') {
          const candidate = {
            code: mapped.code?.toUpperCase(),
            name: mapped.name,
            region: mapped.region || 'IN-DEFAULT',
            description: mapped.description || undefined,
            status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
          };
          const parsedRes = createBrandSchema.safeParse(candidate);
          if (!parsedRes.success) {
            for (const iss of parsedRes.error.issues) {
              rowErrors.push({
                rowNumber,
                field: iss.path.join('.') || 'row',
                code: 'VALIDATION_ERROR',
                message: iss.message,
                originalValue: mapped[String(iss.path[0])],
              });
            }
          } else {
            naturalKey = parsedRes.data.code;
            const existing = dbBrandByCode.get(naturalKey);
            if (existing) existingRecordId = existing._id.toString();
            payload = parsedRes.data;
          }

          const evalRow = pushEvalRow(
            file,
            dataType,
            rowNumber,
            naturalKey,
            existingRecordId,
            payload,
            refs,
            rowErrors,
          );
          if (evalRow.action === 'create' || evalRow.action === 'update') {
            batchBrandsByCode.set(naturalKey, { code: naturalKey, existingId: existingRecordId });
          }
        } else if (dataType === 'processes') {
          const candidate = {
            code: mapped.code?.toUpperCase(),
            name: mapped.name,
            description: mapped.description || undefined,
            status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
          };
          const parsedRes = createProcessSchema.safeParse(candidate);
          if (!parsedRes.success) {
            for (const iss of parsedRes.error.issues) {
              rowErrors.push({
                rowNumber,
                field: iss.path.join('.') || 'row',
                code: 'VALIDATION_ERROR',
                message: iss.message,
                originalValue: mapped[String(iss.path[0])],
              });
            }
          } else {
            naturalKey = parsedRes.data.code;
            const existing = dbProcByCode.get(naturalKey);
            if (existing) existingRecordId = existing._id.toString();
            payload = parsedRes.data;
          }

          const evalRow = pushEvalRow(
            file,
            dataType,
            rowNumber,
            naturalKey,
            existingRecordId,
            payload,
            refs,
            rowErrors,
          );
          if (evalRow.action === 'create' || evalRow.action === 'update') {
            batchProcsByCode.set(naturalKey, { code: naturalKey, existingId: existingRecordId });
          }
        } else if (dataType === 'brand_processes') {
          const bRef = mapped.brandCode ?? '';
          const pRef = mapped.processCode ?? '';
          const brand = resolveBrand(bRef);
          const proc = resolveProcess(pRef);
          if (!brand) {
            rowErrors.push({
              rowNumber,
              field: 'brandCode',
              code: 'REFERENCE_NOT_FOUND',
              message: `Brand "${bRef}" does not exist in DB or batch`,
              originalValue: bRef,
            });
          }
          if (!proc) {
            rowErrors.push({
              rowNumber,
              field: 'processCode',
              code: 'REFERENCE_NOT_FOUND',
              message: `Process "${pRef}" does not exist in DB or batch`,
              originalValue: pRef,
            });
          }

          const candidate = {
            brandId: brand?.existingId ?? DUMMY_OID,
            processId: proc?.existingId ?? DUMMY_OID,
            code: mapped.code
              ? mapped.code.toUpperCase()
              : brand && proc
                ? `${brand.code}-${proc.code}`
                : undefined,
            defaultMinStaff: mapped.defaultMinStaff ? Number(mapped.defaultMinStaff) : 1,
            priority: mapped.priority ? Number(mapped.priority) : 100,
            status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
          };
          const parsedRes = createBrandProcessSchema.safeParse(candidate);
          if (!parsedRes.success) {
            for (const iss of parsedRes.error.issues) {
              rowErrors.push({
                rowNumber,
                field: iss.path.join('.') || 'row',
                code: 'VALIDATION_ERROR',
                message: iss.message,
                originalValue: mapped[String(iss.path[0])],
              });
            }
          } else if (brand && proc) {
            naturalKey = `${brand.code}:${proc.code}`;
            if (brand.existingId && proc.existingId) {
              const existing = dbBpByPair.get(`${brand.existingId}:${proc.existingId}`);
              if (existing) existingRecordId = existing._id.toString();
            }
            const bpCode = parsedRes.data.code || `${brand.code}-${proc.code}`;
            const { brandId: _b, processId: _p, ...restPayload } = parsedRes.data;
            payload = { ...restPayload, code: bpCode };
            refs.brandCode = brand.code;
            refs.processCode = proc.code;
            refs.brandProcessCode = bpCode;
          }

          const evalRow = pushEvalRow(
            file,
            dataType,
            rowNumber,
            naturalKey,
            existingRecordId,
            payload,
            refs,
            rowErrors,
          );
          if ((evalRow.action === 'create' || evalRow.action === 'update') && brand && proc) {
            const bpCode = String(payload.code);
            const entry = {
              code: bpCode,
              brandCode: brand.code,
              processCode: proc.code,
              existingId: existingRecordId,
            };
            batchBpByCode.set(bpCode, entry);
            batchBpByCode.set(`${brand.code}-${proc.code}`, entry);
            batchBpByPair.set(`${brand.code}:${proc.code}`, entry);
          }
        } else if (dataType === 'assignments') {
          const eRef = mapped.employeeCode ?? '';
          const bpRef = mapped.brandProcessCode ?? '';
          const emp = resolveEmployee(eRef);
          const bp = resolveBrandProcess(bpRef);
          if (!emp) {
            rowErrors.push({
              rowNumber,
              field: 'employeeCode',
              code: 'REFERENCE_NOT_FOUND',
              message: `Employee "${eRef}" does not exist in DB or batch`,
              originalValue: eRef,
            });
          }
          if (!bp) {
            rowErrors.push({
              rowNumber,
              field: 'brandProcessCode',
              code: 'REFERENCE_NOT_FOUND',
              message: `Brand-Process "${bpRef}" does not exist in DB or batch`,
              originalValue: bpRef,
            });
          }

          const excl = parseBooleanField(mapped.exclusive ?? '', false);
          if (excl === null) {
            rowErrors.push({
              rowNumber,
              field: 'exclusive',
              code: 'VALIDATION_ERROR',
              message: 'exclusive must be true/false',
              originalValue: mapped.exclusive,
            });
          }

          const candidate = {
            employeeId: emp?.existingId ?? DUMMY_OID,
            brandProcessId: bp?.existingId ?? DUMMY_OID,
            role: (mapped.role?.toLowerCase() || 'primary') as 'primary' | 'backup',
            priority: mapped.priority ? Number(mapped.priority) : 100,
            exclusive: excl ?? false,
            shiftStart: mapped.shiftStart || null,
            shiftEnd: mapped.shiftEnd || null,
            effectiveFrom: normalizeImportDateString(mapped.effectiveFrom ?? ''),
            effectiveTo: mapped.effectiveTo ? normalizeImportDateString(mapped.effectiveTo) : null,
            status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
          };

          const parsedRes = createAssignmentSchema.safeParse(candidate);
          if (!parsedRes.success) {
            for (const iss of parsedRes.error.issues) {
              rowErrors.push({
                rowNumber,
                field: iss.path.join('.') || 'row',
                code: 'VALIDATION_ERROR',
                message: iss.message,
                originalValue: mapped[String(iss.path[0])],
              });
            }
          } else if (emp && bp) {
            naturalKey = `${emp.employeeCode}:${bp.code}:${parsedRes.data.effectiveFrom}`;
            if (emp.existingId && bp.existingId) {
              const existingAsg = dbAssignByKey.get(
                `${emp.existingId}:${bp.existingId}:${parsedRes.data.effectiveFrom}`,
              );
              if (existingAsg) existingRecordId = existingAsg._id.toString();
            }

            if (parsedRes.data.status === 'active') {
              // Check overlap against existing DB assignments (if not the same record)
              if (emp.existingId && bp.existingId) {
                for (const asg of dbAssignments) {
                  if (
                    asg.status === 'active' &&
                    asg.employeeId.toString() === emp.existingId &&
                    asg.brandProcessId.toString() === bp.existingId &&
                    asg._id.toString() !== existingRecordId &&
                    rangesOverlap(
                      asg.effectiveFrom,
                      asg.effectiveTo ?? null,
                      parsedRes.data.effectiveFrom,
                      parsedRes.data.effectiveTo ?? null,
                    )
                  ) {
                    rowErrors.push({
                      rowNumber,
                      field: 'effectiveFrom',
                      code: 'OVERLAP_ERROR',
                      message: `Overlaps existing DB assignment ${asg.effectiveFrom}..${asg.effectiveTo ?? 'open'}`,
                      originalValue: parsedRes.data.effectiveFrom,
                    });
                    break;
                  }
                }
              }

              // Check overlap against earlier batch rows
              for (const prior of batchActiveAssignmentsByEmpBp) {
                if (
                  prior.employeeCode === emp.employeeCode &&
                  prior.brandProcessCode === bp.code &&
                  rangesOverlap(
                    prior.effectiveFrom,
                    prior.effectiveTo,
                    parsedRes.data.effectiveFrom,
                    parsedRes.data.effectiveTo ?? null,
                  )
                ) {
                  rowErrors.push({
                    rowNumber,
                    field: 'effectiveFrom',
                    code: 'OVERLAP_ERROR',
                    message: `Overlaps assignment in ${prior.fileName} row ${prior.rowNumber} (${prior.effectiveFrom}..${prior.effectiveTo ?? 'open'})`,
                    originalValue: parsedRes.data.effectiveFrom,
                  });
                  break;
                }
              }
            }

            const { employeeId: _e, brandProcessId: _bp, ...restPayload } = parsedRes.data;
            payload = restPayload;
            refs.employeeCode = emp.employeeCode;
            refs.brandProcessCode = bp.code;
          }

          const evalRow = pushEvalRow(
            file,
            dataType,
            rowNumber,
            naturalKey,
            existingRecordId,
            payload,
            refs,
            rowErrors,
          );
          if (
            (evalRow.action === 'create' || evalRow.action === 'update') &&
            emp &&
            bp &&
            parsedRes.success &&
            parsedRes.data.status === 'active'
          ) {
            batchActiveAssignmentsByEmpBp.push({
              employeeCode: emp.employeeCode,
              brandProcessCode: bp.code,
              effectiveFrom: parsedRes.data.effectiveFrom,
              effectiveTo: parsedRes.data.effectiveTo ?? null,
              fileName: file.originalFileName,
              rowNumber,
            });
          }
        } else if (dataType === 'working_rules') {
          const scope = (mapped.scope?.toLowerCase() || 'company') as 'company' | 'brand' | 'brand_process';
          const tRef = mapped.targetCode ?? '';
          let targetCodeResolved = '';
          let resolvedBrandId: string | null = null;
          let resolvedBpId: string | null = null;
          let scopeMissingRef = false;

          if (scope === 'brand') {
            const b = resolveBrand(tRef);
            if (!b) {
              scopeMissingRef = true;
              rowErrors.push({
                rowNumber,
                field: 'targetCode',
                code: 'REFERENCE_NOT_FOUND',
                message: `Brand "${tRef}" does not exist in DB or batch`,
                originalValue: tRef,
              });
            } else {
              targetCodeResolved = b.code;
              resolvedBrandId = b.existingId ?? DUMMY_OID;
            }
          } else if (scope === 'brand_process') {
            const bp = resolveBrandProcess(tRef);
            if (!bp) {
              scopeMissingRef = true;
              rowErrors.push({
                rowNumber,
                field: 'targetCode',
                code: 'REFERENCE_NOT_FOUND',
                message: `Brand-Process "${tRef}" does not exist in DB or batch`,
                originalValue: tRef,
              });
            } else {
              targetCodeResolved = bp.code;
              resolvedBpId = bp.existingId ?? DUMMY_OID;
            }
          }

          const weekdays = mapped.operatingWeekdays
            ? parseNumberListField(mapped.operatingWeekdays)
            : mapped.rulePreset === 'ALL_365'
              ? [0, 1, 2, 3, 4, 5, 6]
              : [1, 2, 3, 4, 5, 6];

          const candidate = {
            scope,
            brandId: scopeMissingRef && scope === 'brand' ? DUMMY_OID : resolvedBrandId,
            brandProcessId: scopeMissingRef && scope === 'brand_process' ? DUMMY_OID : resolvedBpId,
            name: mapped.name,
            rulePreset: mapped.rulePreset as 'ALL_365' | 'HOLIDAY_OFF' | 'SUNDAY_HOLIDAY_OFF',
            operatingWeekdays: weekdays,
            minStaff: mapped.minStaff ? Number(mapped.minStaff) : 1,
            effectiveFrom: normalizeImportDateString(mapped.effectiveFrom ?? ''),
            effectiveTo: mapped.effectiveTo ? normalizeImportDateString(mapped.effectiveTo) : null,
            priority: mapped.priority ? Number(mapped.priority) : 100,
            status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
            dateExceptions: [],
          };

          const parsedRes = createWorkingRuleSchema.safeParse(candidate);
          if (!parsedRes.success) {
            for (const iss of parsedRes.error.issues) {
              rowErrors.push({
                rowNumber,
                field: iss.path.join('.') || 'row',
                code: 'VALIDATION_ERROR',
                message: iss.message,
                originalValue: mapped[String(iss.path[0])],
              });
            }
          } else if (!scopeMissingRef) {
            const scopeNat =
              scope === 'company' ? 'company' : `${scope}:${targetCodeResolved}`;
            naturalKey = `${scopeNat}:${parsedRes.data.effectiveFrom}:${parsedRes.data.priority}`;
            if (
              scope === 'company' ||
              (scope === 'brand' && resolvedBrandId !== DUMMY_OID) ||
              (scope === 'brand_process' && resolvedBpId !== DUMMY_OID)
            ) {
              const scopeKey = buildWorkingRuleScopeKey(scope, resolvedBrandId, resolvedBpId);
              const existing = dbRuleByKey.get(
                `${scopeKey}:${parsedRes.data.effectiveFrom}:${parsedRes.data.priority}`,
              );
              if (existing) existingRecordId = existing._id.toString();
            }
            const { brandId: _b, brandProcessId: _bp, ...restPayload } = parsedRes.data;
            payload = restPayload;
            if (targetCodeResolved) refs.targetCode = targetCodeResolved;
          }

          pushEvalRow(file, dataType, rowNumber, naturalKey, existingRecordId, payload, refs, rowErrors);
        } else if (dataType === 'availability') {
          const eRef = mapped.employeeCode ?? '';
          const emp = resolveEmployee(eRef);
          if (!emp) {
            rowErrors.push({
              rowNumber,
              field: 'employeeCode',
              code: 'REFERENCE_NOT_FOUND',
              message: `Employee "${eRef}" does not exist in DB or batch`,
              originalValue: eRef,
            });
          }
          const unavailableDates = parseListField(mapped.unavailableDates ?? '').map(
            normalizeImportDateString,
          );
          const candidate = {
            employeeId: emp?.existingId ?? DUMMY_OID,
            fixedWeeklyOffs: parseNumberListField(mapped.fixedWeeklyOffs ?? ''),
            preferredWeeklyOffs: parseNumberListField(mapped.preferredWeeklyOffs ?? ''),
            unavailableDates,
            effectiveFrom: normalizeImportDateString(mapped.effectiveFrom ?? ''),
            effectiveTo: mapped.effectiveTo ? normalizeImportDateString(mapped.effectiveTo) : null,
            status: (mapped.status?.toLowerCase() || 'approved') as
              | 'pending'
              | 'approved'
              | 'rejected'
              | 'cancelled',
            notes: mapped.notes || undefined,
          };

          const parsedRes = createAvailabilitySchema.safeParse(candidate);
          if (!parsedRes.success) {
            for (const iss of parsedRes.error.issues) {
              rowErrors.push({
                rowNumber,
                field: iss.path.join('.') || 'row',
                code: 'VALIDATION_ERROR',
                message: iss.message,
                originalValue: mapped[String(iss.path[0])],
              });
            }
          } else if (emp) {
            naturalKey = `${emp.employeeCode}:${parsedRes.data.effectiveFrom}`;
            if (emp.existingId) {
              const existing = dbAvailByKey.get(`${emp.existingId}:${parsedRes.data.effectiveFrom}`);
              if (existing) existingRecordId = existing._id.toString();
            }
            const { employeeId: _e, ...restPayload } = parsedRes.data;
            payload = restPayload;
            refs.employeeCode = emp.employeeCode;
          }

          pushEvalRow(file, dataType, rowNumber, naturalKey, existingRecordId, payload, refs, rowErrors);
        } else if (dataType === 'leaves') {
          const eRef = mapped.employeeCode ?? '';
          const emp = resolveEmployee(eRef);
          if (!emp) {
            rowErrors.push({
              rowNumber,
              field: 'employeeCode',
              code: 'REFERENCE_NOT_FOUND',
              message: `Employee "${eRef}" does not exist in DB or batch`,
              originalValue: eRef,
            });
          }
          const candidate = {
            employeeId: emp?.existingId ?? DUMMY_OID,
            leaveType: mapped.leaveType?.toLowerCase() as
              | 'planned'
              | 'sick'
              | 'casual'
              | 'comp_off'
              | 'other',
            startDate: normalizeImportDateString(mapped.startDate ?? ''),
            endDate: normalizeImportDateString(mapped.endDate ?? ''),
            status: (mapped.status?.toLowerCase() || 'pending') as
              | 'pending'
              | 'approved'
              | 'rejected'
              | 'cancelled',
            reason: mapped.reason || undefined,
          };

          const parsedRes = createLeaveSchema.safeParse(candidate);
          if (!parsedRes.success) {
            for (const iss of parsedRes.error.issues) {
              rowErrors.push({
                rowNumber,
                field: iss.path.join('.') || 'row',
                code: 'VALIDATION_ERROR',
                message: iss.message,
                originalValue: mapped[String(iss.path[0])],
              });
            }
          } else if (emp) {
            naturalKey = `${emp.employeeCode}:${parsedRes.data.startDate}:${parsedRes.data.endDate}:${parsedRes.data.leaveType}`;
            if (emp.existingId) {
              const existing = dbLeaveByKey.get(
                `${emp.existingId}:${parsedRes.data.startDate}:${parsedRes.data.endDate}:${parsedRes.data.leaveType}`,
              );
              if (existing) existingRecordId = existing._id.toString();
            }
            const { employeeId: _e, ...restPayload } = parsedRes.data;
            payload = restPayload;
            refs.employeeCode = emp.employeeCode;
          }

          pushEvalRow(file, dataType, rowNumber, naturalKey, existingRecordId, payload, refs, rowErrors);
        } else if (dataType === 'holidays') {
          const scope = (mapped.scope?.toLowerCase() || 'company') as 'company' | 'brand' | 'region';
          const tRef = mapped.targetCode ?? '';
          let targetCodeResolved = '';
          let brandIdResolved: string | null = null;
          let regionResolved: string | null = null;
          let scopeMissingRef = false;

          if (scope === 'brand') {
            const b = resolveBrand(tRef);
            if (!b) {
              scopeMissingRef = true;
              rowErrors.push({
                rowNumber,
                field: 'targetCode',
                code: 'REFERENCE_NOT_FOUND',
                message: `Brand "${tRef}" does not exist in DB or batch`,
                originalValue: tRef,
              });
            } else {
              targetCodeResolved = b.code;
              brandIdResolved = b.existingId ?? DUMMY_OID;
            }
          } else if (scope === 'region') {
            if (!tRef) {
              rowErrors.push({
                rowNumber,
                field: 'targetCode',
                code: 'VALIDATION_ERROR',
                message: 'Region is required when scope=region',
              });
            } else {
              regionResolved = tRef;
              targetCodeResolved = tRef;
            }
          }

          const candidate = {
            date: normalizeImportDateString(mapped.date ?? ''),
            name: mapped.name,
            scope,
            brandId: scopeMissingRef && scope === 'brand' ? DUMMY_OID : brandIdResolved,
            region: scope === 'region' && !regionResolved ? 'MISSING' : regionResolved,
            status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
          };

          const parsedRes = createHolidaySchema.safeParse(candidate);
          if (!parsedRes.success) {
            for (const iss of parsedRes.error.issues) {
              rowErrors.push({
                rowNumber,
                field: iss.path.join('.') || 'row',
                code: 'VALIDATION_ERROR',
                message: iss.message,
                originalValue: mapped[String(iss.path[0])],
              });
            }
          } else if (!scopeMissingRef) {
            const scopeNat =
              scope === 'company'
                ? 'company'
                : scope === 'brand'
                  ? `brand:${targetCodeResolved}`
                  : `region:${regionResolved}`;
            naturalKey = `${parsedRes.data.date}:${scopeNat}`;
            if (scope !== 'brand' || brandIdResolved !== DUMMY_OID) {
              const scopeKey = buildHolidayScopeKey(scope, brandIdResolved, regionResolved);
              const existing = dbHolidayByKey.get(`${parsedRes.data.date}:${scopeKey}`);
              if (existing) existingRecordId = existing._id.toString();
            }
            const { brandId: _b, ...restPayload } = parsedRes.data;
            payload = restPayload;
            if (targetCodeResolved) refs.targetCode = targetCodeResolved;
          }

          pushEvalRow(file, dataType, rowNumber, naturalKey, existingRecordId, payload, refs, rowErrors);
        }
      }
    }
  }

  // Stage 3 Deferred Circular Pod <-> Pod Lead Validation (after BOTH Pods & Employees are evaluated)
  for (const podRow of rowsByType.get('pods') ?? []) {
    const leadCode = podRow.refs.podLeadEmployeeCode;
    if (!leadCode) continue;

    const emp = resolveEmployee(leadCode);
    if (!emp) {
      const err: BatchRowErrorSubdoc = {
        fileId: podRow.fileId,
        fileName: podRow.fileName,
        dataType: 'pods',
        rowNumber: podRow.rowNumber,
        field: 'podLeadEmployeeCode',
        code: 'REFERENCE_NOT_FOUND',
        message: `Pod lead employee "${leadCode}" does not exist in DB or batch`,
        originalValue: leadCode,
      };
      podRow.errors.push(err);
      podRow.action = 'invalid';
    } else if (emp.status !== 'active') {
      const err: BatchRowErrorSubdoc = {
        fileId: podRow.fileId,
        fileName: podRow.fileName,
        dataType: 'pods',
        rowNumber: podRow.rowNumber,
        field: 'podLeadEmployeeCode',
        code: 'BUSINESS_RULE',
        message: `Pod lead "${leadCode}" must be active`,
        originalValue: leadCode,
      };
      podRow.errors.push(err);
      podRow.action = 'invalid';
    } else if (emp.podCode !== podRow.naturalKey) {
      const err: BatchRowErrorSubdoc = {
        fileId: podRow.fileId,
        fileName: podRow.fileName,
        dataType: 'pods',
        rowNumber: podRow.rowNumber,
        field: 'podLeadEmployeeCode',
        code: 'BUSINESS_RULE',
        message: `Pod lead "${leadCode}" belongs to pod "${emp.podCode ?? 'unknown'}", not "${podRow.naturalKey}"`,
        originalValue: leadCode,
      };
      podRow.errors.push(err);
      podRow.action = 'invalid';
    }
  }

  // Aggregate metrics per file and overall
  const allRows: EvaluatedBatchRow[] = [];
  const allErrors: BatchRowErrorSubdoc[] = [];

  for (const dt of EVALUATION_ORDER) {
    for (const row of rowsByType.get(dt) ?? []) {
      allRows.push(row);
      const stat = perFileStats.get(row.fileId)!;
      stat.totalRows += 1;
      if (row.action === 'create') {
        stat.validRows += 1;
        stat.willCreate += 1;
      } else if (row.action === 'update') {
        stat.validRows += 1;
        stat.willUpdate += 1;
      } else if (row.action === 'skip_duplicate') {
        stat.duplicateRows += 1;
        stat.errors.push(...row.errors);
      } else {
        stat.invalidRows += 1;
        if (row.errors.some((e) => e.code === 'REFERENCE_NOT_FOUND')) {
          stat.missingReferenceRows += 1;
        }
        stat.errors.push(...row.errors);
      }
      allErrors.push(...row.errors);
    }
  }

  const dependencyGraph = EVALUATION_ORDER.map((dt) => {
    const dtRows = rowsByType.get(dt) ?? [];
    const dtFiles = parsedFilesByType.get(dt) ?? [];
    const validCount = dtRows.filter((r) => r.action === 'create' || r.action === 'update').length;
    const invalidCount = dtRows.length - validCount;
    return {
      dataType: dt,
      fileCount: dtFiles.length,
      rowCount: dtRows.length,
      validCount,
      invalidCount,
      ready: dtRows.length === 0 || invalidCount === 0,
    };
  }).filter((g) => g.fileCount > 0);

  const totals: ImportBatchDoc['totals'] = {
    totalFiles: batch.files.length,
    includedFiles: includedFiles.length,
    totalRows: allRows.length,
    validRows: allRows.filter((r) => r.action === 'create' || r.action === 'update').length,
    invalidRows: allRows.filter((r) => r.action === 'invalid').length,
    duplicateRows: allRows.filter((r) => r.action === 'skip_duplicate').length,
    missingReferenceRows: [...perFileStats.values()].reduce((s, f) => s + f.missingReferenceRows, 0),
    willCreate: allRows.filter((r) => r.action === 'create').length,
    willUpdate: allRows.filter((r) => r.action === 'update').length,
    importedRows: 0,
    skippedRows: 0,
    failedRows: 0,
  };

  const warnings: string[] = [];
  if (totals.missingReferenceRows > 0) {
    warnings.push(`${totals.missingReferenceRows} row(s) have unresolved cross-file or DB references`);
  }
  if (totals.duplicateRows > 0) {
    warnings.push(`${totals.duplicateRows} intra-batch duplicate row(s) detected`);
  }

  return {
    rowsByType,
    allRows,
    allErrors,
    warnings,
    perFileStats,
    totals,
    dependencyGraph,
  };
}

export async function validateBatchImport(
  batchId: string,
  importMode: ImportMode,
  actor: AuthUser,
): Promise<ImportBatchClientDto & { dependencyGraph: BatchEvaluationResult['dependencyGraph'] }> {
  const batch = await ImportBatchModel.findById(batchId);
  if (!batch) throw new AppError('NOT_FOUND', 'Import batch not found');
  assertSameOrg(actor, batch.organizationId);
  if (batch.status === 'completed' || batch.status === 'committing' || batch.status === 'cancelled') {
    throw new AppError('BUSINESS_RULE', `Cannot validate batch in status ${batch.status}`);
  }

  const evalResult = await evaluateBatchFiles(batch.toObject(), importMode);

  for (const file of batch.files) {
    const stat = evalResult.perFileStats.get(file.fileId);
    if (stat) {
      file.totalRows = stat.totalRows;
      file.validRows = stat.validRows;
      file.invalidRows = stat.invalidRows;
      file.duplicateRows = stat.duplicateRows;
      file.missingReferenceRows = stat.missingReferenceRows;
      file.willCreate = stat.willCreate;
      file.willUpdate = stat.willUpdate;
      file.errors = stat.errors.slice(0, 200);
    }
  }

  batch.importMode = importMode;
  batch.status = evalResult.totals.invalidRows + evalResult.totals.duplicateRows === 0 ? 'ready' : 'validated';
  batch.totals = evalResult.totals;
  batch.warnings = evalResult.warnings;
  batch.set('errors', evalResult.allErrors.slice(0, 500));
  batch.progress = {
    stage: batch.status,
    currentStepIndex: 0,
    totalSteps: DEPENDENCY_ORDER_TIERS.length,
    processedRecords: 0,
    totalRecords: evalResult.totals.validRows,
    message:
      batch.status === 'ready'
        ? `All ${evalResult.totals.validRows} row(s) validated across ${evalResult.totals.includedFiles} file(s)`
        : `Validation complete: ${evalResult.totals.validRows} valid, ${evalResult.totals.invalidRows} invalid, ${evalResult.totals.duplicateRows} duplicates`,
  };
  batch.summary = {
    ...batch.summary,
    dependencyGraph: evalResult.dependencyGraph,
  };
  await batch.save();

  return {
    ...toImportBatchDto(batch.toObject()),
    dependencyGraph: evalResult.dependencyGraph,
  };
}

export async function getBatchPreview(
  batchId: string,
  options: { page?: number; limit?: number; filter?: 'all' | 'valid' | 'invalid' | 'duplicate' | 'updates'; dataType?: ImportDataType },
  actor: AuthUser,
) {
  const batch = await ImportBatchModel.findById(batchId).lean();
  if (!batch) throw new AppError('NOT_FOUND', 'Import batch not found');
  assertSameOrg(actor, batch.organizationId);

  const mode = (batch.importMode ?? 'create_only') as ImportMode;
  const evalResult = await evaluateBatchFiles(batch, mode);

  const filter = options.filter ?? 'all';
  const filtered = evalResult.allRows.filter((r) => {
    if (options.dataType && r.dataType !== options.dataType) return false;
    if (filter === 'valid') return r.action === 'create' || r.action === 'update';
    if (filter === 'invalid') return r.action === 'invalid';
    if (filter === 'duplicate') return r.action === 'skip_duplicate';
    if (filter === 'updates') return r.action === 'update';
    return true;
  });

  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(200, Math.max(1, options.limit ?? 30));
  const start = (page - 1) * limit;
  const items = filtered.slice(start, start + limit).map((r) => ({
    fileId: r.fileId,
    fileName: r.fileName,
    dataType: r.dataType,
    rowNumber: r.rowNumber,
    naturalKey: r.naturalKey,
    action: r.action,
    errors: r.errors,
  }));

  return {
    batch: toImportBatchDto(batch),
    totals: evalResult.totals,
    dependencyGraph: evalResult.dependencyGraph,
    warnings: evalResult.warnings,
    errors: evalResult.allErrors.slice(0, 200),
    rows: items,
    pagination: {
      page,
      limit,
      total: filtered.length,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    },
  };
}

export async function generateBatchErrorReportCsv(batchId: string, actor: AuthUser) {
  const batch = await ImportBatchModel.findById(batchId).lean();
  if (!batch) throw new AppError('NOT_FOUND', 'Import batch not found');
  assertSameOrg(actor, batch.organizationId);

  const mode = (batch.importMode ?? 'create_only') as ImportMode;
  let errors: BatchRowErrorSubdoc[] = batch.errors ?? [];

  if (batch.files.every((f) => f.tempFilePath && fs.existsSync(f.tempFilePath))) {
    try {
      const evalResult = await evaluateBatchFiles(batch, mode);
      errors = evalResult.allErrors;
    } catch {
      // Fallback to stored batch.errors if mappings are incomplete
    }
  }

  const headers = [
    'FileName',
    'DataType',
    'RowNumber',
    'Field',
    'ErrorCode',
    'Message',
    'OriginalValue',
    'SuggestedCorrection',
  ];
  const rows = errors.map((e) => [
    e.fileName ?? '',
    e.dataType ?? '',
    String(e.rowNumber),
    e.field,
    e.code,
    e.message,
    e.originalValue ?? '',
    e.suggestedCorrection ?? '',
  ]);

  return {
    fileName: `batch-errors-${batch.batchId}.csv`,
    csv: buildSafeCsvString(headers, rows),
  };
}

export async function commitBatchImport(
  batchId: string,
  input: { importMode: ImportMode; importValidOnly: boolean; confirmed: boolean; idempotencyKey?: string },
  actor: AuthUser,
  requestId?: string,
): Promise<ImportBatchClientDto> {
  if (!input.confirmed) {
    throw new AppError('VALIDATION_ERROR', 'Explicit confirmation (confirmed=true) is required before committing');
  }

  const orgScope = orgFilter(actor.organizationId ? { organizationId: actor.organizationId } : undefined);

  if (input.idempotencyKey) {
    const existingByKey = await ImportBatchModel.findOne({
      ...orgScope,
      idempotencyKey: input.idempotencyKey,
    }).lean();
    if (
      existingByKey &&
      (existingByKey.status === 'completed' || existingByKey.status === 'partially_completed')
    ) {
      return toImportBatchDto(existingByKey);
    }
  }

  const batchDoc = await ImportBatchModel.findById(batchId);
  if (!batchDoc) throw new AppError('NOT_FOUND', 'Import batch not found');
  assertSameOrg(actor, batchDoc.organizationId);

  if (batchDoc.status === 'completed' || batchDoc.status === 'partially_completed') {
    return toImportBatchDto(batchDoc.toObject());
  }
  if (batchDoc.status === 'committing') {
    throw new AppError('IMPORT_COMMIT_FAILED', 'Batch commit is already in progress');
  }
  if (batchDoc.status === 'cancelled') {
    throw new AppError('IMPORT_COMMIT_FAILED', 'Cannot commit a cancelled import batch');
  }

  const evalResult = await evaluateBatchFiles(batchDoc.toObject(), input.importMode);
  const badRowCount = evalResult.totals.invalidRows + evalResult.totals.duplicateRows;

  if (!input.importValidOnly && badRowCount > 0) {
    batchDoc.importMode = input.importMode;
    batchDoc.status = 'validated';
    batchDoc.totals = evalResult.totals;
    batchDoc.set('errors', evalResult.allErrors.slice(0, 500));
    await batchDoc.save();
    throw new AppError(
      'IMPORT_VALIDATION_FAILED',
      `Batch import aborted: ${badRowCount} invalid or duplicate row(s) detected across files`,
      evalResult.allErrors.slice(0, 25).map((e) => ({
        field: `${e.fileName ?? ''}:row:${e.rowNumber}:${e.field}`,
        message: e.message,
        code: e.code,
      })),
    );
  }

  const rowsToCommit = evalResult.allRows.filter((r) => r.action === 'create' || r.action === 'update');
  if (rowsToCommit.length === 0) {
    throw new AppError('IMPORT_VALIDATION_FAILED', 'No valid rows available to import');
  }

  if (rowsToCommit.length > TRANSACTION_ROW_LIMIT) {
    throw new AppError(
      'BUSINESS_RULE',
      `Batch contains ${rowsToCommit.length} valid rows which exceeds single-transaction safety limit (${TRANSACTION_ROW_LIMIT}). Split into smaller batches.`,
    );
  }

  // Atomic state lock to prevent concurrent commit race
  const locked = await ImportBatchModel.findOneAndUpdate(
    { _id: batchDoc._id, status: { $nin: ['committing', 'completed', 'partially_completed', 'cancelled'] } },
    {
      $set: {
        status: 'committing',
        importMode: input.importMode,
        ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
        progress: {
          stage: 'committing',
          currentStepIndex: 1,
          totalSteps: DEPENDENCY_ORDER_TIERS.length,
          processedRecords: 0,
          totalRecords: rowsToCommit.length,
          message: 'Executing transactional workspace import in dependency order...',
        },
      },
    },
    { new: true },
  );

  if (!locked) {
    const latest = await ImportBatchModel.findById(batchId).lean();
    if (latest && (latest.status === 'completed' || latest.status === 'partially_completed')) {
      return toImportBatchDto(latest);
    }
    throw new AppError('IMPORT_COMMIT_FAILED', 'Batch commit is already executing or already finalized');
  }

  const batchOrgId = locked.organizationId ?? null;
  const batchOrgFilter = orgFilter(batchOrgId ? { organizationId: batchOrgId.toString() } : undefined);

  const perFileImported = new Map<string, number>();
  const entityCounts: Record<string, number> = {};
  const affectedEmployees = new Set<string>();
  const affectedBrandProcesses = new Set<string>();
  const affectedDates = new Set<string>();
  let totalImported = 0;

  const bumpFileCount = (fileId: string, dt: ImportDataType) => {
    totalImported += 1;
    perFileImported.set(fileId, (perFileImported.get(fileId) ?? 0) + 1);
    entityCounts[dt] = (entityCounts[dt] ?? 0) + 1;
  };

  try {
    await withTransaction(async (session: ClientSession) => {
      // Load baseline org lookups inside transaction session
      const [dbPods, dbEmps, dbBrands, dbProcs, dbBps] = await Promise.all([
        PodModel.find(batchOrgFilter).session(session).lean(),
        EmployeeModel.find(batchOrgFilter).session(session).lean(),
        BrandModel.find(batchOrgFilter).session(session).lean(),
        ProcessModel.find(batchOrgFilter).session(session).lean(),
        BrandProcessModel.find(batchOrgFilter).session(session).lean(),
      ]);

      const podIdByCode = new Map(dbPods.map((p) => [p.code.toUpperCase(), p._id.toString()]));
      const empIdByCode = new Map(dbEmps.map((e) => [e.employeeCode.toUpperCase(), e._id.toString()]));
      const empPodByCode = new Map(
        dbEmps.map((e) => [
          e.employeeCode.toUpperCase(),
          { id: e._id.toString(), podId: e.podId.toString(), status: e.status },
        ]),
      );
      const brandIdByCode = new Map(dbBrands.map((b) => [b.code.toUpperCase(), b._id.toString()]));
      const brandById = new Map(dbBrands.map((b) => [b._id.toString(), b]));
      const procIdByCode = new Map(dbProcs.map((p) => [p.code.toUpperCase(), p._id.toString()]));
      const procById = new Map(dbProcs.map((p) => [p._id.toString(), p]));
      const bpInfoByCode = new Map<
        string,
        { id: string; brandId: string; processId: string }
      >();

      for (const bp of dbBps) {
        const info = {
          id: bp._id.toString(),
          brandId: bp.brandId.toString(),
          processId: bp.processId.toString(),
        };
        if (bp.code) bpInfoByCode.set(bp.code.toUpperCase(), info);
        const b = brandById.get(info.brandId);
        const p = procById.get(info.processId);
        if (b && p) {
          bpInfoByCode.set(`${b.code}-${p.code}`.toUpperCase(), info);
          bpInfoByCode.set(`${b.code}:${p.code}`.toUpperCase(), info);
        }
      }

      const validRowsFor = (dt: ImportDataType) =>
        (evalResult.rowsByType.get(dt) ?? []).filter(
          (r) => r.action === 'create' || r.action === 'update',
        );

      // Step 1: Pods (base records, defer podLeadEmployeeId to Step 3)
      for (const row of validRowsFor('pods')) {
        if (row.existingRecordId) {
          await PodModel.updateOne({ _id: row.existingRecordId }, { $set: row.payload }, { session });
          podIdByCode.set(row.naturalKey, row.existingRecordId);
        } else {
          const [created] = await PodModel.create(
            [{ ...row.payload, organizationId: batchOrgId }],
            { session },
          );
          podIdByCode.set(row.naturalKey, created._id.toString());
        }
        bumpFileCount(row.fileId, 'pods');
      }
      assertNotHookedToFail('pods_base');

      // Step 2: Employees (resolve podId from Step 1 + DB)
      for (const row of validRowsFor('employees')) {
        const podId = podIdByCode.get(row.refs.podCode!);
        if (!podId) {
          throw new AppError('IMPORT_COMMIT_FAILED', `Pod "${row.refs.podCode}" could not be resolved`);
        }
        const empFields = { ...row.payload, podId: new Types.ObjectId(podId) };
        let finalEmpId = row.existingRecordId;
        if (row.existingRecordId) {
          await EmployeeModel.updateOne({ _id: row.existingRecordId }, { $set: empFields }, { session });
        } else {
          const [created] = await EmployeeModel.create(
            [{ ...empFields, organizationId: batchOrgId }],
            { session },
          );
          finalEmpId = created._id.toString();
        }
        empIdByCode.set(row.naturalKey, finalEmpId!);
        empPodByCode.set(row.naturalKey, {
          id: finalEmpId!,
          podId,
          status: (row.payload.status as 'active' | 'inactive') ?? 'active',
        });
        affectedEmployees.add(finalEmpId!);
        bumpFileCount(row.fileId, 'employees');
      }
      assertNotHookedToFail('employees');

      // Step 3: Resolve deferred circular Pod Lead references
      for (const row of validRowsFor('pods')) {
        const leadCode = row.refs.podLeadEmployeeCode;
        if (!leadCode) continue;
        const podId = podIdByCode.get(row.naturalKey);
        const leadInfo = empPodByCode.get(leadCode);
        if (!podId || !leadInfo || leadInfo.status !== 'active' || leadInfo.podId !== podId) {
          throw new AppError(
            'IMPORT_COMMIT_FAILED',
            `Deferred pod-lead resolution failed for pod ${row.naturalKey} and lead ${leadCode}`,
          );
        }
        await PodModel.updateOne(
          { _id: podId },
          { $set: { podLeadEmployeeId: new Types.ObjectId(leadInfo.id) } },
          { session },
        );
      }
      assertNotHookedToFail('pods_lead');

      // Step 4: Brands
      for (const row of validRowsFor('brands')) {
        if (row.existingRecordId) {
          await BrandModel.updateOne({ _id: row.existingRecordId }, { $set: row.payload }, { session });
          brandIdByCode.set(row.naturalKey, row.existingRecordId);
        } else {
          const [created] = await BrandModel.create(
            [{ ...row.payload, organizationId: batchOrgId }],
            { session },
          );
          brandIdByCode.set(row.naturalKey, created._id.toString());
        }
        bumpFileCount(row.fileId, 'brands');
      }
      assertNotHookedToFail('brands');

      // Step 5: Processes
      for (const row of validRowsFor('processes')) {
        if (row.existingRecordId) {
          await ProcessModel.updateOne({ _id: row.existingRecordId }, { $set: row.payload }, { session });
          procIdByCode.set(row.naturalKey, row.existingRecordId);
        } else {
          const [created] = await ProcessModel.create(
            [{ ...row.payload, organizationId: batchOrgId }],
            { session },
          );
          procIdByCode.set(row.naturalKey, created._id.toString());
        }
        bumpFileCount(row.fileId, 'processes');
      }
      assertNotHookedToFail('processes');

      // Step 6: Brand-Processes
      for (const row of validRowsFor('brand_processes')) {
        const brandId = brandIdByCode.get(row.refs.brandCode!);
        const processId = procIdByCode.get(row.refs.processCode!);
        if (!brandId || !processId) {
          throw new AppError(
            'IMPORT_COMMIT_FAILED',
            `Could not resolve Brand/Process (${row.refs.brandCode}/${row.refs.processCode})`,
          );
        }
        const bpFields = {
          ...row.payload,
          brandId: new Types.ObjectId(brandId),
          processId: new Types.ObjectId(processId),
        };
        let bpId = row.existingRecordId;
        if (row.existingRecordId) {
          await BrandProcessModel.updateOne({ _id: row.existingRecordId }, { $set: bpFields }, { session });
        } else {
          const [created] = await BrandProcessModel.create(
            [{ ...bpFields, organizationId: batchOrgId }],
            { session },
          );
          bpId = created._id.toString();
        }
        const info = { id: bpId!, brandId, processId };
        bpInfoByCode.set(String(row.payload.code).toUpperCase(), info);
        bpInfoByCode.set(`${row.refs.brandCode}-${row.refs.processCode}`.toUpperCase(), info);
        bpInfoByCode.set(`${row.refs.brandCode}:${row.refs.processCode}`.toUpperCase(), info);
        affectedBrandProcesses.add(bpId!);
        bumpFileCount(row.fileId, 'brand_processes');
      }
      assertNotHookedToFail('brand_processes');

      // Step 7: Assignments
      for (const row of validRowsFor('assignments')) {
        const empId = empIdByCode.get(row.refs.employeeCode!);
        const bpInfo = bpInfoByCode.get(row.refs.brandProcessCode!.toUpperCase());
        if (!empId || !bpInfo) {
          throw new AppError(
            'IMPORT_COMMIT_FAILED',
            `Assignment reference failed (${row.refs.employeeCode} -> ${row.refs.brandProcessCode})`,
          );
        }
        const asgFields = {
          ...row.payload,
          employeeId: new Types.ObjectId(empId),
          brandProcessId: new Types.ObjectId(bpInfo.id),
          brandId: new Types.ObjectId(bpInfo.brandId),
          processId: new Types.ObjectId(bpInfo.processId),
        };
        if (row.existingRecordId) {
          await AssignmentModel.updateOne({ _id: row.existingRecordId }, { $set: asgFields }, { session });
        } else {
          await AssignmentModel.create([{ ...asgFields, organizationId: batchOrgId }], { session });
        }
        affectedEmployees.add(empId);
        affectedBrandProcesses.add(bpInfo.id);
        bumpFileCount(row.fileId, 'assignments');
      }
      assertNotHookedToFail('assignments');

      // Step 8: Working Rules
      for (const row of validRowsFor('working_rules')) {
        const scope = String(row.payload.scope) as 'company' | 'brand' | 'brand_process';
        let brandId: string | null = null;
        let brandProcessId: string | null = null;
        if (scope === 'brand') {
          brandId = brandIdByCode.get(row.refs.targetCode!) ?? null;
          if (!brandId) throw new AppError('IMPORT_COMMIT_FAILED', `Working rule Brand "${row.refs.targetCode}" missing`);
        } else if (scope === 'brand_process') {
          const bpInfo = bpInfoByCode.get(row.refs.targetCode!.toUpperCase());
          brandProcessId = bpInfo?.id ?? null;
          if (!brandProcessId) {
            throw new AppError('IMPORT_COMMIT_FAILED', `Working rule BrandProcess "${row.refs.targetCode}" missing`);
          }
        }
        const scopeKey = buildWorkingRuleScopeKey(scope, brandId, brandProcessId);
        const ruleFields = {
          ...row.payload,
          brandId: brandId ? new Types.ObjectId(brandId) : null,
          brandProcessId: brandProcessId ? new Types.ObjectId(brandProcessId) : null,
          scopeKey,
        };
        if (row.existingRecordId) {
          await WorkingRuleModel.updateOne({ _id: row.existingRecordId }, { $set: ruleFields }, { session });
        } else {
          await WorkingRuleModel.create([{ ...ruleFields, organizationId: batchOrgId }], { session });
        }
        if (brandProcessId) affectedBrandProcesses.add(brandProcessId);
        bumpFileCount(row.fileId, 'working_rules');
      }
      assertNotHookedToFail('working_rules');

      // Step 9: Availability
      for (const row of validRowsFor('availability')) {
        const empId = empIdByCode.get(row.refs.employeeCode!);
        if (!empId) {
          throw new AppError('IMPORT_COMMIT_FAILED', `Availability Employee "${row.refs.employeeCode}" missing`);
        }
        const avFields = {
          ...row.payload,
          employeeId: new Types.ObjectId(empId),
          decidedBy: row.payload.status !== 'pending' ? new Types.ObjectId(actor.id) : null,
          decidedAt: row.payload.status !== 'pending' ? new Date() : null,
        };
        if (row.existingRecordId) {
          await AvailabilityModel.updateOne({ _id: row.existingRecordId }, { $set: avFields }, { session });
        } else {
          await AvailabilityModel.create([{ ...avFields, organizationId: batchOrgId }], { session });
        }
        affectedEmployees.add(empId);
        bumpFileCount(row.fileId, 'availability');
      }
      assertNotHookedToFail('availability');

      // Step 10: Leaves
      for (const row of validRowsFor('leaves')) {
        const empId = empIdByCode.get(row.refs.employeeCode!);
        if (!empId) {
          throw new AppError('IMPORT_COMMIT_FAILED', `Leave Employee "${row.refs.employeeCode}" missing`);
        }
        const lvFields = {
          ...row.payload,
          employeeId: new Types.ObjectId(empId),
          decidedBy: row.payload.status !== 'pending' ? new Types.ObjectId(actor.id) : null,
          decidedAt: row.payload.status !== 'pending' ? new Date() : null,
        };
        if (row.existingRecordId) {
          await LeaveModel.updateOne({ _id: row.existingRecordId }, { $set: lvFields }, { session });
        } else {
          await LeaveModel.create([{ ...lvFields, organizationId: batchOrgId }], { session });
        }
        affectedEmployees.add(empId);
        affectedDates.add(String(row.payload.startDate));
        bumpFileCount(row.fileId, 'leaves');
      }
      assertNotHookedToFail('leaves');

      // Step 11: Holidays
      for (const row of validRowsFor('holidays')) {
        const scope = String(row.payload.scope) as 'company' | 'brand' | 'region';
        let brandId: string | null = null;
        let region: string | null = null;
        if (scope === 'brand') {
          brandId = brandIdByCode.get(row.refs.targetCode!) ?? null;
          if (!brandId) throw new AppError('IMPORT_COMMIT_FAILED', `Holiday Brand "${row.refs.targetCode}" missing`);
        } else if (scope === 'region') {
          region = (row.payload.region as string) ?? null;
        }
        const scopeKey = buildHolidayScopeKey(scope, brandId, region);
        const hFields = {
          ...row.payload,
          brandId: brandId ? new Types.ObjectId(brandId) : null,
          scopeKey,
        };
        if (row.existingRecordId) {
          await HolidayModel.updateOne({ _id: row.existingRecordId }, { $set: hFields }, { session });
        } else {
          await HolidayModel.create([{ ...hFields, organizationId: batchOrgId }], { session });
        }
        affectedDates.add(String(row.payload.date));
        bumpFileCount(row.fileId, 'holidays');
      }
      assertNotHookedToFail('holidays');

      // Single combined revision bump, roster impact revalidation/stale mark & audit log
      const rev = await bumpMasterDataRevision(session, batchOrgId);
      const impactSummary = await handleMasterDataChangeImpact({
        organizationId: batchOrgId,
        affectedEmployeeIds: [...affectedEmployees],
        affectedBrandProcessIds: [...affectedBrandProcesses],
        affectedDates: [...affectedDates],
        reason: `BATCH_IMPORT:${locked.batchId}`,
        masterDataRevision: rev,
        session,
      });

      await recordAuditEvent(
        {
          actor,
          action: 'IMPORT_BATCH_COMMIT',
          entityType: 'importBatch',
          entityId: locked._id.toString(),
          requestId: requestId ?? 'batch-commit',
          summary: `Committed batch ${locked.batchId}: ${totalImported} record(s) across ${Object.keys(entityCounts).length} dataset(s) (${input.importMode})`,
          metadata: {
            batchId: locked.batchId,
            importMode: input.importMode,
            importedRows: totalImported,
            skippedRows: badRowCount,
            entityCounts,
            masterDataRevision: rev,
            revalidatedRosters: impactSummary.affectedRosters.filter((r) => r.actionTaken === 'revalidated').length,
            markedStaleRosters: impactSummary.affectedRosters.filter((r) => r.actionTaken === 'marked_stale').length,
          },
        },
        session,
      );
    });
  } catch (err) {
    // Transaction was cleanly rolled back by MongoDB; persist rollback state outside tx
    const errMsg = err instanceof Error ? err.message : 'Transaction rolled back';
    locked.status = 'failed';
    locked.progress = {
      stage: 'failed',
      currentStepIndex: 0,
      totalSteps: DEPENDENCY_ORDER_TIERS.length,
      processedRecords: 0,
      totalRecords: rowsToCommit.length,
      message: `Transaction rolled back safely: ${errMsg}`,
    };
    locked.totals = {
      ...evalResult.totals,
      importedRows: 0,
      skippedRows: 0,
      failedRows: rowsToCommit.length,
    };
    locked.summary = {
      ...locked.summary,
      rolledBack: true,
      rollbackReason: errMsg,
    };
    await locked.save();

    await recordAuditEvent({
      actor,
      action: 'IMPORT_BATCH_ROLLBACK',
      entityType: 'importBatch',
      entityId: locked._id.toString(),
      requestId: requestId ?? 'batch-rollback',
      summary: `Rolled back batch ${locked.batchId}: ${errMsg}`,
      metadata: { batchId: locked.batchId, reason: errMsg },
    });

    if (err instanceof AppError) throw err;
    throw new AppError('IMPORT_COMMIT_FAILED', `Batch import failed and rolled back: ${errMsg}`);
  }

  // Finalize batch doc and clean up temp files after confirmed commit
  for (const file of locked.files) {
    const stat = evalResult.perFileStats.get(file.fileId);
    const impCount = perFileImported.get(file.fileId) ?? 0;
    file.importedRows = impCount;
    file.skippedRows = (stat?.invalidRows ?? 0) + (stat?.duplicateRows ?? 0);
    file.failedRows = 0;
    file.totalRows = stat?.totalRows ?? file.totalRows;
    file.validRows = stat?.validRows ?? file.validRows;
    file.invalidRows = stat?.invalidRows ?? file.invalidRows;
    file.duplicateRows = stat?.duplicateRows ?? file.duplicateRows;
    file.missingReferenceRows = stat?.missingReferenceRows ?? file.missingReferenceRows;
    file.willCreate = stat?.willCreate ?? file.willCreate;
    file.willUpdate = stat?.willUpdate ?? file.willUpdate;
    file.errors = stat?.errors.slice(0, 200) ?? [];
    cleanupTempFile(file.tempFilePath);
    file.tempFilePath = null;
  }

  locked.status = badRowCount > 0 ? 'partially_completed' : 'completed';
  locked.completedAt = new Date();
  locked.totals = {
    ...evalResult.totals,
    importedRows: totalImported,
    skippedRows: badRowCount,
    failedRows: 0,
  };
  locked.progress = {
    stage: locked.status,
    currentStepIndex: DEPENDENCY_ORDER_TIERS.length,
    totalSteps: DEPENDENCY_ORDER_TIERS.length,
    processedRecords: totalImported,
    totalRecords: rowsToCommit.length,
    message: `Imported ${totalImported} record(s) across ${Object.keys(entityCounts).length} dataset(s)`,
  };
  locked.set('errors', evalResult.allErrors.slice(0, 500));
  locked.summary = {
    ...locked.summary,
    entityCounts,
    affectedEmployeesCount: affectedEmployees.size,
    affectedBrandProcessesCount: affectedBrandProcesses.size,
    atomicTransaction: true,
    rolledBack: false,
  };
  await locked.save();

  return toImportBatchDto(locked.toObject());
}

export async function listBatchImports(actor: AuthUser, page = 1, limit = 20) {
  const filter = orgFilter(actor);
  const [items, total] = await Promise.all([
    ImportBatchModel.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ImportBatchModel.countDocuments(filter),
  ]);
  return {
    items: items.map(toImportBatchDto),
    total,
  };
}

export async function getBatchStatus(batchId: string, actor: AuthUser): Promise<ImportBatchClientDto> {
  const batch = await ImportBatchModel.findById(batchId).lean();
  if (!batch) throw new AppError('NOT_FOUND', 'Import batch not found');
  assertSameOrg(actor, batch.organizationId);
  return toImportBatchDto(batch);
}

export async function cancelBatchImport(batchId: string, actor: AuthUser): Promise<ImportBatchClientDto> {
  const batch = await ImportBatchModel.findById(batchId);
  if (!batch) throw new AppError('NOT_FOUND', 'Import batch not found');
  assertSameOrg(actor, batch.organizationId);
  if (batch.status === 'completed' || batch.status === 'committing') {
    throw new AppError('BUSINESS_RULE', `Batch in status ${batch.status} cannot be cancelled`);
  }

  cleanupBatchFiles(batch.files);
  for (const file of batch.files) {
    file.tempFilePath = null;
  }
  batch.status = 'cancelled';
  batch.progress = {
    ...batch.progress,
    stage: 'cancelled',
    message: 'Batch cancelled and temporary files cleaned up',
  };
  await batch.save();
  return toImportBatchDto(batch.toObject());
}
