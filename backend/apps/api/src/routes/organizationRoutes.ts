import {
  createInvitationSchema,
  createOrganizationSchema,
} from '@datastraw/contracts';
import { Router } from 'express';
import {
  authenticate,
  requireRoles,
  validateObjectIdParam,
} from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import {
  createInvitation,
  createOrganizationForUser,
  getCurrentOrganization,
  listInvitations,
  revokeInvitation,
} from '../services/organizationService';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

export const organizationRouter = Router();

organizationRouter.use(authenticate);

organizationRouter.get(
  '/current',
  asyncHandler(async (req, res) => {
    const org = await getCurrentOrganization(req.user!);
    sendSuccess(res, org);
  }),
);

organizationRouter.post(
  '/create',
  validateBody(createOrganizationSchema),
  asyncHandler(async (req, res) => {
    const result = await createOrganizationForUser(req.body, req.user!, req.requestId);
    sendSuccess(res, result, {}, 201);
  }),
);

organizationRouter.get(
  '/invitations',
  requireRoles('owner', 'admin', 'manager'),
  asyncHandler(async (req, res) => {
    const items = await listInvitations(req.user!);
    sendSuccess(res, items);
  }),
);

organizationRouter.post(
  '/invite',
  requireRoles('owner', 'admin', 'manager'),
  validateBody(createInvitationSchema),
  asyncHandler(async (req, res) => {
    const inv = await createInvitation(req.body, req.user!, req.requestId);
    sendSuccess(res, inv, {}, 201);
  }),
);

organizationRouter.post(
  '/invitations/:id/revoke',
  requireRoles('owner', 'admin', 'manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await revokeInvitation(String(req.params.id), req.user!, req.requestId);
    sendSuccess(res, result);
  }),
);
