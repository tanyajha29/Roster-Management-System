import {
  AppError,
  createProcessSchema,
  paginationQuerySchema,
  updateProcessSchema,
} from '@datastraw/contracts';
import { Router } from 'express';
import { withTransaction } from '../config/db';
import {
  assertSameOrg,
  authenticate,
  orgFilter,
  orgObjectId,
  requireOrgMember,
  requireRoles,
  validateObjectIdParam,
} from '../middleware/auth';
import { validateBody, validateQuery } from '../middleware/validate';
import { ProcessModel } from '../models';
import { recordAuditEvent } from '../services/auditService';
import { handleMasterDataChangeImpact } from '../services/impactService';
import { bumpMasterDataRevision } from '../services/settingsService';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const processRouter = Router();

processRouter.use(authenticate, requireOrgMember());

processRouter.post(
  '/',
  requireRoles('manager'),
  validateBody(createProcessSchema),
  asyncHandler(async (req, res) => {
    const proc = await withTransaction(async (session) => {
      const orgId = orgObjectId(req.user!);
      const [created] = await ProcessModel.create([{ ...req.body, organizationId: orgId }], { session });
      const rev = await bumpMasterDataRevision(session, orgId);
      await recordAuditEvent(
        {
          organizationId: orgId,
          actor: req.user!,
          action: 'CREATE',
          entityType: 'process',
          entityId: created._id.toString(),
          requestId: req.requestId,
          summary: `Created process ${created.code}`,
          metadata: { masterDataRevision: rev },
        },
        session,
      );
      return created.toObject();
    });
    sendSuccess(res, proc, {}, 201);
  }),
);

processRouter.get(
  '/',
  validateQuery(paginationQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: { page: number; limit: number; search?: string } }).validatedQuery;
    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (typeof req.query.status === 'string') filter.status = req.query.status;
    if (q.search) {
      filter.$and = [
        {
          $or: [
            { code: { $regex: q.search, $options: 'i' } },
            { name: { $regex: q.search, $options: 'i' } },
          ],
        },
      ];
    }
    const [items, total] = await Promise.all([
      ProcessModel.find(filter)
        .sort({ code: 1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      ProcessModel.countDocuments(filter),
    ]);
    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);

processRouter.get(
  '/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const proc = await ProcessModel.findById(req.params.id).lean();
    if (!proc) throw new AppError('NOT_FOUND', 'Process not found');
    assertSameOrg(req.user!, proc.organizationId);
    sendSuccess(res, proc);
  }),
);

processRouter.patch(
  '/:id',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(updateProcessSchema),
  asyncHandler(async (req, res) => {
    const result = await withTransaction(async (session) => {
      const proc = await ProcessModel.findById(req.params.id, null, { session });
      if (!proc) throw new AppError('NOT_FOUND', 'Process not found');
      assertSameOrg(req.user!, proc.organizationId);
      Object.assign(proc, req.body);
      await proc.save({ session });
      const rev = await bumpMasterDataRevision(session, proc.organizationId ?? null);
      const impact = await handleMasterDataChangeImpact({
        organizationId: proc.organizationId ?? null,
        reason: `PROCESS_UPDATED:${proc.code}`,
        masterDataRevision: rev,
        session,
      });
      await recordAuditEvent(
        {
          actor: req.user!,
          action: 'UPDATE',
          entityType: 'process',
          entityId: proc._id.toString(),
          requestId: req.requestId,
          summary: `Updated process ${proc.code}`,
          metadata: { masterDataRevision: rev },
        },
        session,
      );
      return { process: proc.toObject(), impact };
    });
    sendSuccess(res, result.process, { impact: result.impact });
  }),
);

processRouter.post(
  '/:id/deactivate',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await withTransaction(async (session) => {
      const proc = await ProcessModel.findById(req.params.id, null, { session });
      if (!proc) throw new AppError('NOT_FOUND', 'Process not found');
      assertSameOrg(req.user!, proc.organizationId);
      proc.status = 'inactive';
      await proc.save({ session });
      const rev = await bumpMasterDataRevision(session, proc.organizationId ?? null);
      const impact = await handleMasterDataChangeImpact({
        organizationId: proc.organizationId ?? null,
        reason: `PROCESS_DEACTIVATED:${proc.code}`,
        masterDataRevision: rev,
        session,
      });
      await recordAuditEvent(
        {
          actor: req.user!,
          action: 'DEACTIVATE',
          entityType: 'process',
          entityId: proc._id.toString(),
          requestId: req.requestId,
          summary: `Deactivated process ${proc.code}`,
          metadata: { masterDataRevision: rev },
        },
        session,
      );
      return { process: proc.toObject(), impact };
    });
    sendSuccess(res, result.process, { impact: result.impact });
  }),
);
