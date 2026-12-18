import {
  acceptInvitationSchema,
  loginRequestSchema,
  registerRequestSchema,
  verifyInvitationSchema,
} from '@datastraw/contracts';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import {
  acceptInvitationAndRegister,
  getSessionUserWithOrganization,
  loginUser,
  logoutUser,
  registerUser,
} from '../services/authService';
import { verifyInvitationCode } from '../services/organizationService';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
});

authRouter.post(
  '/login',
  authLimiter,
  validateBody(loginRequestSchema),
  asyncHandler(async (req, res) => {
    const result = await loginUser(req.body, req.requestId);
    sendSuccess(res, result);
  }),
);

authRouter.post(
  '/register',
  authLimiter,
  validateBody(registerRequestSchema),
  asyncHandler(async (req, res) => {
    const result = await registerUser(req.body, req.requestId);
    sendSuccess(res, result, {}, 201);
  }),
);

authRouter.post(
  '/verify-invitation',
  authLimiter,
  validateBody(verifyInvitationSchema),
  asyncHandler(async (req, res) => {
    const result = await verifyInvitationCode(req.body);
    sendSuccess(res, result);
  }),
);

authRouter.post(
  '/accept-invitation',
  authLimiter,
  validateBody(acceptInvitationSchema),
  asyncHandler(async (req, res) => {
    const result = await acceptInvitationAndRegister(req.body, req.requestId);
    sendSuccess(res, result, {}, 201);
  }),
);

authRouter.post(
  '/logout',
  authenticate,
  asyncHandler(async (req, res) => {
    await logoutUser(req.user!, req.requestId);
    sendSuccess(res, { loggedOut: true });
  }),
);

authRouter.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const data = await getSessionUserWithOrganization(req.user!);
    sendSuccess(res, data);
  }),
);
