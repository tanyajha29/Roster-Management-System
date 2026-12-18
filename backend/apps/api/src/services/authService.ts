import {
  AppError,
  LoginRequest,
  LoginResponse,
  OrganizationSummary,
  RegisterRequest,
  UserSummary,
} from '@datastraw/contracts';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { withTransaction } from '../config/db';
import { getEnv } from '../config/env';
import { AuthUser, JwtPayload } from '../middleware/auth';
import {
  EmployeeModel,
  OrganizationDoc,
  OrganizationModel,
  UserDoc,
  UserModel,
} from '../models';
import { recordAuditEvent } from './auditService';
import {
  consumeInvitationAtomically,
  createOrganizationInternal,
  toOrganizationSummary,
} from './organizationService';

export function toUserSummary(user: UserDoc): UserSummary {
  return {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    role: user.role,
    organizationId: user.organizationId ? user.organizationId.toString() : null,
    employeeId: user.employeeId ? user.employeeId.toString() : null,
    podId: user.podId ? user.podId.toString() : null,
    isActive: user.isActive,
  };
}

function signAuthToken(user: UserDoc): { token: string; expiresIn: string } {
  const env = getEnv();
  const payload: JwtPayload = {
    sub: user._id.toString(),
    role: user.role,
    orgId: user.organizationId ? user.organizationId.toString() : null,
    tv: user.tokenVersion,
  };
  const token = jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRY as jwt.SignOptions['expiresIn'],
  });
  return { token, expiresIn: env.JWT_EXPIRY };
}

export async function loginUser(
  input: LoginRequest,
  requestId: string,
): Promise<LoginResponse> {
  const user = await UserModel.findOne({ email: input.email.toLowerCase().trim() })
    .select('+passwordHash')
    .lean();

  if (!user || !user.isActive || user.status === 'inactive') {
    throw new AppError('UNAUTHENTICATED', 'Invalid email or password');
  }

  const valid = await bcrypt.compare(input.password, user.passwordHash);
  if (!valid) {
    throw new AppError('UNAUTHENTICATED', 'Invalid email or password');
  }

  await UserModel.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });

  let organization: OrganizationSummary | null = null;
  if (user.organizationId) {
    const orgDoc = await OrganizationModel.findById(user.organizationId).lean();
    if (orgDoc) {
      organization = toOrganizationSummary(orgDoc as unknown as OrganizationDoc);
    }
  }

  const typedUser = user as unknown as UserDoc;
  const { token, expiresIn } = signAuthToken(typedUser);

  await recordAuditEvent({
    organizationId: user.organizationId ?? null,
    actor: {
      id: user._id.toString(),
      email: user.email,
      role: user.role,
      organizationId: user.organizationId ? user.organizationId.toString() : null,
    },
    action: 'AUTH_LOGIN',
    entityType: 'user',
    entityId: user._id.toString(),
    requestId,
    summary: `User ${user.email} signed in`,
  });

  return {
    token,
    expiresIn,
    user: toUserSummary(typedUser),
    organization,
  };
}

export async function registerUser(
  input: RegisterRequest,
  requestId: string,
): Promise<LoginResponse> {
  const normalizedEmail = input.email.toLowerCase().trim();
  const existing = await UserModel.findOne({ email: normalizedEmail }).lean();
  if (existing) {
    throw new AppError('DUPLICATE', 'An account with this email already exists', [
      { field: 'email', message: 'Email is already registered' },
    ]);
  }

  const passwordHash = await bcrypt.hash(input.password, 10);

  return withTransaction(async (session) => {
    const userId = new Types.ObjectId();
    let organization: OrganizationSummary | null = null;
    let role: UserDoc['role'] = 'individual';
    let orgObjectId: Types.ObjectId | null = null;
    let podId: Types.ObjectId | null = null;
    let employeeId: Types.ObjectId | null = null;

    if (input.accountType === 'company_owner') {
      const org = await createOrganizationInternal(
        { name: input.companyName!.trim(), ownerUserId: userId },
        session,
      );
      orgObjectId = org._id;
      role = 'owner';
      organization = toOrganizationSummary(org);
    } else if (input.accountType === 'employee') {
      const { invitation, organization: org } = await consumeInvitationAtomically(
        {
          code: input.invitationCode!.trim(),
          organizationCode: input.organizationCode?.trim(),
          email: normalizedEmail,
          acceptedByUserId: userId,
        },
        session,
      );
      orgObjectId = org._id;
      role = invitation.role === 'pod_lead' ? 'pod_lead' : 'employee';
      podId = invitation.podId ?? null;
      organization = toOrganizationSummary(org);

      // Link matching employee record in the organization if one already exists
      const existingEmp = await EmployeeModel.findOne({
        organizationId: org._id,
        email: normalizedEmail,
      })
        .session(session)
        .lean();
      if (existingEmp) {
        employeeId = existingEmp._id;
        if (!podId) {
          podId = existingEmp.podId;
        }
      }
    } else {
      // individual user
      orgObjectId = null;
      role = 'individual';
    }

    const [createdUser] = await UserModel.create(
      [
        {
          _id: userId,
          email: normalizedEmail,
          passwordHash,
          name: input.fullName.trim(),
          role,
          organizationId: orgObjectId,
          employeeId,
          podId,
          tokenVersion: 0,
          status: 'active',
          isActive: true,
          lastLoginAt: new Date(),
        },
      ],
      { session },
    );

    await recordAuditEvent(
      {
        organizationId: orgObjectId,
        actor: {
          id: createdUser._id.toString(),
          email: createdUser.email,
          role: createdUser.role,
          organizationId: orgObjectId ? orgObjectId.toString() : null,
        },
        action: 'AUTH_REGISTER',
        entityType: 'user',
        entityId: createdUser._id.toString(),
        requestId,
        summary: `Self-registered ${input.accountType} account (${createdUser.email})`,
        metadata: {
          accountType: input.accountType,
          role: createdUser.role,
          organizationId: orgObjectId ? orgObjectId.toString() : null,
        },
      },
      session,
    );

    if (input.accountType === 'company_owner' && organization) {
      await recordAuditEvent(
        {
          organizationId: orgObjectId,
          actor: {
            id: createdUser._id.toString(),
            email: createdUser.email,
            role: createdUser.role,
            organizationId: orgObjectId ? orgObjectId.toString() : null,
          },
          action: 'ORG_CREATE',
          entityType: 'organization',
          entityId: organization.id,
          requestId,
          summary: `Created organization ${organization.name} (${organization.organizationCode})`,
        },
        session,
      );
    }

    const typedUser = createdUser.toObject() as unknown as UserDoc;
    const { token, expiresIn } = signAuthToken(typedUser);
    return {
      token,
      expiresIn,
      user: toUserSummary(typedUser),
      organization,
    };
  });
}

export async function acceptInvitationAndRegister(
  input: { code: string; fullName: string; email: string; password: string },
  requestId: string,
): Promise<LoginResponse> {
  return registerUser(
    {
      fullName: input.fullName,
      email: input.email,
      password: input.password,
      accountType: 'employee',
      invitationCode: input.code,
    },
    requestId,
  );
}

export async function getSessionUserWithOrganization(actor: AuthUser) {
  let organization: OrganizationSummary | null = null;
  if (actor.organizationId) {
    const orgDoc = await OrganizationModel.findById(actor.organizationId).lean();
    if (orgDoc) {
      organization = toOrganizationSummary(orgDoc as unknown as OrganizationDoc);
    }
  }
  const userSummary: UserSummary = {
    id: actor.id,
    email: actor.email,
    name: actor.name,
    role: actor.role,
    organizationId: actor.organizationId,
    employeeId: actor.employeeId,
    podId: actor.podId,
    isActive: true,
  };
  return {
    ...userSummary,
    user: userSummary,
    organization,
  };
}

export async function logoutUser(actor: AuthUser, requestId: string): Promise<void> {
  await UserModel.updateOne({ _id: actor.id }, { $inc: { tokenVersion: 1 } });
  await recordAuditEvent({
    organizationId: actor.organizationId ? new Types.ObjectId(actor.organizationId) : null,
    actor,
    action: 'AUTH_LOGOUT',
    entityType: 'user',
    entityId: actor.id,
    requestId,
    summary: `User ${actor.email} signed out`,
  });
}
