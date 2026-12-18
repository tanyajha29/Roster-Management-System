import { AppError, objectIdSchema, ORG_ADMIN_ROLES, UserRole } from '@datastraw/contracts';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { getEnv } from '../config/env';
import { UserModel } from '../models';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  organizationId: string | null;
  employeeId: string | null;
  podId: string | null;
  tokenVersion: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export interface JwtPayload {
  sub: string;
  role: UserRole;
  orgId?: string | null;
  tv: number;
}

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const authHeader = req.header('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError('UNAUTHENTICATED', 'Authentication token is required');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new AppError('UNAUTHENTICATED', 'Authentication token is required');
    }

    const env = getEnv();
    let decoded: JwtPayload;
    try {
      decoded = jwt.verify(token, env.JWT_SECRET) as JwtPayload;
    } catch {
      throw new AppError('UNAUTHENTICATED', 'Invalid or expired authentication token');
    }

    if (!decoded.sub || typeof decoded.tv !== 'number') {
      throw new AppError('UNAUTHENTICATED', 'Malformed authentication token');
    }

    const user = await UserModel.findById(decoded.sub).lean();
    if (!user || !user.isActive || user.status === 'inactive' || user.tokenVersion !== decoded.tv) {
      throw new AppError('UNAUTHENTICATED', 'Session invalidated or user inactive');
    }

    req.user = {
      id: user._id.toString(),
      email: user.email,
      name: user.name,
      role: user.role,
      organizationId: user.organizationId ? user.organizationId.toString() : null,
      employeeId: user.employeeId ? user.employeeId.toString() : null,
      podId: user.podId ? user.podId.toString() : null,
      tokenVersion: user.tokenVersion,
    };

    next();
  } catch (err) {
    next(err);
  }
}

export function isOrgAdminRole(role: UserRole): boolean {
  return (ORG_ADMIN_ROLES as readonly string[]).includes(role);
}

export function orgObjectId(actor?: { organizationId?: string | null } | null): Types.ObjectId | null {
  return actor?.organizationId ? new Types.ObjectId(actor.organizationId) : null;
}

export function orgFilter(actor?: { organizationId?: string | null } | null): Record<string, unknown> {
  if (actor?.organizationId) {
    return { organizationId: new Types.ObjectId(actor.organizationId) };
  }
  return { $or: [{ organizationId: null }, { organizationId: { $exists: false } }] };
}

export function assertSameOrg(
  actor: { organizationId?: string | null } | undefined,
  docOrgId?: Types.ObjectId | string | null,
): void {
  const actorOrg = actor?.organizationId ? actor.organizationId.toString() : null;
  const targetOrg = docOrgId ? docOrgId.toString() : null;
  if (actorOrg !== targetOrg) {
    throw new AppError('FORBIDDEN', 'You do not have access to another organization resource');
  }
}

export function requireOrgMember() {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError('UNAUTHENTICATED', 'Authentication required'));
      return;
    }
    if (req.user.role === 'individual') {
      next(new AppError('FORBIDDEN', 'Organization membership is required to access workspace resources'));
      return;
    }
    next();
  };
}

export function requireRoles(...allowed: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError('UNAUTHENTICATED', 'Authentication required'));
      return;
    }
    const effectiveAllowed = new Set<UserRole>(allowed);
    if (effectiveAllowed.has('manager')) {
      effectiveAllowed.add('owner');
      effectiveAllowed.add('admin');
    }
    if (!effectiveAllowed.has(req.user.role)) {
      next(new AppError('FORBIDDEN', 'You do not have permission to perform this action'));
      return;
    }
    next();
  };
}

export function validateObjectIdParam(paramName = 'id') {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const val = req.params[paramName];
    const parsed = objectIdSchema.safeParse(val);
    if (!parsed.success) {
      next(new AppError('INVALID_ID', `Invalid ObjectId parameter: ${paramName}`, [{ field: paramName, message: 'Malformed ObjectId' }]));
      return;
    }
    next();
  };
}
