import {
  AppError,
  createHolidaySchema,
  paginationQuerySchema,
  updateHolidaySchema,
} from '@datastraw/contracts';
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
import { HolidayModel } from '../models';
import { createHoliday, updateHoliday } from '../services/rulesService';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const holidayRouter = Router();

holidayRouter.use(authenticate, requireOrgMember());

holidayRouter.post(
  '/',
  requireRoles('manager'),
  validateBody(createHolidaySchema),
  asyncHandler(async (req, res) => {
    const result = await createHoliday(req.body, req.user!, req.requestId);
    sendSuccess(res, result.holiday, { impact: result.impact }, 201);
  }),
);

holidayRouter.get(
  '/',
  validateQuery(paginationQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: { page: number; limit: number } }).validatedQuery;
    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (typeof req.query.scope === 'string') filter.scope = req.query.scope;
    if (typeof req.query.status === 'string') filter.status = req.query.status;
    if (typeof req.query.month === 'string') filter.date = { $regex: `^${req.query.month}-` };

    const [items, total] = await Promise.all([
      HolidayModel.find(filter)
        .sort({ date: 1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      HolidayModel.countDocuments(filter),
    ]);
    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);

holidayRouter.get(
  '/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const holiday = await HolidayModel.findById(req.params.id).lean();
    if (!holiday) throw new AppError('NOT_FOUND', 'Holiday not found');
    assertSameOrg(req.user!, holiday.organizationId);
    sendSuccess(res, holiday);
  }),
);

holidayRouter.patch(
  '/:id',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(updateHolidaySchema),
  asyncHandler(async (req, res) => {
    const result = await updateHoliday(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, result.holiday, { impact: result.impact });
  }),
);

holidayRouter.post(
  '/:id/deactivate',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await updateHoliday(String(req.params.id), {}, req.user!, req.requestId, true);
    sendSuccess(res, result.holiday, { impact: result.impact });
  }),
);
