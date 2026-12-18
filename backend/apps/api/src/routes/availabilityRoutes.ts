import {
  AppError,
  createAvailabilitySchema,
  paginationQuerySchema,
  updateAvailabilitySchema,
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
import { AvailabilityModel, EmployeeModel } from '../models';
import { createAvailability, updateAvailability } from '../services/rulesService';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const availabilityRouter = Router();

availabilityRouter.use(authenticate, requireOrgMember());

availabilityRouter.post(
  '/',
  requireRoles('manager'),
  validateBody(createAvailabilitySchema),
  asyncHandler(async (req, res) => {
    const result = await createAvailability(req.body, req.user!, req.requestId);
    sendSuccess(res, result.availability, { impact: result.impact }, 201);
  }),
);

availabilityRouter.get(
  '/',
  validateQuery(paginationQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: { page: number; limit: number } }).validatedQuery;
    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (typeof req.query.employeeId === 'string') filter.employeeId = req.query.employeeId;
    if (typeof req.query.status === 'string') filter.status = req.query.status;

    if (req.user!.role === 'employee') {
      filter.employeeId = req.user!.employeeId ?? new Types.ObjectId().toString();
    } else if (req.user!.role === 'pod_lead' && req.user!.podId) {
      const podEmps = await EmployeeModel.find({ ...orgFilter(req.user!), podId: req.user!.podId }, { _id: 1 }).lean();
      filter.employeeId = { $in: podEmps.map((e) => e._id) };
    }

    const [items, total] = await Promise.all([
      AvailabilityModel.find(filter)
        .populate('employeeId', 'employeeCode name podId')
        .sort({ effectiveFrom: -1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      AvailabilityModel.countDocuments(filter),
    ]);
    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);

availabilityRouter.get(
  '/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const av = await AvailabilityModel.findById(req.params.id).lean();
    if (!av) throw new AppError('NOT_FOUND', 'Availability record not found');
    assertSameOrg(req.user!, av.organizationId);
    if (req.user!.role === 'employee' && req.user!.employeeId !== av.employeeId.toString()) {
      throw new AppError('FORBIDDEN', 'You may only view your own availability');
    }
    sendSuccess(res, av);
  }),
);

availabilityRouter.patch(
  '/:id',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(updateAvailabilitySchema),
  asyncHandler(async (req, res) => {
    const result = await updateAvailability(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, result.availability, { impact: result.impact });
  }),
);

availabilityRouter.post(
  '/:id/approve',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await updateAvailability(String(req.params.id), { status: 'approved' }, req.user!, req.requestId);
    sendSuccess(res, result.availability, { impact: result.impact });
  }),
);

availabilityRouter.post(
  '/:id/reject',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await updateAvailability(String(req.params.id), { status: 'rejected' }, req.user!, req.requestId);
    sendSuccess(res, result.availability, { impact: result.impact });
  }),
);
