import {
  assignPodEmployeesSchema,
  assignPodLeadSchema,
  createPodSchema,
  paginationQuerySchema,
  updatePodSchema,
} from '@datastraw/contracts';
import { AppError } from '@datastraw/contracts';
import { Router } from 'express';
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
import { EmployeeModel, PodModel } from '../models';
import { assignEmployeesToPod, createPod, updatePod } from '../services/masterDataService';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const podRouter = Router();

podRouter.use(authenticate, requireOrgMember());

podRouter.post(
  '/',
  requireRoles('manager'),
  validateBody(createPodSchema),
  asyncHandler(async (req, res) => {
    const pod = await createPod(req.body, req.user!, req.requestId);
    sendSuccess(res, pod, {}, 201);
  }),
);

podRouter.get(
  '/',
  validateQuery(paginationQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: { page: number; limit: number; search?: string } }).validatedQuery;
    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (req.user!.role === 'pod_lead' && req.user!.podId) {
      filter._id = req.user!.podId;
    } else if (req.user!.role === 'employee' && req.user!.podId) {
      filter._id = req.user!.podId;
    }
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
      PodModel.find(filter)
        .sort({ code: 1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      PodModel.countDocuments(filter),
    ]);

    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);

podRouter.get(
  '/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isOrgAdminRole(req.user!.role) && req.user!.podId !== id) {
      throw new AppError('FORBIDDEN', 'You may only view your own pod');
    }
    const pod = await PodModel.findById(id).lean();
    if (!pod) throw new AppError('NOT_FOUND', 'Pod not found');
    assertSameOrg(req.user!, pod.organizationId);
    const members = await EmployeeModel.find({ podId: pod._id, ...orgFilter(req.user!) }).sort({ employeeCode: 1 }).lean();
    sendSuccess(res, { ...pod, members });
  }),
);

podRouter.patch(
  '/:id',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(updatePodSchema),
  asyncHandler(async (req, res) => {
    const updated = await updatePod(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, updated);
  }),
);

podRouter.post(
  '/:id/deactivate',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const updated = await updatePod(String(req.params.id), { status: 'inactive' }, req.user!, req.requestId);
    sendSuccess(res, updated);
  }),
);

podRouter.post(
  '/:id/assign-employees',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(assignPodEmployeesSchema),
  asyncHandler(async (req, res) => {
    const result = await assignEmployeesToPod(String(req.params.id), req.body.employeeIds, req.user!, req.requestId);
    sendSuccess(res, result);
  }),
);

podRouter.post(
  '/:id/assign-lead',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(assignPodLeadSchema),
  asyncHandler(async (req, res) => {
    const updated = await updatePod(
      String(req.params.id),
      { podLeadEmployeeId: req.body.podLeadEmployeeId },
      req.user!,
      req.requestId,
    );
    sendSuccess(res, updated);
  }),
);
