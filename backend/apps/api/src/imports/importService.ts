import {
  AppError,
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
  ImportDataType,
  ImportJobDto,
  ImportMode,
  ImportRowErrorDto,
  isValidBusinessDate,
  objectIdSchema,
} from '@datastraw/contracts';
import { createHash, randomUUID } from 'crypto';
import ExcelJS from 'exceljs';
import fs from 'fs';
import JSZip from 'jszip';
import { Types } from 'mongoose';
import { withTransaction } from '../config/db';
import { AuthUser, assertSameOrg, orgFilter, orgObjectId } from '../middleware/auth';
import {
  AssignmentModel,
  AvailabilityModel,
  BrandModel,
  BrandProcessModel,
  EmployeeModel,
  HolidayModel,
  ImportJobDoc,
  ImportJobModel,
  LeaveModel,
  PodModel,
  ProcessModel,
  WorkingRuleModel,
} from '../models';
import { recordAuditEvent } from '../services/auditService';
import { handleMasterDataChangeImpact } from '../services/impactService';
import { checkAssignmentOverlap, rangesOverlap } from '../services/masterDataService';
import { buildHolidayScopeKey, buildWorkingRuleScopeKey } from '../services/rulesService';
import { bumpMasterDataRevision } from '../services/settingsService';
import { AmbiguousColumnMatch, analyzeColumnMapping, IMPORT_SPECS } from './importDefinitions';
import { buildSafeCsvString, parseSpreadsheetFile, verifyFileMagicAndType } from './importParser';

const TRANSACTION_BATCH_LIMIT = 500;

export function cleanupTempFile(filePath?: string | null): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Best-effort cleanup
  }
}

function toImportJobDto(doc: ImportJobDoc): ImportJobDto {
  return {
    id: doc._id.toString(),
    importJobId: doc.importJobId,
    dataType: doc.dataType,
    originalFileName: doc.originalFileName,
    fileType: doc.fileType,
    fileSize: doc.fileSize,
    uploadedBy: doc.uploadedBy.toString(),
    status: doc.status,
    sheetName: doc.sheetName ?? null,
    detectedHeaders: doc.detectedHeaders,
    columnMapping: doc.columnMapping,
    importMode: doc.importMode ?? null,
    totalRows: doc.totalRows,
    validRows: doc.validRows,
    invalidRows: doc.invalidRows,
    duplicateRows: doc.duplicateRows,
    skippedRows: doc.skippedRows,
    importedRows: doc.importedRows,
    failedRows: doc.failedRows,
    errors: doc.errors,
    warnings: doc.warnings,
    summary: doc.summary,
    createdAt: doc.createdAt.toISOString(),
    completedAt: doc.completedAt ? doc.completedAt.toISOString() : null,
  };
}

export async function generateImportTemplate(
  dataType: ImportDataType,
  format: 'csv' | 'xlsx',
): Promise<{ content: Buffer | string; fileName: string; contentType: string }> {
  const spec = IMPORT_SPECS[dataType];
  if (!spec) throw new AppError('NOT_FOUND', `Unknown import data type: ${dataType}`);

  const headers = spec.fields.map((f) => f.field);
  const rows = spec.exampleRows.map((row) => headers.map((h) => row[h] ?? ''));

  if (format === 'csv') {
    const csv = buildSafeCsvString(headers, rows);
    return {
      content: csv,
      fileName: `datastraw_${dataType}_template.csv`,
      contentType: 'text/csv; charset=utf-8',
    };
  }

  const wb = new ExcelJS.Workbook();
  const dataSheet = wb.addWorksheet('data');
  dataSheet.addRow(headers);
  dataSheet.getRow(1).font = { bold: true };
  for (const r of rows) {
    dataSheet.addRow(r);
  }

  const guideSheet = wb.addWorksheet('instructions');
  guideSheet.addRow(['Field', 'Required', 'Description', 'Example']);
  guideSheet.getRow(1).font = { bold: true };
  for (const f of spec.fields) {
    guideSheet.addRow([f.field, f.required ? 'YES' : 'NO', f.description, f.example]);
  }
  guideSheet.addRow([]);
  guideSheet.addRow(['Dependency Order', String(spec.dependencyOrder), 'Natural Key', spec.naturalKeyDescription]);

  const buffer = await wb.xlsx.writeBuffer();
  return {
    content: Buffer.from(buffer),
    fileName: `datastraw_${dataType}_template.xlsx`,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
}

const ORDERED_CSV_TEMPLATE_FILES: Array<{ dataType: ImportDataType; fileName: string }> = [
  { dataType: 'pods', fileName: '01_pods.csv' },
  { dataType: 'employees', fileName: '02_employees.csv' },
  { dataType: 'brands', fileName: '03_brands.csv' },
  { dataType: 'processes', fileName: '04_processes.csv' },
  { dataType: 'brand_processes', fileName: '05_brand_processes.csv' },
  { dataType: 'assignments', fileName: '06_assignments.csv' },
  { dataType: 'working_rules', fileName: '07_working_rules.csv' },
  { dataType: 'availability', fileName: '08_availability.csv' },
  { dataType: 'leaves', fileName: '09_leaves.csv' },
  { dataType: 'holidays', fileName: '10_holidays.csv' },
];

export async function generateAllImportTemplatesZip(): Promise<{
  content: Buffer;
  fileName: string;
  contentType: string;
}> {
  const zip = new JSZip();
  for (const item of ORDERED_CSV_TEMPLATE_FILES) {
    const csvTpl = await generateImportTemplate(item.dataType, 'csv');
    zip.file(item.fileName, String(csvTpl.content));
  }
  const content = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return {
    content,
    fileName: 'datastraw_all_csv_templates.zip',
    contentType: 'application/zip',
  };
}

export async function createImportUpload(
  params: {
    filePath: string;
    originalFileName: string;
    fileSize: number;
    dataType: ImportDataType;
    sheetName?: string;
  },
  actor: AuthUser,
  requestId: string,
): Promise<{
  job: ImportJobDto;
  availableSheets: string[];
  suggestedMapping: Record<string, string>;
  ambiguousFields: AmbiguousColumnMatch[];
}> {
  try {
    const fileType = verifyFileMagicAndType(params.filePath, params.originalFileName);
    const parsed = await parseSpreadsheetFile(params.filePath, fileType, params.sheetName);

    const fileBytes = fs.readFileSync(params.filePath);
    const fileSha256 = createHash('sha256').update(fileBytes).digest('hex');
    const { mapping: suggestedMapping, ambiguousFields } = analyzeColumnMapping(params.dataType, parsed.headers);

    const orgId = orgObjectId(actor);
    const [job] = await ImportJobModel.create([
      {
        organizationId: orgId,
        importJobId: `IMP-${randomUUID().slice(0, 12).toUpperCase()}`,
        dataType: params.dataType,
        originalFileName: params.originalFileName,
        fileType,
        fileSize: params.fileSize,
        uploadedBy: new Types.ObjectId(actor.id),
        status: 'parsed',
        sheetName: parsed.sheetName,
        tempFilePath: params.filePath,
        fileSha256,
        detectedHeaders: parsed.headers,
        columnMapping: suggestedMapping,
        totalRows: parsed.rows.length,
        summary: {
          availableSheets: parsed.availableSheets,
          dependencyOrder: IMPORT_SPECS[params.dataType].dependencyOrder,
          ambiguousFields,
        },
      },
    ]);

    await recordAuditEvent({
      actor,
      action: 'IMPORT_UPLOAD',
      entityType: 'importJob',
      entityId: job._id.toString(),
      requestId,
      summary: `Uploaded ${params.dataType} import file (${fileType}, ${parsed.rows.length} rows)`,
      metadata: { importJobId: job.importJobId, dataType: params.dataType, totalRows: parsed.rows.length },
    });

    return {
      job: toImportJobDto(job.toObject()),
      availableSheets: parsed.availableSheets,
      suggestedMapping,
      ambiguousFields,
    };
  } catch (err) {
    cleanupTempFile(params.filePath);
    throw err;
  }
}

export async function mapImportColumns(
  jobId: string,
  input: { columnMapping: Record<string, string>; sheetName?: string },
  actor?: AuthUser,
) {
  const job = await ImportJobModel.findById(jobId).select('+tempFilePath');
  if (!job) throw new AppError('NOT_FOUND', 'Import job not found');
  if (actor) assertSameOrg(actor, job.organizationId);
  if (job.status === 'completed' || job.status === 'cancelled') {
    throw new AppError('BUSINESS_RULE', `Cannot map columns for import job in status ${job.status}`);
  }

  const spec = IMPORT_SPECS[job.dataType];
  let headers = job.detectedHeaders;
  let totalRows = job.totalRows;

  if (input.sheetName && job.fileType === 'xlsx' && job.tempFilePath) {
    const parsed = await parseSpreadsheetFile(job.tempFilePath, 'xlsx', input.sheetName);
    headers = parsed.headers;
    totalRows = parsed.rows.length;
    job.sheetName = parsed.sheetName;
    job.detectedHeaders = headers;
    job.totalRows = totalRows;
  }

  // Accept { targetField: sourceHeader } mapping and verify headers
  const knownFields = new Set(spec.fields.map((f) => f.field));
  const detectedSet = new Set(headers);
  const cleanedMapping: Record<string, string> = {};
  const unsupportedColumns: string[] = [];
  const mappingErrors: Array<{ field: string; message: string }> = [];

  for (const [key, val] of Object.entries(input.columnMapping)) {
    if (knownFields.has(key)) {
      if (val && !detectedSet.has(val)) {
        mappingErrors.push({ field: key, message: `Source column "${val}" not found in file headers` });
      } else if (val) {
        cleanedMapping[key] = val;
      }
    } else if (knownFields.has(val) && detectedSet.has(key)) {
      cleanedMapping[val] = key;
    } else {
      unsupportedColumns.push(key);
    }
  }

  const analysis = analyzeColumnMapping(job.dataType, headers);
  const unresolvedAmbiguities = analysis.ambiguousFields.filter((a) => !cleanedMapping[a.field]);
  const unresolvedAmbiguityFields = new Set(unresolvedAmbiguities.map((a) => a.field));

  const missingRequiredFields = spec.fields
    .filter((f) => f.required && !cleanedMapping[f.field])
    .map((f) => f.field);

  for (const amb of unresolvedAmbiguities) {
    mappingErrors.push({ field: amb.field, message: amb.message });
  }
  for (const missing of missingRequiredFields) {
    if (!unresolvedAmbiguityFields.has(missing)) {
      mappingErrors.push({ field: missing, message: `Required field "${missing}" must be mapped` });
    }
  }

  job.columnMapping = cleanedMapping;
  job.summary = {
    ...job.summary,
    ambiguousFields: unresolvedAmbiguities,
  };
  await job.save();

  return {
    job: toImportJobDto(job.toObject()),
    detectedHeaders: headers,
    suggestedMappings: analysis.mapping,
    ambiguousFields: unresolvedAmbiguities,
    missingRequiredFields,
    unsupportedColumns,
    validationErrors: mappingErrors,
  };
}

interface ValidatedRow {
  rowNumber: number;
  naturalKey: string;
  action: 'create' | 'update' | 'invalid' | 'duplicate';
  payload: Record<string, unknown>;
  rawMapped: Record<string, string>;
  errors: ImportRowErrorDto[];
}

export function normalizeImportDateString(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Canonical YYYY-MM-DD or YYYY/M/D or YYYY-M-D
  const ymdMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(trimmed);
  if (ymdMatch) {
    const candidate = `${ymdMatch[1]}-${ymdMatch[2].padStart(2, '0')}-${ymdMatch[3].padStart(2, '0')}`;
    if (isValidBusinessDate(candidate)) return candidate;
    return trimmed;
  }

  // Unambiguous DD/MM/YYYY or DD-MM-YYYY (when day > 12)
  const dmyMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const first = Number(dmyMatch[1]);
    const second = Number(dmyMatch[2]);
    const year = dmyMatch[3];
    if (first > 12 && second >= 1 && second <= 12) {
      const candidate = `${year}-${String(second).padStart(2, '0')}-${String(first).padStart(2, '0')}`;
      if (isValidBusinessDate(candidate)) return candidate;
    } else if (second > 12 && first >= 1 && first <= 12) {
      // Unambiguous MM/DD/YYYY (when day > 12)
      const candidate = `${year}-${String(first).padStart(2, '0')}-${String(second).padStart(2, '0')}`;
      if (isValidBusinessDate(candidate)) return candidate;
    }
  }

  return trimmed;
}

export function parseListField(val: string): string[] {
  if (!val) return [];
  return val
    .split(/[|,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseNumberListField(val: string): number[] {
  return parseListField(val).map((s) => Number(s));
}

export function parseBooleanField(val: string, defaultVal = false): boolean | null {
  if (!val) return defaultVal;
  const lower = val.trim().toLowerCase();
  if (lower === 'true' || lower === '1' || lower === 'yes') return true;
  if (lower === 'false' || lower === '0' || lower === 'no') return false;
  return null;
}

async function evaluateImportRows(
  job: ImportJobDoc,
  importMode: ImportMode,
): Promise<{
  evaluated: ValidatedRow[];
  errors: ImportRowErrorDto[];
  warnings: string[];
  counts: {
    totalRows: number;
    validRows: number;
    invalidRows: number;
    duplicateRows: number;
    willCreate: number;
    willUpdate: number;
  };
}> {
  if (!job.tempFilePath || !fs.existsSync(job.tempFilePath)) {
    throw new AppError('BUSINESS_RULE', 'Import temporary file is no longer available; please re-upload');
  }

  const spec = IMPORT_SPECS[job.dataType];
  const parsed = await parseSpreadsheetFile(job.tempFilePath, job.fileType, job.sheetName ?? undefined);
  const { ambiguousFields } = analyzeColumnMapping(job.dataType, parsed.headers);
  const ambigByField = new Map(ambiguousFields.map((a) => [a.field, a]));

  const missingRequired = spec.fields
    .filter((f) => f.required && !job.columnMapping[f.field])
    .map((f) => f.field);

  if (missingRequired.length > 0) {
    const hasAmbiguity = missingRequired.some((f) => ambigByField.has(f));
    throw new AppError(
      'IMPORT_VALIDATION_FAILED',
      hasAmbiguity
        ? 'Ambiguous or unmapped required columns detected. Please select the exact column in mapping.'
        : 'Required columns are not mapped',
      missingRequired.map((f) => {
        const amb = ambigByField.get(f);
        return {
          field: f,
          message: amb ? amb.message : `Missing mapping for required field ${f}`,
        };
      }),
    );
  }

  // Preload reference lookup maps scoped to job's organization
  const jobScope = orgFilter({ organizationId: job.organizationId ? job.organizationId.toString() : null });
  const [pods, employees, brands, processes, brandProcesses] = await Promise.all([
    PodModel.find(jobScope).lean(),
    EmployeeModel.find(jobScope).lean(),
    BrandModel.find(jobScope).lean(),
    ProcessModel.find(jobScope).lean(),
    BrandProcessModel.find(jobScope).lean(),
  ]);

  const podByCode = new Map(pods.map((p) => [p.code.toUpperCase(), p]));
  const podById = new Map(pods.map((p) => [p._id.toString(), p]));
  const empByCode = new Map(employees.map((e) => [e.employeeCode.toUpperCase(), e]));
  const empById = new Map(employees.map((e) => [e._id.toString(), e]));
  const empByEmail = new Map(employees.map((e) => [e.email.toLowerCase(), e]));
  const brandByCode = new Map(brands.map((b) => [b.code.toUpperCase(), b]));
  const brandById = new Map(brands.map((b) => [b._id.toString(), b]));
  const procByCode = new Map(processes.map((p) => [p.code.toUpperCase(), p]));
  const procById = new Map(processes.map((p) => [p._id.toString(), p]));
  const bpByCode = new Map(brandProcesses.map((bp) => [bp.code.toUpperCase(), bp]));
  const bpById = new Map(brandProcesses.map((bp) => [bp._id.toString(), bp]));
  const bpByPair = new Map(brandProcesses.map((bp) => [`${bp.brandId.toString()}:${bp.processId.toString()}`, bp]));

  const seenNaturalKeys = new Map<string, number>();
  const seenEmails = new Map<string, number>();
  const evaluated: ValidatedRow[] = [];
  const allErrors: ImportRowErrorDto[] = [];
  const warnings: string[] = [];

  for (let i = 0; i < parsed.rows.length; i++) {
    const rowNumber = i + 2; // 1-indexed including header row
    const rawRow = parsed.rows[i];
    const mapped: Record<string, string> = {};
    for (const [targetField, sourceHeader] of Object.entries(job.columnMapping)) {
      mapped[targetField] = (rawRow[sourceHeader] ?? '').trim();
    }

    const rowErrors: ImportRowErrorDto[] = [];
    let naturalKey = '';
    let payload: Record<string, unknown> = {};
    let existingRecordId: string | null = null;

    if (job.dataType === 'pods') {
      const candidate = {
        code: mapped.code?.toUpperCase(),
        name: mapped.name,
        description: mapped.description || undefined,
        status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
      };
      const res = createPodSchema.extend({ status: createBrandSchema.shape.status }).safeParse(candidate);
      if (!res.success) {
        for (const iss of res.error.issues) {
          rowErrors.push({ rowNumber, field: iss.path.join('.'), code: 'VALIDATION_ERROR', message: iss.message, originalValue: mapped[iss.path[0] as string] });
        }
      } else {
        naturalKey = res.data.code;
        const existing = podByCode.get(naturalKey);
        if (existing) existingRecordId = existing._id.toString();
        payload = res.data;
      }
    } else if (job.dataType === 'employees') {
      const podRef = mapped.podCode ?? '';
      const pod = objectIdSchema.safeParse(podRef).success ? podById.get(podRef) : podByCode.get(podRef.toUpperCase());
      if (!pod) {
        rowErrors.push({ rowNumber, field: 'podCode', code: 'REFERENCE_NOT_FOUND', message: `Pod "${podRef}" does not exist. Import pods first.`, originalValue: podRef });
      }
      const maxDaily = mapped.maxAssignmentsPerDay ? Number(mapped.maxAssignmentsPerDay) : null;
      const candidate = {
        employeeCode: mapped.employeeCode?.toUpperCase(),
        name: mapped.name,
        email: mapped.email?.toLowerCase(),
        podId: pod?._id.toString() ?? '000000000000000000000000',
        region: mapped.region || 'IN-DEFAULT',
        startDate: normalizeImportDateString(mapped.startDate ?? ''),
        endDate: mapped.endDate ? normalizeImportDateString(mapped.endDate) : null,
        skills: parseListField(mapped.skills ?? ''),
        maxAssignmentsPerDay: maxDaily,
        status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
      };
      const res = createEmployeeSchema.safeParse(candidate);
      if (!res.success) {
        for (const iss of res.error.issues) {
          const f = String(iss.path[0] ?? 'row');
          rowErrors.push({ rowNumber, field: f, code: 'VALIDATION_ERROR', message: iss.message, originalValue: mapped[f] });
        }
      } else if (pod) {
        naturalKey = res.data.employeeCode;
        const existing = empByCode.get(naturalKey);
        if (existing) existingRecordId = existing._id.toString();
        const emailOwner = empByEmail.get(res.data.email);
        if (emailOwner && emailOwner._id.toString() !== existingRecordId) {
          rowErrors.push({ rowNumber, field: 'email', code: 'DUPLICATE_EXISTING', message: `Email ${res.data.email} already belongs to another employee`, originalValue: res.data.email });
        }
        const prevEmailRow = seenEmails.get(res.data.email);
        if (prevEmailRow !== undefined) {
          rowErrors.push({ rowNumber, field: 'email', code: 'DUPLICATE_IN_FILE', message: `Duplicate email in file (also on row ${prevEmailRow})`, originalValue: res.data.email });
        } else {
          seenEmails.set(res.data.email, rowNumber);
        }
        payload = res.data;
      }
    } else if (job.dataType === 'brands') {
      const candidate = {
        code: mapped.code?.toUpperCase(),
        name: mapped.name,
        region: mapped.region || 'IN-DEFAULT',
        description: mapped.description || undefined,
        status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
      };
      const res = createBrandSchema.safeParse(candidate);
      if (!res.success) {
        for (const iss of res.error.issues) {
          rowErrors.push({ rowNumber, field: iss.path.join('.'), code: 'VALIDATION_ERROR', message: iss.message, originalValue: mapped[iss.path[0] as string] });
        }
      } else {
        naturalKey = res.data.code;
        const existing = brandByCode.get(naturalKey);
        if (existing) existingRecordId = existing._id.toString();
        payload = res.data;
      }
    } else if (job.dataType === 'processes') {
      const candidate = {
        code: mapped.code?.toUpperCase(),
        name: mapped.name,
        description: mapped.description || undefined,
        status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
      };
      const res = createProcessSchema.safeParse(candidate);
      if (!res.success) {
        for (const iss of res.error.issues) {
          rowErrors.push({ rowNumber, field: iss.path.join('.'), code: 'VALIDATION_ERROR', message: iss.message, originalValue: mapped[iss.path[0] as string] });
        }
      } else {
        naturalKey = res.data.code;
        const existing = procByCode.get(naturalKey);
        if (existing) existingRecordId = existing._id.toString();
        payload = res.data;
      }
    } else if (job.dataType === 'brand_processes') {
      const bRef = mapped.brandCode ?? '';
      const pRef = mapped.processCode ?? '';
      const brand = objectIdSchema.safeParse(bRef).success ? brandById.get(bRef) : brandByCode.get(bRef.toUpperCase());
      const proc = objectIdSchema.safeParse(pRef).success ? procById.get(pRef) : procByCode.get(pRef.toUpperCase());
      if (!brand) rowErrors.push({ rowNumber, field: 'brandCode', code: 'REFERENCE_NOT_FOUND', message: `Brand "${bRef}" not found`, originalValue: bRef });
      if (!proc) rowErrors.push({ rowNumber, field: 'processCode', code: 'REFERENCE_NOT_FOUND', message: `Process "${pRef}" not found`, originalValue: pRef });
      const candidate = {
        brandId: brand?._id.toString() ?? '000000000000000000000000',
        processId: proc?._id.toString() ?? '000000000000000000000000',
        code: mapped.code ? mapped.code.toUpperCase() : brand && proc ? `${brand.code}-${proc.code}` : undefined,
        defaultMinStaff: mapped.defaultMinStaff ? Number(mapped.defaultMinStaff) : 1,
        priority: mapped.priority ? Number(mapped.priority) : 100,
        status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
      };
      const res = createBrandProcessSchema.safeParse(candidate);
      if (!res.success) {
        for (const iss of res.error.issues) {
          rowErrors.push({ rowNumber, field: iss.path.join('.'), code: 'VALIDATION_ERROR', message: iss.message });
        }
      } else if (brand && proc) {
        naturalKey = `${brand.code}:${proc.code}`;
        const existing = bpByPair.get(`${brand._id.toString()}:${proc._id.toString()}`);
        if (existing) existingRecordId = existing._id.toString();
        payload = res.data;
      }
    } else if (job.dataType === 'assignments') {
      const eRef = mapped.employeeCode ?? '';
      const bpRef = mapped.brandProcessCode ?? '';
      const emp = objectIdSchema.safeParse(eRef).success ? empById.get(eRef) : empByCode.get(eRef.toUpperCase());
      const bp = objectIdSchema.safeParse(bpRef).success ? bpById.get(bpRef) : bpByCode.get(bpRef.toUpperCase());
      if (!emp) rowErrors.push({ rowNumber, field: 'employeeCode', code: 'REFERENCE_NOT_FOUND', message: `Employee "${eRef}" not found`, originalValue: eRef });
      if (!bp) rowErrors.push({ rowNumber, field: 'brandProcessCode', code: 'REFERENCE_NOT_FOUND', message: `BrandProcess "${bpRef}" not found`, originalValue: bpRef });
      const excl = parseBooleanField(mapped.exclusive ?? '', false);
      if (excl === null) {
        rowErrors.push({ rowNumber, field: 'exclusive', code: 'VALIDATION_ERROR', message: 'exclusive must be true/false', originalValue: mapped.exclusive });
      }
      const candidate = {
        employeeId: emp?._id.toString() ?? '000000000000000000000000',
        brandProcessId: bp?._id.toString() ?? '000000000000000000000000',
        role: (mapped.role?.toLowerCase() || 'primary') as 'primary' | 'backup',
        priority: mapped.priority ? Number(mapped.priority) : 100,
        exclusive: excl ?? false,
        shiftStart: mapped.shiftStart || null,
        shiftEnd: mapped.shiftEnd || null,
        effectiveFrom: mapped.effectiveFrom,
        effectiveTo: mapped.effectiveTo || null,
        status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
      };
      const res = createAssignmentSchema.safeParse(candidate);
      if (!res.success) {
        for (const iss of res.error.issues) {
          rowErrors.push({ rowNumber, field: iss.path.join('.'), code: 'VALIDATION_ERROR', message: iss.message, originalValue: mapped[String(iss.path[0])] });
        }
      } else if (emp && bp) {
        naturalKey = `${emp.employeeCode}:${bp.code}:${res.data.effectiveFrom}`;
        const existingAsg = await AssignmentModel.findOne({
          employeeId: emp._id,
          brandProcessId: bp._id,
          effectiveFrom: res.data.effectiveFrom,
        }).lean();
        if (existingAsg) {
          existingRecordId = existingAsg._id.toString();
        } else if (res.data.status === 'active') {
          try {
            await checkAssignmentOverlap({
              employeeId: emp._id.toString(),
              brandProcessId: bp._id.toString(),
              effectiveFrom: res.data.effectiveFrom,
              effectiveTo: res.data.effectiveTo,
            });
          } catch (err) {
            rowErrors.push({
              rowNumber,
              field: 'effectiveFrom',
              code: 'OVERLAP_ERROR',
              message: err instanceof Error ? err.message : 'Overlapping active assignment exists',
              originalValue: res.data.effectiveFrom,
            });
          }
        }
        payload = { ...res.data, brandId: bp.brandId.toString(), processId: bp.processId.toString() };
      }
    } else if (job.dataType === 'working_rules') {
      const scope = (mapped.scope?.toLowerCase() || 'company') as 'company' | 'brand' | 'brand_process';
      let brandId: string | null = null;
      let brandProcessId: string | null = null;
      const tRef = mapped.targetCode ?? '';
      if (scope === 'brand') {
        const b = objectIdSchema.safeParse(tRef).success ? brandById.get(tRef) : brandByCode.get(tRef.toUpperCase());
        if (!b) rowErrors.push({ rowNumber, field: 'targetCode', code: 'REFERENCE_NOT_FOUND', message: `Brand "${tRef}" not found`, originalValue: tRef });
        else brandId = b._id.toString();
      } else if (scope === 'brand_process') {
        const bp = objectIdSchema.safeParse(tRef).success ? bpById.get(tRef) : bpByCode.get(tRef.toUpperCase());
        if (!bp) rowErrors.push({ rowNumber, field: 'targetCode', code: 'REFERENCE_NOT_FOUND', message: `BrandProcess "${tRef}" not found`, originalValue: tRef });
        else brandProcessId = bp._id.toString();
      }
      const weekdays = mapped.operatingWeekdays
        ? parseNumberListField(mapped.operatingWeekdays)
        : mapped.rulePreset === 'ALL_365'
          ? [0, 1, 2, 3, 4, 5, 6]
          : [1, 2, 3, 4, 5, 6];
      const candidate = {
        scope,
        brandId,
        brandProcessId,
        name: mapped.name,
        rulePreset: mapped.rulePreset as 'ALL_365' | 'HOLIDAY_OFF' | 'SUNDAY_HOLIDAY_OFF',
        operatingWeekdays: weekdays,
        minStaff: mapped.minStaff ? Number(mapped.minStaff) : 1,
        effectiveFrom: mapped.effectiveFrom,
        effectiveTo: mapped.effectiveTo || null,
        priority: mapped.priority ? Number(mapped.priority) : 100,
        status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
        dateExceptions: [],
      };
      const res = createWorkingRuleSchema.safeParse(candidate);
      if (!res.success) {
        for (const iss of res.error.issues) {
          rowErrors.push({ rowNumber, field: iss.path.join('.'), code: 'VALIDATION_ERROR', message: iss.message });
        }
      } else {
        const scopeKey = buildWorkingRuleScopeKey(res.data.scope, res.data.brandId, res.data.brandProcessId);
        naturalKey = `${scopeKey}:${res.data.effectiveFrom}:${res.data.priority}`;
        const existing = await WorkingRuleModel.findOne({
          ...jobScope,
          scopeKey,
          effectiveFrom: res.data.effectiveFrom,
          priority: res.data.priority,
        }).lean();
        if (existing) existingRecordId = existing._id.toString();
        payload = { ...res.data, scopeKey };
      }
    } else if (job.dataType === 'availability') {
      const eRef = mapped.employeeCode ?? '';
      const emp = objectIdSchema.safeParse(eRef).success ? empById.get(eRef) : empByCode.get(eRef.toUpperCase());
      if (!emp) rowErrors.push({ rowNumber, field: 'employeeCode', code: 'REFERENCE_NOT_FOUND', message: `Employee "${eRef}" not found`, originalValue: eRef });
      const candidate = {
        employeeId: emp?._id.toString() ?? '000000000000000000000000',
        fixedWeeklyOffs: parseNumberListField(mapped.fixedWeeklyOffs ?? ''),
        preferredWeeklyOffs: parseNumberListField(mapped.preferredWeeklyOffs ?? ''),
        unavailableDates: parseListField(mapped.unavailableDates ?? ''),
        effectiveFrom: mapped.effectiveFrom,
        effectiveTo: mapped.effectiveTo || null,
        status: (mapped.status?.toLowerCase() || 'approved') as 'pending' | 'approved' | 'rejected' | 'cancelled',
        notes: mapped.notes || undefined,
      };
      const res = createAvailabilitySchema.safeParse(candidate);
      if (!res.success) {
        for (const iss of res.error.issues) {
          rowErrors.push({ rowNumber, field: iss.path.join('.'), code: 'VALIDATION_ERROR', message: iss.message });
        }
      } else if (emp) {
        naturalKey = `${emp.employeeCode}:${res.data.effectiveFrom}`;
        const existing = await AvailabilityModel.findOne({
          employeeId: emp._id,
          effectiveFrom: res.data.effectiveFrom,
        }).lean();
        if (existing) existingRecordId = existing._id.toString();
        payload = res.data;
      }
    } else if (job.dataType === 'leaves') {
      const eRef = mapped.employeeCode ?? '';
      const emp = objectIdSchema.safeParse(eRef).success ? empById.get(eRef) : empByCode.get(eRef.toUpperCase());
      if (!emp) rowErrors.push({ rowNumber, field: 'employeeCode', code: 'REFERENCE_NOT_FOUND', message: `Employee "${eRef}" not found`, originalValue: eRef });
      const candidate = {
        employeeId: emp?._id.toString() ?? '000000000000000000000000',
        leaveType: mapped.leaveType?.toLowerCase() as 'planned' | 'sick' | 'casual' | 'comp_off' | 'other',
        startDate: mapped.startDate,
        endDate: mapped.endDate,
        status: (mapped.status?.toLowerCase() || 'pending') as 'pending' | 'approved' | 'rejected' | 'cancelled',
        reason: mapped.reason || undefined,
      };
      const res = createLeaveSchema.safeParse(candidate);
      if (!res.success) {
        for (const iss of res.error.issues) {
          rowErrors.push({ rowNumber, field: iss.path.join('.'), code: 'VALIDATION_ERROR', message: iss.message });
        }
      } else if (emp) {
        naturalKey = `${emp.employeeCode}:${res.data.startDate}:${res.data.endDate}:${res.data.leaveType}`;
        const existing = await LeaveModel.findOne({
          employeeId: emp._id,
          startDate: res.data.startDate,
          endDate: res.data.endDate,
          leaveType: res.data.leaveType,
        }).lean();
        if (existing) existingRecordId = existing._id.toString();
        payload = res.data;
      }
    } else if (job.dataType === 'holidays') {
      const scope = (mapped.scope?.toLowerCase() || 'company') as 'company' | 'brand' | 'region';
      let brandId: string | null = null;
      let region: string | null = null;
      const tRef = mapped.targetCode ?? '';
      if (scope === 'brand') {
        const b = objectIdSchema.safeParse(tRef).success ? brandById.get(tRef) : brandByCode.get(tRef.toUpperCase());
        if (!b) rowErrors.push({ rowNumber, field: 'targetCode', code: 'REFERENCE_NOT_FOUND', message: `Brand "${tRef}" not found`, originalValue: tRef });
        else brandId = b._id.toString();
      } else if (scope === 'region') {
        if (!tRef) rowErrors.push({ rowNumber, field: 'targetCode', code: 'VALIDATION_ERROR', message: 'Region is required when scope=region' });
        else region = tRef;
      }
      const candidate = {
        date: mapped.date,
        name: mapped.name,
        scope,
        brandId,
        region,
        status: (mapped.status?.toLowerCase() || 'active') as 'active' | 'inactive',
      };
      const res = createHolidaySchema.safeParse(candidate);
      if (!res.success) {
        for (const iss of res.error.issues) {
          rowErrors.push({ rowNumber, field: iss.path.join('.'), code: 'VALIDATION_ERROR', message: iss.message });
        }
      } else {
        const scopeKey = buildHolidayScopeKey(res.data.scope, res.data.brandId, res.data.region);
        naturalKey = `${res.data.date}:${scopeKey}`;
        const existing = await HolidayModel.findOne({ ...jobScope, date: res.data.date, scopeKey }).lean();
        if (existing) existingRecordId = existing._id.toString();
        payload = { ...res.data, scopeKey };
      }
    }

    // Intra-file duplicate natural key check
    let isDuplicateInFile = false;
    if (naturalKey) {
      const firstRow = seenNaturalKeys.get(naturalKey);
      if (firstRow !== undefined) {
        isDuplicateInFile = true;
        rowErrors.push({
          rowNumber,
          field: 'naturalKey',
          code: 'DUPLICATE_IN_FILE',
          message: `Duplicate record "${naturalKey}" in uploaded file (first seen on row ${firstRow})`,
          originalValue: naturalKey,
        });
      } else {
        seenNaturalKeys.set(naturalKey, rowNumber);
      }
    }

    // Existing DB check according to importMode
    if (existingRecordId && importMode === 'create_only') {
      rowErrors.push({
        rowNumber,
        field: 'naturalKey',
        code: 'DUPLICATE_EXISTING',
        message: `Record "${naturalKey}" already exists in database (create_only mode prohibits overwriting)`,
        originalValue: naturalKey,
        suggestedCorrection: 'Switch importMode to upsert_by_natural_key to update existing records',
      });
    }

    let action: ValidatedRow['action'] = 'create';
    if (isDuplicateInFile) {
      action = 'duplicate';
    } else if (rowErrors.length > 0) {
      action = 'invalid';
    } else if (existingRecordId) {
      action = 'update';
    }

    if (rowErrors.length > 0) {
      allErrors.push(...rowErrors);
    }

    evaluated.push({
      rowNumber,
      naturalKey,
      action,
      payload: { ...payload, _existingRecordId: existingRecordId },
      rawMapped: mapped,
      errors: rowErrors,
    });
  }

  void rangesOverlap;

  const validRows = evaluated.filter((r) => r.action === 'create' || r.action === 'update').length;
  const invalidRows = evaluated.filter((r) => r.action === 'invalid').length;
  const duplicateRows = evaluated.filter((r) => r.action === 'duplicate').length;
  const willCreate = evaluated.filter((r) => r.action === 'create').length;
  const willUpdate = evaluated.filter((r) => r.action === 'update').length;

  if (willUpdate > 0 && importMode === 'upsert_by_natural_key') {
    warnings.push(`${willUpdate} existing record(s) will be updated under upsert_by_natural_key mode.`);
  }

  return {
    evaluated,
    errors: allErrors,
    warnings,
    counts: {
      totalRows: evaluated.length,
      validRows,
      invalidRows,
      duplicateRows,
      willCreate,
      willUpdate,
    },
  };
}

export async function validateImportJob(jobId: string, importMode: ImportMode, actor?: AuthUser) {
  const job = await ImportJobModel.findById(jobId).select('+tempFilePath');
  if (!job) throw new AppError('NOT_FOUND', 'Import job not found');
  if (actor) assertSameOrg(actor, job.organizationId);
  if (job.status === 'completed' || job.status === 'cancelled') {
    throw new AppError('BUSINESS_RULE', `Import job already ${job.status}`);
  }

  const result = await evaluateImportRows(job.toObject(), importMode);

  job.importMode = importMode;
  job.totalRows = result.counts.totalRows;
  job.validRows = result.counts.validRows;
  job.invalidRows = result.counts.invalidRows;
  job.duplicateRows = result.counts.duplicateRows;
  job.set('errors', result.errors.slice(0, 500));
  job.warnings = result.warnings;
  job.status = result.counts.validRows > 0 && result.counts.invalidRows === 0 && result.counts.duplicateRows === 0
    ? 'ready'
    : 'validated';
  job.summary = {
    ...job.summary,
    willCreate: result.counts.willCreate,
    willUpdate: result.counts.willUpdate,
    existingRecordKeys: result.evaluated
      .filter((r) => r.action === 'update')
      .slice(0, 50)
      .map((r) => r.naturalKey),
  };
  await job.save();

  return {
    job: toImportJobDto(job.toObject()),
    counts: result.counts,
    warnings: result.warnings,
    errors: result.errors,
  };
}

export async function getImportPreview(
  jobId: string,
  params: { page: number; limit: number; filter?: 'all' | 'valid' | 'invalid' | 'duplicate' | 'updates' },
  actor?: AuthUser,
) {
  const job = await ImportJobModel.findById(jobId).select('+tempFilePath').lean();
  if (!job) throw new AppError('NOT_FOUND', 'Import job not found');
  if (actor) assertSameOrg(actor, job.organizationId);

  const mode = job.importMode ?? 'create_only';
  const result = await evaluateImportRows(job, mode);

  let rows = result.evaluated;
  if (params.filter === 'valid') rows = rows.filter((r) => r.action === 'create' || r.action === 'update');
  else if (params.filter === 'invalid') rows = rows.filter((r) => r.action === 'invalid');
  else if (params.filter === 'duplicate') rows = rows.filter((r) => r.action === 'duplicate');
  else if (params.filter === 'updates') rows = rows.filter((r) => r.action === 'update');

  const total = rows.length;
  const start = (params.page - 1) * params.limit;
  const items = rows.slice(start, start + params.limit).map((r) => ({
    rowNumber: r.rowNumber,
    naturalKey: r.naturalKey,
    action: r.action,
    values: r.rawMapped,
    errors: r.errors,
  }));

  return {
    jobId: job._id.toString(),
    importMode: mode,
    counts: result.counts,
    warnings: result.warnings,
    items,
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}

export async function generateImportErrorReportCsv(jobId: string, actor?: AuthUser): Promise<{ csv: string; fileName: string }> {
  const job = await ImportJobModel.findById(jobId);
  if (!job) throw new AppError('NOT_FOUND', 'Import job not found');
  if (actor) assertSameOrg(actor, job.organizationId);

  const headers = ['RowNumber', 'Field', 'ErrorCode', 'Message', 'OriginalValue', 'SuggestedCorrection'];
  const rows = job.errors.map((e) => [
    String(e.rowNumber),
    e.field,
    e.code,
    e.message,
    e.originalValue ?? '',
    e.suggestedCorrection ?? '',
  ]);

  job.errorReportMeta = {
    generatedAt: new Date(),
    errorCount: job.errors.length,
    fileName: `import_errors_${job.importJobId}.csv`,
  };
  await job.save();

  return {
    csv: buildSafeCsvString(headers, rows),
    fileName: job.errorReportMeta.fileName,
  };
}

export async function commitImportJob(
  jobId: string,
  input: {
    importMode: ImportMode;
    importValidOnly: boolean;
    confirmed: true;
    idempotencyKey?: string;
  },
  actor: AuthUser,
  requestId: string,
): Promise<ImportJobDto> {
  // Check idempotency key first
  if (input.idempotencyKey) {
    const existingByKey = await ImportJobModel.findOne({
      ...orgFilter(actor),
      idempotencyKey: input.idempotencyKey,
    }).lean();
    if (existingByKey && (existingByKey.status === 'completed' || existingByKey.status === 'partially_completed')) {
      return toImportJobDto(existingByKey);
    }
  }

  const job = await ImportJobModel.findById(jobId).select('+tempFilePath');
  if (!job) throw new AppError('NOT_FOUND', 'Import job not found');
  assertSameOrg(actor, job.organizationId);

  // State guard against duplicate commit retries
  if (job.status === 'completed' || job.status === 'partially_completed') {
    return toImportJobDto(job.toObject());
  }
  if (job.status === 'importing') {
    throw new AppError('IMPORT_COMMIT_FAILED', 'Import commit is already in progress');
  }
  if (job.status === 'cancelled') {
    throw new AppError('IMPORT_COMMIT_FAILED', 'Cannot commit a cancelled import job');
  }

  const evaluation = await evaluateImportRows(job.toObject(), input.importMode);
  const invalidOrDupCount = evaluation.counts.invalidRows + evaluation.counts.duplicateRows;

  if (!input.importValidOnly && invalidOrDupCount > 0) {
    job.status = 'failed';
    job.set('errors', evaluation.errors.slice(0, 500));
    await job.save();
    throw new AppError(
      'IMPORT_VALIDATION_FAILED',
      `All-or-nothing import aborted: ${invalidOrDupCount} invalid or duplicate row(s) detected`,
      evaluation.errors.slice(0, 20).map((e) => ({
        field: `row:${e.rowNumber}:${e.field}`,
        message: e.message,
        code: e.code,
      })),
    );
  }

  const rowsToCommit = evaluation.evaluated.filter((r) => r.action === 'create' || r.action === 'update');
  if (rowsToCommit.length === 0) {
    throw new AppError('IMPORT_VALIDATION_FAILED', 'No valid rows available to import');
  }

  job.status = 'importing';
  job.importMode = input.importMode;
  if (input.idempotencyKey) job.idempotencyKey = input.idempotencyKey;
  await job.save();

  const applyRow = async (
    row: ValidatedRow,
    session: Parameters<Parameters<typeof withTransaction>[0]>[0],
    affectedEmployees: Set<string>,
    affectedBrandProcesses: Set<string>,
    affectedDates: Set<string>,
  ) => {
    const { _existingRecordId, ...fields } = row.payload;
    const existingId = _existingRecordId as string | null;
    const createFields = { ...fields, organizationId: job.organizationId ?? null };

    if (job.dataType === 'pods') {
      if (existingId) {
        await PodModel.updateOne({ _id: existingId }, { $set: fields }, { session });
      } else {
        await PodModel.create([createFields], { session });
      }
    } else if (job.dataType === 'employees') {
      if (existingId) {
        await EmployeeModel.updateOne({ _id: existingId }, { $set: fields }, { session });
        affectedEmployees.add(existingId);
      } else {
        const [created] = await EmployeeModel.create([createFields], { session });
        affectedEmployees.add(created._id.toString());
      }
    } else if (job.dataType === 'brands') {
      if (existingId) {
        await BrandModel.updateOne({ _id: existingId }, { $set: fields }, { session });
      } else {
        await BrandModel.create([createFields], { session });
      }
    } else if (job.dataType === 'processes') {
      if (existingId) {
        await ProcessModel.updateOne({ _id: existingId }, { $set: fields }, { session });
      } else {
        await ProcessModel.create([createFields], { session });
      }
    } else if (job.dataType === 'brand_processes') {
      if (existingId) {
        await BrandProcessModel.updateOne({ _id: existingId }, { $set: fields }, { session });
        affectedBrandProcesses.add(existingId);
      } else {
        const [created] = await BrandProcessModel.create([createFields], { session });
        affectedBrandProcesses.add(created._id.toString());
      }
    } else if (job.dataType === 'assignments') {
      if (existingId) {
        await AssignmentModel.updateOne({ _id: existingId }, { $set: fields }, { session });
      } else {
        await AssignmentModel.create([createFields], { session });
      }
      affectedEmployees.add(String(fields.employeeId));
      affectedBrandProcesses.add(String(fields.brandProcessId));
    } else if (job.dataType === 'working_rules') {
      if (existingId) {
        await WorkingRuleModel.updateOne({ _id: existingId }, { $set: fields }, { session });
      } else {
        await WorkingRuleModel.create([createFields], { session });
      }
      if (fields.brandProcessId) affectedBrandProcesses.add(String(fields.brandProcessId));
    } else if (job.dataType === 'availability') {
      const avFields = {
        ...fields,
        decidedBy: fields.status !== 'pending' ? new Types.ObjectId(actor.id) : null,
        decidedAt: fields.status !== 'pending' ? new Date() : null,
      };
      if (existingId) {
        await AvailabilityModel.updateOne({ _id: existingId }, { $set: avFields }, { session });
      } else {
        await AvailabilityModel.create([{ ...avFields, organizationId: job.organizationId ?? null }], { session });
      }
      affectedEmployees.add(String(fields.employeeId));
    } else if (job.dataType === 'leaves') {
      const leaveFields = {
        ...fields,
        decidedBy: fields.status !== 'pending' ? new Types.ObjectId(actor.id) : null,
        decidedAt: fields.status !== 'pending' ? new Date() : null,
      };
      if (existingId) {
        await LeaveModel.updateOne({ _id: existingId }, { $set: leaveFields }, { session });
      } else {
        await LeaveModel.create([{ ...leaveFields, organizationId: job.organizationId ?? null }], { session });
      }
      affectedEmployees.add(String(fields.employeeId));
      affectedDates.add(String(fields.startDate));
    } else if (job.dataType === 'holidays') {
      if (existingId) {
        await HolidayModel.updateOne({ _id: existingId }, { $set: fields }, { session });
      } else {
        await HolidayModel.create([createFields], { session });
      }
      affectedDates.add(String(fields.date));
    }
  };

  let importedCount = 0;
  let failedCount = 0;
  const skippedCount = invalidOrDupCount;
  const affectedEmployees = new Set<string>();
  const affectedBrandProcesses = new Set<string>();
  const affectedDates = new Set<string>();
  const isAtomicSingleTransaction = rowsToCommit.length <= TRANSACTION_BATCH_LIMIT;

  try {
    for (let offset = 0; offset < rowsToCommit.length; offset += TRANSACTION_BATCH_LIMIT) {
      const chunk = rowsToCommit.slice(offset, offset + TRANSACTION_BATCH_LIMIT);
      await withTransaction(async (session) => {
        for (const row of chunk) {
          await applyRow(row, session, affectedEmployees, affectedBrandProcesses, affectedDates);
          importedCount++;
        }

        // Apply revision bump, combined impact revalidation, and audit once at final chunk
        if (offset + chunk.length >= rowsToCommit.length) {
          const rev = await bumpMasterDataRevision(session, job.organizationId ?? null);
          await handleMasterDataChangeImpact({
            organizationId: job.organizationId ?? null,
            affectedEmployeeIds: [...affectedEmployees],
            affectedBrandProcessIds: [...affectedBrandProcesses],
            affectedDates: [...affectedDates],
            reason: `BULK_IMPORT:${job.dataType}:${job.importJobId}`,
            masterDataRevision: rev,
            session,
          });
          await recordAuditEvent(
            {
              actor,
              action: 'IMPORT_COMMIT',
              entityType: 'importJob',
              entityId: job._id.toString(),
              requestId,
              summary: `Committed ${importedCount} ${job.dataType} row(s) (${input.importMode})`,
              metadata: {
                importJobId: job.importJobId,
                dataType: job.dataType,
                importedRows: importedCount,
                skippedRows: skippedCount,
                atomicSingleTransaction: isAtomicSingleTransaction,
              },
            },
            session,
          );
        }
      });
    }
  } catch (err) {
    failedCount = rowsToCommit.length - importedCount;
    job.status = importedCount > 0 ? 'partially_completed' : 'failed';
    job.importedRows = importedCount;
    job.failedRows = failedCount;
    job.skippedRows = skippedCount;
    await job.save();
    throw new AppError(
      'IMPORT_COMMIT_FAILED',
      `Import commit failed: ${err instanceof Error ? err.message : 'transaction error'}`,
    );
  } finally {
    cleanupTempFile(job.tempFilePath);
    job.tempFilePath = null;
  }

  job.status = skippedCount > 0 ? 'partially_completed' : 'completed';
  job.importedRows = importedCount;
  job.skippedRows = skippedCount;
  job.failedRows = failedCount;
  job.set('errors', evaluation.errors.slice(0, 500));
  job.completedAt = new Date();
  job.summary = {
    ...job.summary,
    atomicSingleTransaction: isAtomicSingleTransaction,
    affectedEmployeesCount: affectedEmployees.size,
  };
  await job.save();

  return toImportJobDto(job.toObject());
}

export async function cancelImportJob(jobId: string, actor?: AuthUser): Promise<ImportJobDto> {
  const job = await ImportJobModel.findById(jobId).select('+tempFilePath');
  if (!job) throw new AppError('NOT_FOUND', 'Import job not found');
  if (actor) assertSameOrg(actor, job.organizationId);
  if (job.status === 'completed') {
    throw new AppError('BUSINESS_RULE', 'Completed import job cannot be cancelled');
  }
  cleanupTempFile(job.tempFilePath);
  job.tempFilePath = null;
  job.status = 'cancelled';
  await job.save();
  return toImportJobDto(job.toObject());
}
