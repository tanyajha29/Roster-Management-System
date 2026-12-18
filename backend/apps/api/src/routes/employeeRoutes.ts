import {
  AppError,
  createEmployeeSchema,
  listEmployeesQuerySchema,
  updateEmployeeSchema,
} from '@datastraw/contracts';
import { Router } from 'express';
import { Types } from 'mongoose';
import {
  assertSameOrg,
  authenticate,
  isOrgAdminRole,
  orgFilter,
  requireOrgMember,
  requireRoles,
  validateObjectIdParam,
} from '../middleware/auth';
import { validateBody, validateQuery } from '../middleware/validate';
import {
  AssignmentModel,
  AvailabilityModel,
  EmployeeModel,
  LeaveModel,
  RosterEntryModel,
} from '../models';
import { createEmployee, updateEmployee } from '../services/masterDataService';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const employeeRouter = Router();

employeeRouter.use(authenticate, requireOrgMember());

function assertEmployeeReadAccess(
  reqUser: NonNullable<Express.Request['user']>,
  employee: { _id: { toString(): string }; podId: { toString(): string }; organizationId?: { toString(): string } | null },
) {
  assertSameOrg(reqUser, employee.organizationId ? employee.organizationId.toString() : null);
  if (isOrgAdminRole(reqUser.role)) return;
  if (reqUser.role === 'pod_lead' && reqUser.podId === employee.podId.toString()) return;
  if (reqUser.role === 'employee' && reqUser.employeeId === employee._id.toString()) return;
  throw new AppError('FORBIDDEN', 'You do not have permission to access this employee record');
}

employeeRouter.post(
  '/',
  requireRoles('manager'),
  validateBody(createEmployeeSchema),
  asyncHandler(async (req, res) => {
    const result = await createEmployee(req.body, req.user!, req.requestId);
    sendSuccess(res, result.employee, { impact: result.impact }, 201);
  }),
);

employeeRouter.get(
  '/',
  validateQuery(listEmployeesQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: { page: number; limit: number; search?: string; podId?: string; status?: string; sortOrder: 'asc' | 'desc' } }).validatedQuery;
    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (q.status) filter.status = q.status;
    if (q.podId) filter.podId = q.podId;

    if (req.user!.role === 'pod_lead') {
      filter.podId = req.user!.podId ?? new Types.ObjectId().toString();
    } else if (req.user!.role === 'employee') {
      filter._id = req.user!.employeeId ?? new Types.ObjectId().toString();
    }

    if (q.search) {
      filter.$and = [
        {
          $or: [
            { employeeCode: { $regex: q.search, $options: 'i' } },
            { name: { $regex: q.search, $options: 'i' } },
            { email: { $regex: q.search, $options: 'i' } },
          ],
        },
      ];
    }

    const [items, total] = await Promise.all([
      EmployeeModel.find(filter)
        .sort({ employeeCode: q.sortOrder === 'desc' ? -1 : 1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      EmployeeModel.countDocuments(filter),
    ]);

    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);

employeeRouter.get(
  '/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const emp = await EmployeeModel.findById(req.params.id).lean();
    if (!emp) throw new AppError('NOT_FOUND', 'Employee not found');
    assertEmployeeReadAccess(req.user!, emp);
    sendSuccess(res, emp);
  }),
);

employeeRouter.patch(
  '/:id',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(updateEmployeeSchema),
  asyncHandler(async (req, res) => {
    const result = await updateEmployee(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, result.employee, { impact: result.impact });
  }),
);

employeeRouter.post(
  '/:id/deactivate',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await updateEmployee(String(req.params.id), {}, req.user!, req.requestId, true);
    sendSuccess(res, result.employee, { impact: result.impact });
  }),
);

employeeRouter.get(
  '/:id/assignments',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const emp = await EmployeeModel.findById(req.params.id).lean();
    if (!emp) throw new AppError('NOT_FOUND', 'Employee not found');
    assertEmployeeReadAccess(req.user!, emp);
    const items = await AssignmentModel.find({ employeeId: emp._id })
      .sort({ effectiveFrom: -1 })
      .lean();
    sendSuccess(res, items);
  }),
);

employeeRouter.get(
  '/:id/availability',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const emp = await EmployeeModel.findById(req.params.id).lean();
    if (!emp) throw new AppError('NOT_FOUND', 'Employee not found');
    assertEmployeeReadAccess(req.user!, emp);
    const [availability, leaves] = await Promise.all([
      AvailabilityModel.find({ employeeId: emp._id }).sort({ effectiveFrom: -1 }).lean(),
      LeaveModel.find({ employeeId: emp._id }).sort({ startDate: -1 }).lean(),
    ]);
    sendSuccess(res, { availability, leaves });
  }),
);

employeeRouter.get(
  '/:id/leaves',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const emp = await EmployeeModel.findById(req.params.id).lean();
    if (!emp) throw new AppError('NOT_FOUND', 'Employee not found');
    assertEmployeeReadAccess(req.user!, emp);
    const leaves = await LeaveModel.find({ employeeId: emp._id }).sort({ startDate: -1 }).lean();
    sendSuccess(res, leaves);
  }),
);

employeeRouter.get(
  '/:id/roster-history',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const emp = await EmployeeModel.findById(req.params.id).lean();
    if (!emp) throw new AppError('NOT_FOUND', 'Employee not found');
    assertEmployeeReadAccess(req.user!, emp);
    const entries = await RosterEntryModel.find({ employeeId: emp._id })
      .sort({ date: -1 })
      .limit(120)
      .lean();
    sendSuccess(res, entries);
  }),
);
