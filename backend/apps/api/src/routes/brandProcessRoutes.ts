import {
  AppError,
  createBrandProcessSchema,
  paginationQuerySchema,
  updateBrandProcessSchema,
} from '@datastraw/contracts';
import { Router } from 'express';
import { withTransaction } from '../config/db';
import {
  assertSameOrg,
  authenticate,
  orgFilter,
  requireOrgMember,
  requireRoles,
  validateObjectIdParam,
} from '../middleware/auth';
import { validateBody, validateQuery } from '../middleware/validate';
import { BrandProcessModel } from '../models';
import { recordAuditEvent } from '../services/auditService';
import { handleMasterDataChangeImpact } from '../services/impactService';
import { createBrandProcess } from '../services/masterDataService';
import { bumpMasterDataRevision } from '../services/settingsService';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const brandProcessRouter = Router();

brandProcessRouter.use(authenticate, requireOrgMember());

brandProcessRouter.post(
  '/',
  requireRoles('manager'),
  validateBody(createBrandProcessSchema),
  asyncHandler(async (req, res) => {
    const result = await createBrandProcess(req.body, req.user!, req.requestId);
    sendSuccess(res, result.brandProcess, { impact: result.impact }, 201);
  }),
);

brandProcessRouter.get(
  '/',
  validateQuery(paginationQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: { page: number; limit: number } }).validatedQuery;
    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (typeof req.query.brandId === 'string') filter.brandId = req.query.brandId;
    if (typeof req.query.processId === 'string') filter.processId = req.query.processId;
    if (typeof req.query.status === 'string') filter.status = req.query.status;

    const [items, total] = await Promise.all([
      BrandProcessModel.find(filter)
        .populate('brandId', 'code name')
        .populate('processId', 'code name')
        .sort({ code: 1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      BrandProcessModel.countDocuments(filter),
    ]);
    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);

brandProcessRouter.get(
  '/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const bp = await BrandProcessModel.findById(req.params.id)
      .populate('brandId', 'code name')
      .populate('processId', 'code name')
      .lean();
    if (!bp) throw new AppError('NOT_FOUND', 'Brand-process not found');
    assertSameOrg(req.user!, bp.organizationId);
    sendSuccess(res, bp);
  }),
);

brandProcessRouter.patch(
  '/:id',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(updateBrandProcessSchema),
  asyncHandler(async (req, res) => {
    const result = await withTransaction(async (session) => {
      const bp = await BrandProcessModel.findById(req.params.id, null, { session });
      if (!bp) throw new AppError('NOT_FOUND', 'Brand-process not found');
      assertSameOrg(req.user!, bp.organizationId);
      Object.assign(bp, req.body);
      await bp.save({ session });
      const rev = await bumpMasterDataRevision(session, bp.organizationId ?? null);
      const impact = await handleMasterDataChangeImpact({
        organizationId: bp.organizationId ?? null,
        affectedBrandProcessIds: [bp._id.toString()],
        reason: `BRAND_PROCESS_UPDATED:${bp.code}`,
        masterDataRevision: rev,
        session,
      });
      await recordAuditEvent(
        {
          actor: req.user!,
          action: 'UPDATE',
          entityType: 'brandProcess',
          entityId: bp._id.toString(),
          requestId: req.requestId,
          summary: `Updated brand-process ${bp.code}`,
          metadata: { masterDataRevision: rev },
        },
        session,
      );
      return { brandProcess: bp.toObject(), impact };
    });
    sendSuccess(res, result.brandProcess, { impact: result.impact });
  }),
);

brandProcessRouter.post(
  '/:id/deactivate',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await withTransaction(async (session) => {
      const bp = await BrandProcessModel.findById(req.params.id, null, { session });
      if (!bp) throw new AppError('NOT_FOUND', 'Brand-process not found');
      assertSameOrg(req.user!, bp.organizationId);
      bp.status = 'inactive';
      await bp.save({ session });
      const rev = await bumpMasterDataRevision(session, bp.organizationId ?? null);
      const impact = await handleMasterDataChangeImpact({
        organizationId: bp.organizationId ?? null,
        affectedBrandProcessIds: [bp._id.toString()],
        reason: `BRAND_PROCESS_DEACTIVATED:${bp.code}`,
        masterDataRevision: rev,
        session,
      });
      await recordAuditEvent(
        {
          actor: req.user!,
          action: 'DEACTIVATE',
          entityType: 'brandProcess',
          entityId: bp._id.toString(),
          requestId: req.requestId,
          summary: `Deactivated brand-process ${bp.code}`,
          metadata: { masterDataRevision: rev },
        },
        session,
      );
      return { brandProcess: bp.toObject(), impact };
    });
    sendSuccess(res, result.brandProcess, { impact: result.impact });
  }),
);
