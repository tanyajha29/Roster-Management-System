import {
  AppError,
  businessDateSchema,
  createWorkingRuleSchema,
  objectIdSchema,
  paginationQuerySchema,
  updateWorkingRuleSchema,
} from '@datastraw/contracts';
import { evaluateDaySchedulePolicy } from '@datastraw/scheduling-engine';
import { Router } from 'express';
import {
  assertSameOrg,
  authenticate,
  orgFilter,
  requireOrgMember,
  requireRoles,
  validateObjectIdParam,
} from '../middleware/auth';
import { validateBody, validateQuery } from '../middleware/validate';
import { BrandProcessModel, WorkingRuleModel } from '../models';
import { loadEngineInputForMonth } from '../services/impactService';
import { createWorkingRule, updateWorkingRule } from '../services/rulesService';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const workingRuleRouter = Router();

workingRuleRouter.use(authenticate, requireOrgMember());

workingRuleRouter.post(
  '/',
  requireRoles('manager'),
  validateBody(createWorkingRuleSchema),
  asyncHandler(async (req, res) => {
    const result = await createWorkingRule(req.body, req.user!, req.requestId);
    sendSuccess(res, result.rule, { impact: result.impact }, 201);
  }),
);

workingRuleRouter.get(
  '/',
  validateQuery(paginationQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: { page: number; limit: number } }).validatedQuery;
    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (typeof req.query.scope === 'string') filter.scope = req.query.scope;
    if (typeof req.query.brandId === 'string') filter.brandId = req.query.brandId;
    if (typeof req.query.brandProcessId === 'string') filter.brandProcessId = req.query.brandProcessId;
    if (typeof req.query.status === 'string') filter.status = req.query.status;

    const [items, total] = await Promise.all([
      WorkingRuleModel.find(filter)
        .sort({ scope: 1, effectiveFrom: -1, priority: -1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      WorkingRuleModel.countDocuments(filter),
    ]);
    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);

workingRuleRouter.get(
  '/effective',
  asyncHandler(async (req, res) => {
    const bpId = objectIdSchema.parse(req.query.brandProcessId);
    const date = businessDateSchema.parse(req.query.date);
    const bpDoc = await BrandProcessModel.findById(bpId).lean();
    if (!bpDoc) throw new AppError('NOT_FOUND', 'Brand-process not found');
    assertSameOrg(req.user!, bpDoc.organizationId);

    const { engineInput } = await loadEngineInputForMonth(date.slice(0, 7), undefined, {
      includeAdjacent: false,
      organizationId: bpDoc.organizationId ?? null,
    });
    const bp = engineInput.brandProcesses.find((b) => b.id === bpId);
    const brand = engineInput.brands.find((b) => b.id === bpDoc.brandId.toString());
    if (!bp || !brand) throw new AppError('NOT_FOUND', 'Brand or brand-process not active');

    const policy = evaluateDaySchedulePolicy(
      date,
      bp,
      brand,
      engineInput.workingRules,
      engineInput.holidays,
      engineInput.settings,
    );
    sendSuccess(res, {
      date,
      brandProcessId: bpId,
      isOpen: policy.isOpen,
      isHoliday: policy.isHoliday,
      requiredMinStaff: policy.requiredMinStaff,
      applicableRule: policy.applicableRule,
    });
  }),
);

workingRuleRouter.get(
  '/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const rule = await WorkingRuleModel.findById(req.params.id).lean();
    if (!rule) throw new AppError('NOT_FOUND', 'Working rule not found');
    assertSameOrg(req.user!, rule.organizationId);
    sendSuccess(res, rule);
  }),
);

workingRuleRouter.patch(
  '/:id',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(updateWorkingRuleSchema),
  asyncHandler(async (req, res) => {
    const result = await updateWorkingRule(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, result.rule, { impact: result.impact });
  }),
);

workingRuleRouter.post(
  '/:id/deactivate',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await updateWorkingRule(String(req.params.id), {}, req.user!, req.requestId, true);
    sendSuccess(res, result.rule, { impact: result.impact });
  }),
);
