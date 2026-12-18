import { paginationQuerySchema } from '@datastraw/contracts';
import { Router } from 'express';
import { authenticate, orgFilter, requireOrgMember, requireRoles } from '../middleware/auth';
import { validateQuery } from '../middleware/validate';
import { AuditEventModel } from '../models';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const auditRouter = Router();

auditRouter.use(authenticate, requireOrgMember(), requireRoles('manager', 'pod_lead'));

auditRouter.get(
  '/',
  validateQuery(paginationQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: { page: number; limit: number } }).validatedQuery;
    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (typeof req.query.entityType === 'string') filter.entityType = req.query.entityType;
    if (typeof req.query.entityId === 'string') filter.entityId = req.query.entityId;
    if (typeof req.query.action === 'string') filter.action = req.query.action;

    const [items, total] = await Promise.all([
      AuditEventModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      AuditEventModel.countDocuments(filter),
    ]);

    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);
