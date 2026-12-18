import {
  actionApplySchema,
  actionPreviewSchema,
  AppError,
  listConflictsQuerySchema,
  resolveConflictSchema,
} from '@datastraw/contracts';
import { Router } from 'express';
import { Types } from 'mongoose';
import {
  assertSameOrg,
  authenticate,
  orgFilter,
  requireOrgMember,
  requireRoles,
  validateObjectIdParam,
} from '../middleware/auth';
import { validateBody, validateQuery } from '../middleware/validate';
import { ConflictModel } from '../models';
import {
  applySuggestedAction,
  previewSuggestedAction,
  resolveConflict,
} from '../services/conflictService';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const conflictRouter = Router();

conflictRouter.use(authenticate, requireOrgMember());

conflictRouter.get(
  '/',
  validateQuery(listConflictsQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & {
      validatedQuery: {
        page: number;
        limit: number;
        rosterId?: string;
        date?: string;
        brandId?: string;
        processId?: string;
        brandProcessId?: string;
        severity?: string;
        type?: string;
        rootCause?: string;
        status?: string;
      };
    }).validatedQuery;

    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (q.rosterId) filter.rosterId = q.rosterId;
    if (q.date) filter.date = q.date;
    if (q.brandId) filter.brandId = q.brandId;
    if (q.processId) filter.processId = q.processId;
    if (q.brandProcessId) filter.brandProcessId = q.brandProcessId;
    if (q.severity) filter.severity = q.severity;
    if (q.type) filter.type = q.type;
    if (q.rootCause) filter.rootCause = q.rootCause;
    if (q.status) filter.status = q.status;

    if (req.user!.role === 'employee') {
      filter.employeeId = req.user!.employeeId ?? new Types.ObjectId().toString();
    }

    const [items, total] = await Promise.all([
      ConflictModel.find(filter)
        .populate('brandId', 'code name')
        .populate('processId', 'code name')
        .populate('brandProcessId', 'code')
        .populate('employeeId', 'employeeCode name')
        .sort({ date: 1, severity: 1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      ConflictModel.countDocuments(filter),
    ]);

    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);

conflictRouter.get(
  '/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const conflict = await ConflictModel.findById(req.params.id).lean();
    if (!conflict) throw new AppError('NOT_FOUND', 'Conflict not found');
    assertSameOrg(req.user!, conflict.organizationId);
    sendSuccess(res, conflict);
  }),
);

conflictRouter.post(
  '/:id/resolve',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(resolveConflictSchema),
  asyncHandler(async (req, res) => {
    const updated = await resolveConflict(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, updated);
  }),
);

conflictRouter.post(
  '/rosters/:rosterId/actions/preview',
  requireRoles('manager'),
  validateObjectIdParam('rosterId'),
  validateBody(actionPreviewSchema),
  asyncHandler(async (req, res) => {
    const preview = await previewSuggestedAction(String(req.params.rosterId), req.body, req.user!);
    sendSuccess(res, preview);
  }),
);

conflictRouter.post(
  '/rosters/:rosterId/actions/apply',
  requireRoles('manager'),
  validateObjectIdParam('rosterId'),
  validateBody(actionApplySchema),
  asyncHandler(async (req, res) => {
    const roster = await applySuggestedAction(
      String(req.params.rosterId),
      req.body,
      req.user!,
      req.requestId,
    );
    sendSuccess(res, roster);
  }),
);
