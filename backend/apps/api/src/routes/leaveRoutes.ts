import {
  AppError,
  createLeaveSchema,
  paginationQuerySchema,
  updateLeaveSchema,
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
import { EmployeeModel, LeaveModel } from '../models';
import { createLeave, updateLeave } from '../services/rulesService';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const leaveRouter = Router();

leaveRouter.use(authenticate, requireOrgMember());

leaveRouter.post(
  '/',
  requireRoles('manager', 'employee'),
  validateBody(createLeaveSchema),
  asyncHandler(async (req, res) => {
    if (req.user!.role === 'employee') {
      if (req.body.employeeId !== req.user!.employeeId) {
        throw new AppError('FORBIDDEN', 'Employees may only submit leaves for themselves');
      }
      req.body.status = 'pending';
    }
    const result = await createLeave(req.body, req.user!, req.requestId);
    sendSuccess(res, result.leave, { impact: result.impact }, 201);
  }),
);

leaveRouter.get(
  '/',
  validateQuery(paginationQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: { page: number; limit: number } }).validatedQuery;
    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (typeof req.query.employeeId === 'string') filter.employeeId = req.query.employeeId;
    if (typeof req.query.status === 'string') filter.status = req.query.status;
    if (typeof req.query.leaveType === 'string') filter.leaveType = req.query.leaveType;

    if (req.user!.role === 'employee') {
      filter.employeeId = req.user!.employeeId ?? new Types.ObjectId().toString();
    } else if (req.user!.role === 'pod_lead' && req.user!.podId) {
      const podEmps = await EmployeeModel.find({ ...orgFilter(req.user!), podId: req.user!.podId }, { _id: 1 }).lean();
      filter.employeeId = { $in: podEmps.map((e) => e._id) };
    }

    const [items, total] = await Promise.all([
      LeaveModel.find(filter)
        .populate('employeeId', 'employeeCode name podId')
        .sort({ startDate: -1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      LeaveModel.countDocuments(filter),
    ]);
    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);

leaveRouter.get(
  '/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const leave = await LeaveModel.findById(req.params.id).lean();
    if (!leave) throw new AppError('NOT_FOUND', 'Leave record not found');
    assertSameOrg(req.user!, leave.organizationId);
    if (req.user!.role === 'employee' && req.user!.employeeId !== leave.employeeId.toString()) {
      throw new AppError('FORBIDDEN', 'You may only view your own leave records');
    }
    sendSuccess(res, leave);
  }),
);

leaveRouter.patch(
  '/:id',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(updateLeaveSchema),
  asyncHandler(async (req, res) => {
    const result = await updateLeave(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, result.leave, { impact: result.impact });
  }),
);

leaveRouter.post(
  '/:id/approve',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await updateLeave(String(req.params.id), { status: 'approved' }, req.user!, req.requestId);
    sendSuccess(res, result.leave, { impact: result.impact });
  }),
);

leaveRouter.post(
  '/:id/reject',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await updateLeave(String(req.params.id), { status: 'rejected' }, req.user!, req.requestId);
    sendSuccess(res, result.leave, { impact: result.impact });
  }),
);
