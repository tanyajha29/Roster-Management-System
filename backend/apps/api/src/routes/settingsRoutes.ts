import { updateSettingsSchema } from '@datastraw/contracts';
import { Router } from 'express';
import { authenticate, orgObjectId, requireOrgMember, requireRoles } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { getOrCreateSettings, updateSettings } from '../services/settingsService';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

export const settingsRouter = Router();

settingsRouter.use(authenticate, requireOrgMember());

settingsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const settings = await getOrCreateSettings(undefined, orgObjectId(req.user!));
    sendSuccess(res, settings);
  }),
);

settingsRouter.patch(
  '/',
  requireRoles('manager'),
  validateBody(updateSettingsSchema),
  asyncHandler(async (req, res) => {
    const updated = await updateSettings(req.body, req.user!, req.requestId);
    sendSuccess(res, updated);
  }),
);
