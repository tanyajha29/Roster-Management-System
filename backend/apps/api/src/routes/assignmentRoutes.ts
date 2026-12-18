import {
  AppError,
  createAssignmentSchema,
  listAssignmentsQuerySchema,
  updateAssignmentSchema,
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
import { AssignmentModel, EmployeeModel } from '../models';
import { createAssignment, updateAssignment } from '../services/masterDataService';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const assignmentRouter = Router();

assignmentRouter.use(authenticate, requireOrgMember());

assignmentRouter.post(
  '/',
  requireRoles('manager'),
  validateBody(createAssignmentSchema),
  asyncHandler(async (req, res) => {
    const result = await createAssignment(req.body, req.user!, req.requestId);
    sendSuccess(res, result.assignment, { impact: result.impact }, 201);
  }),
);

assignmentRouter.get(
  '/',
  validateQuery(listAssignmentsQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & {
      validatedQuery: {
        page: number;
        limit: number;
        employeeId?: string;
        brandId?: string;
        processId?: string;
        brandProcessId?: string;
        podId?: string;
        role?: string;
        status?: string;
      };
    }).validatedQuery;

    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (q.employeeId) filter.employeeId = q.employeeId;
    if (q.brandId) filter.brandId = q.brandId;
    if (q.processId) filter.processId = q.processId;
    if (q.brandProcessId) filter.brandProcessId = q.brandProcessId;
    if (q.role) filter.role = q.role;
    if (q.status) filter.status = q.status;

    if (req.user!.role === 'employee') {
      filter.employeeId = req.user!.employeeId ?? new Types.ObjectId().toString();
    } else if (req.user!.role === 'pod_lead' && req.user!.podId) {
      const podEmployees = await EmployeeModel.find({ ...orgFilter(req.user!), podId: req.user!.podId }, { _id: 1 }).lean();
      filter.employeeId = { $in: podEmployees.map((e) => e._id) };
    } else if (q.podId) {
      const podEmployees = await EmployeeModel.find({ ...orgFilter(req.user!), podId: q.podId }, { _id: 1 }).lean();
      filter.employeeId = { $in: podEmployees.map((e) => e._id) };
    }

    const [items, total] = await Promise.all([
      AssignmentModel.find(filter)
        .populate('employeeId', 'employeeCode name podId')
        .populate('brandProcessId', 'code brandId processId')
        .sort({ effectiveFrom: -1, priority: -1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      AssignmentModel.countDocuments(filter),
    ]);

    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);

assignmentRouter.get(
  '/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const asg = await AssignmentModel.findById(req.params.id).lean();
    if (!asg) throw new AppError('NOT_FOUND', 'Assignment not found');
    assertSameOrg(req.user!, asg.organizationId);
    if (req.user!.role === 'employee' && req.user!.employeeId !== asg.employeeId.toString()) {
      throw new AppError('FORBIDDEN', 'You may only view your own assignments');
    }
    sendSuccess(res, asg);
  }),
);

assignmentRouter.patch(
  '/:id',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(updateAssignmentSchema),
  asyncHandler(async (req, res) => {
    const result = await updateAssignment(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, result.assignment, { impact: result.impact });
  }),
);

assignmentRouter.post(
  '/:id/deactivate',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await updateAssignment(String(req.params.id), {}, req.user!, req.requestId, true);
    sendSuccess(res, result.assignment, { impact: result.impact });
  }),
);
