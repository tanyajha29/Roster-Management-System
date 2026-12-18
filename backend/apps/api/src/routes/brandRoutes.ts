import {
  AppError,
  createBrandSchema,
  paginationQuerySchema,
  updateBrandSchema,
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
import {
  AssignmentModel,
  BrandModel,
  BrandProcessModel,
  RosterModel,
} from '../models';
import { recordAuditEvent } from '../services/auditService';
import { handleMasterDataChangeImpact } from '../services/impactService';
import { bumpMasterDataRevision } from '../services/settingsService';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const brandRouter = Router();

brandRouter.use(authenticate, requireOrgMember());

brandRouter.post(
  '/',
  requireRoles('manager'),
  validateBody(createBrandSchema),
  asyncHandler(async (req, res) => {
    const brand = await withTransaction(async (session) => {
      const orgId = orgObjectId(req.user!);
      const [created] = await BrandModel.create([{ ...req.body, organizationId: orgId }], { session });
      const rev = await bumpMasterDataRevision(session, orgId);
      await recordAuditEvent(
        {
          organizationId: orgId,
          actor: req.user!,
          action: 'CREATE',
          entityType: 'brand',
          entityId: created._id.toString(),
          requestId: req.requestId,
          summary: `Created brand ${created.code}`,
          metadata: { masterDataRevision: rev },
        },
        session,
      );
      return created.toObject();
    });
    sendSuccess(res, brand, {}, 201);
  }),
);

brandRouter.get(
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
      BrandModel.find(filter)
        .sort({ code: 1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      BrandModel.countDocuments(filter),
    ]);
    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);

brandRouter.get(
  '/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const brand = await BrandModel.findById(req.params.id).lean();
    if (!brand) throw new AppError('NOT_FOUND', 'Brand not found');
    assertSameOrg(req.user!, brand.organizationId);
    sendSuccess(res, brand);
  }),
);

brandRouter.patch(
  '/:id',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(updateBrandSchema),
  asyncHandler(async (req, res) => {
    const result = await withTransaction(async (session) => {
      const brand = await BrandModel.findById(req.params.id, null, { session });
      if (!brand) throw new AppError('NOT_FOUND', 'Brand not found');
      assertSameOrg(req.user!, brand.organizationId);
      Object.assign(brand, req.body);
      await brand.save({ session });
      const rev = await bumpMasterDataRevision(session, brand.organizationId ?? null);
      const impact = await handleMasterDataChangeImpact({
        organizationId: brand.organizationId ?? null,
        reason: `BRAND_UPDATED:${brand.code}`,
        masterDataRevision: rev,
        session,
      });
      await recordAuditEvent(
        {
          actor: req.user!,
          action: 'UPDATE',
          entityType: 'brand',
          entityId: brand._id.toString(),
          requestId: req.requestId,
          summary: `Updated brand ${brand.code}`,
          metadata: { masterDataRevision: rev },
        },
        session,
      );
      return { brand: brand.toObject(), impact };
    });
    sendSuccess(res, result.brand, { impact: result.impact });
  }),
);

brandRouter.post(
  '/:id/deactivate',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await withTransaction(async (session) => {
      const brand = await BrandModel.findById(req.params.id, null, { session });
      if (!brand) throw new AppError('NOT_FOUND', 'Brand not found');
      assertSameOrg(req.user!, brand.organizationId);
      brand.status = 'inactive';
      await brand.save({ session });
      const rev = await bumpMasterDataRevision(session, brand.organizationId ?? null);
      const impact = await handleMasterDataChangeImpact({
        organizationId: brand.organizationId ?? null,
        reason: `BRAND_DEACTIVATED:${brand.code}`,
        masterDataRevision: rev,
        session,
      });
      await recordAuditEvent(
        {
          actor: req.user!,
          action: 'DEACTIVATE',
          entityType: 'brand',
          entityId: brand._id.toString(),
          requestId: req.requestId,
          summary: `Deactivated brand ${brand.code}`,
          metadata: { masterDataRevision: rev },
        },
        session,
      );
      return { brand: brand.toObject(), impact };
    });
    sendSuccess(res, result.brand, { impact: result.impact });
  }),
);

brandRouter.get(
  '/:id/processes',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const brand = await BrandModel.findById(req.params.id).lean();
    if (!brand) throw new AppError('NOT_FOUND', 'Brand not found');
    assertSameOrg(req.user!, brand.organizationId);
    const items = await BrandProcessModel.find({ brandId: brand._id, ...orgFilter(req.user!) }).populate('processId').lean();
    sendSuccess(res, items);
  }),
);

brandRouter.get(
  '/:id/assignments',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const brand = await BrandModel.findById(req.params.id).lean();
    if (!brand) throw new AppError('NOT_FOUND', 'Brand not found');
    assertSameOrg(req.user!, brand.organizationId);
    const items = await AssignmentModel.find({ brandId: brand._id, ...orgFilter(req.user!) }).populate('employeeId').lean();
    sendSuccess(res, items);
  }),
);

brandRouter.get(
  '/:id/coverage',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const brand = await BrandModel.findById(req.params.id).lean();
    if (!brand) throw new AppError('NOT_FOUND', 'Brand not found');
    assertSameOrg(req.user!, brand.organizationId);
    const latestRosters = await RosterModel.find({
      ...orgFilter(req.user!),
      status: { $in: ['published', 'validated', 'draft'] },
    })
      .sort({ month: -1, version: -1 })
      .limit(5)
      .lean();
    sendSuccess(res, { brand, recentRosters: latestRosters });
  }),
);
