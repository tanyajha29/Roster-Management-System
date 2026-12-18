import {
  AppError,
  batchCommitSchema,
  batchMapFilesSchema,
  batchValidateSchema,
  commitImportSchema,
  IMPORT_DATA_TYPES,
  ImportDataType,
  listImportsQuerySchema,
  mapColumnsSchema,
  objectIdSchema,
  uploadImportSchema,
  validateImportSchema,
} from '@datastraw/contracts';
import { Router } from 'express';
import { z } from 'zod';
import {
  cancelBatchImport,
  commitBatchImport,
  createBatchImportUpload,
  generateBatchErrorReportCsv,
  getBatchPreview,
  getBatchStatus,
  listBatchImports,
  mapBatchFiles,
  validateBatchImport,
} from '../imports/batchImportService';
import { IMPORT_SPECS } from '../imports/importDefinitions';
import {
  cancelImportJob,
  cleanupTempFile,
  commitImportJob,
  createImportUpload,
  generateAllImportTemplatesZip,
  generateImportErrorReportCsv,
  generateImportTemplate,
  getImportPreview,
  mapImportColumns,
  validateImportJob,
} from '../imports/importService';
import {
  assertSameOrg,
  authenticate,
  orgFilter,
  requireOrgMember,
  requireRoles,
  validateObjectIdParam,
} from '../middleware/auth';
import { createBatchUploadMiddleware, createUploadMiddleware } from '../middleware/upload';
import { validateBody, validateQuery } from '../middleware/validate';
import { ImportJobModel } from '../models';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const importRouter = Router();

importRouter.use(authenticate, requireOrgMember(), requireRoles('manager'));

const upload = createUploadMiddleware();
const batchUpload = createBatchUploadMiddleware();

importRouter.get(
  '/templates',
  asyncHandler(async (_req, res) => {
    const templates = Object.values(IMPORT_SPECS)
      .sort((a, b) => a.dependencyOrder - b.dependencyOrder)
      .map((s) => ({
        dataType: s.dataType,
        dependencyOrder: s.dependencyOrder,
        naturalKey: s.naturalKeyDescription,
        fields: s.fields,
        csvUrl: `/api/v1/imports/templates/${s.dataType}?format=csv`,
        xlsxUrl: `/api/v1/imports/templates/${s.dataType}?format=xlsx`,
        zipBundleUrl: '/api/v1/imports/templates/bundle',
      }));
    sendSuccess(res, templates);
  }),
);

importRouter.get(
  ['/templates/bundle', '/templates/all.zip'],
  asyncHandler(async (_req, res) => {
    const zipTpl = await generateAllImportTemplatesZip();
    res.setHeader('Content-Type', zipTpl.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${zipTpl.fileName}"`);
    res.send(zipTpl.content);
  }),
);

importRouter.get(
  '/templates/:dataType',
  asyncHandler(async (req, res) => {
    const dataType = String(req.params.dataType) as ImportDataType;
    if (!IMPORT_DATA_TYPES.includes(dataType)) {
      throw new AppError('NOT_FOUND', `Unknown import template type: ${dataType}`);
    }
    const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
    const tpl = await generateImportTemplate(dataType, format);
    res.setHeader('Content-Type', tpl.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${tpl.fileName}"`);
    res.send(tpl.content);
  }),
);

importRouter.post(
  '/upload',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw new AppError('VALIDATION_ERROR', 'A .csv or .xlsx file is required in field "file"');
    }
    let parsedBody;
    try {
      parsedBody = uploadImportSchema.parse(req.body);
    } catch (err) {
      cleanupTempFile(req.file.path);
      throw err;
    }

    const result = await createImportUpload(
      {
        filePath: req.file.path,
        originalFileName: req.file.originalname,
        fileSize: req.file.size,
        dataType: parsedBody.dataType,
        sheetName: parsedBody.sheetName,
      },
      req.user!,
      req.requestId,
    );
    sendSuccess(res, result, {}, 201);
  }),
);

importRouter.get(
  '/',
  validateQuery(listImportsQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: { page: number; limit: number; dataType?: string; status?: string } }).validatedQuery;
    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (q.dataType) filter.dataType = q.dataType;
    if (q.status) filter.status = q.status;

    const [items, total] = await Promise.all([
      ImportJobModel.find(filter)
        .populate('uploadedBy', 'name email')
        .sort({ createdAt: -1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      ImportJobModel.countDocuments(filter),
    ]);
    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);

// =========================================================================
// Unified Multi-File / ZIP Workspace Bulk Import (/api/v1/imports/batch/*)
// Registered before '/:id' routes to prevent 'batch' matching as :id.
// =========================================================================

importRouter.post(
  '/batch/upload',
  batchUpload.fields([
    { name: 'files', maxCount: 25 },
    { name: 'file', maxCount: 5 },
  ]),
  asyncHandler(async (req, res) => {
    const fileMap = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
    const collected = [...(fileMap.files ?? []), ...(fileMap.file ?? [])];
    if (collected.length === 0 && req.file) {
      collected.push(req.file);
    }
    try {
      const batch = await createBatchImportUpload(collected, req.user!, req.requestId);
      sendSuccess(res, batch, undefined, 201);
    } catch (err) {
      for (const f of collected) cleanupTempFile(f.path);
      throw err;
    }
  }),
);

importRouter.get(
  '/batch',
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 20)));
    const { items, total } = await listBatchImports(req.user!, page, limit);
    sendSuccess(res, items, { pagination: buildPaginationMeta(page, limit, total) });
  }),
);

importRouter.post(
  '/batch/validate',
  validateBody(batchValidateSchema.extend({ batchId: objectIdSchema })),
  asyncHandler(async (req, res) => {
    const result = await validateBatchImport(req.body.batchId, req.body.importMode, req.user!);
    sendSuccess(res, result);
  }),
);

importRouter.get(
  '/batch/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const batch = await getBatchStatus(String(req.params.id), req.user!);
    sendSuccess(res, batch);
  }),
);

importRouter.get(
  '/batch/:id/status',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const batch = await getBatchStatus(String(req.params.id), req.user!);
    sendSuccess(res, batch);
  }),
);

importRouter.post(
  '/batch/:id/map',
  validateObjectIdParam('id'),
  validateBody(batchMapFilesSchema),
  asyncHandler(async (req, res) => {
    const updated = await mapBatchFiles(String(req.params.id), req.body.files, req.user!);
    sendSuccess(res, updated);
  }),
);

importRouter.post(
  '/batch/:id/validate',
  validateObjectIdParam('id'),
  validateBody(batchValidateSchema),
  asyncHandler(async (req, res) => {
    const result = await validateBatchImport(String(req.params.id), req.body.importMode, req.user!);
    sendSuccess(res, result);
  }),
);

importRouter.get(
  '/batch/:id/preview',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page ?? 1));
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 30)));
    const filter =
      typeof req.query.filter === 'string'
        ? (req.query.filter as 'all' | 'valid' | 'invalid' | 'duplicate' | 'updates')
        : 'all';
    const dataTypeParsed = z.enum(IMPORT_DATA_TYPES).safeParse(req.query.dataType);
    const preview = await getBatchPreview(
      String(req.params.id),
      { page, limit, filter, dataType: dataTypeParsed.success ? dataTypeParsed.data : undefined },
      req.user!,
    );
    sendSuccess(res, preview);
  }),
);

importRouter.get(
  '/batch/:id/report',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const report = await generateBatchErrorReportCsv(String(req.params.id), req.user!);
    if (req.query.format === 'json') {
      const batch = await getBatchStatus(String(req.params.id), req.user!);
      sendSuccess(res, { batch, csvReport: report.csv });
      return;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${report.fileName}"`);
    res.send(report.csv);
  }),
);

importRouter.post(
  '/batch/:id/commit',
  validateObjectIdParam('id'),
  validateBody(batchCommitSchema),
  asyncHandler(async (req, res) => {
    const committed = await commitBatchImport(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, committed);
  }),
);

importRouter.post(
  '/batch/:id/cancel',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const cancelled = await cancelBatchImport(String(req.params.id), req.user!);
    sendSuccess(res, cancelled);
  }),
);

importRouter.get(
  '/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const job = await ImportJobModel.findById(req.params.id).lean();
    if (!job) throw new AppError('NOT_FOUND', 'Import job not found');
    assertSameOrg(req.user!, job.organizationId);
    sendSuccess(res, job);
  }),
);

importRouter.post(
  '/:id/map-columns',
  validateObjectIdParam('id'),
  validateBody(mapColumnsSchema),
  asyncHandler(async (req, res) => {
    const result = await mapImportColumns(String(req.params.id), req.body, req.user!);
    sendSuccess(res, result);
  }),
);

importRouter.post(
  '/:id/validate',
  validateObjectIdParam('id'),
  validateBody(validateImportSchema),
  asyncHandler(async (req, res) => {
    const result = await validateImportJob(String(req.params.id), req.body.importMode, req.user!);
    sendSuccess(res, result);
  }),
);

importRouter.get(
  '/:id/preview',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page ?? 1));
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 25)));
    const filter = typeof req.query.filter === 'string'
      ? (req.query.filter as 'all' | 'valid' | 'invalid' | 'duplicate' | 'updates')
      : 'all';
    const preview = await getImportPreview(String(req.params.id), { page, limit, filter }, req.user!);
    sendSuccess(res, preview);
  }),
);

importRouter.get(
  '/:id/report',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const report = await generateImportErrorReportCsv(String(req.params.id), req.user!);
    if (req.query.format === 'json') {
      const job = await ImportJobModel.findById(req.params.id).lean();
      sendSuccess(res, { job, csvReport: report.csv });
      return;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${report.fileName}"`);
    res.send(report.csv);
  }),
);

importRouter.post(
  '/:id/commit',
  validateObjectIdParam('id'),
  validateBody(commitImportSchema),
  asyncHandler(async (req, res) => {
    const committed = await commitImportJob(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, committed);
  }),
);

importRouter.post(
  '/:id/cancel',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const cancelled = await cancelImportJob(String(req.params.id), req.user!);
    sendSuccess(res, cancelled);
  }),
);
