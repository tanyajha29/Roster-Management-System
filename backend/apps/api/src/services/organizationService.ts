import crypto from 'crypto';
import {
  AppError,
  OrganizationSummary,
} from '@datastraw/contracts';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import { withTransaction } from '../config/db';
import { getEnv } from '../config/env';
import { AuthUser, JwtPayload } from '../middleware/auth';
import {
  InvitationDoc,
  InvitationModel,
  OrganizationDoc,
  OrganizationModel,
  PodModel,
  UserModel,
} from '../models';
import { recordAuditEvent } from './auditService';
import { getOrCreateSettings } from './settingsService';

export function toOrganizationSummary(org: OrganizationDoc): OrganizationSummary {
  return {
    id: org._id.toString(),
    organizationCode: org.organizationCode,
    name: org.name,
    slug: org.slug,
    status: org.status,
  };
}

function slugifyName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || 'org';
}

function generateOrganizationCode(): string {
  const token = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `ORG-${token}`;
}

function generateInvitationCode(): string {
  const token = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `DS-${token.slice(0, 4)}-${token.slice(4, 8)}`;
}

export async function createOrganizationInternal(
  params: { name: string; ownerUserId: Types.ObjectId | null },
  session: mongoose.ClientSession,
): Promise<OrganizationDoc> {
  const baseSlug = slugifyName(params.name);
  const suffix = crypto.randomBytes(2).toString('hex');
  const slug = `${baseSlug}-${suffix}`;
  const organizationCode = generateOrganizationCode();

  const [created] = await OrganizationModel.create(
    [
      {
        name: params.name.trim(),
        slug,
        organizationCode,
        ownerUserId: params.ownerUserId,
        status: 'active',
      },
    ],
    { session },
  );

  // Initialize isolated organization settings document
  await getOrCreateSettings(session, created._id);

  return created.toObject() as unknown as OrganizationDoc;
}

export async function createOrganizationForUser(
  input: { name: string },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const user = await UserModel.findById(actor.id).session(session);
    if (!user || !user.isActive || user.status === 'inactive') {
      throw new AppError('UNAUTHENTICATED', 'Active user account required');
    }
    if (user.organizationId) {
      throw new AppError('BUSINESS_RULE', 'Your account already belongs to an organization');
    }

    const org = await createOrganizationInternal(
      { name: input.name, ownerUserId: user._id },
      session,
    );

    user.organizationId = org._id;
    user.role = 'owner';
    user.tokenVersion += 1;
    await user.save({ session });

    await recordAuditEvent(
      {
        organizationId: org._id,
        actor: {
          id: user._id.toString(),
          email: user.email,
          role: 'owner',
          organizationId: org._id.toString(),
        },
        action: 'ORG_CREATE',
        entityType: 'organization',
        entityId: org._id.toString(),
        requestId,
        summary: `Created organization ${org.name} (${org.organizationCode})`,
        metadata: { organizationCode: org.organizationCode },
      },
      session,
    );

    const env = getEnv();
    const payload: JwtPayload = {
      sub: user._id.toString(),
      role: 'owner',
      orgId: org._id.toString(),
      tv: user.tokenVersion,
    };
    const token = jwt.sign(payload, env.JWT_SECRET, {
      expiresIn: env.JWT_EXPIRY as jwt.SignOptions['expiresIn'],
    });

    return {
      token,
      expiresIn: env.JWT_EXPIRY,
      user: {
        id: user._id.toString(),
        email: user.email,
        name: user.name,
        role: 'owner' as const,
        organizationId: org._id.toString(),
        employeeId: user.employeeId ? user.employeeId.toString() : null,
        podId: user.podId ? user.podId.toString() : null,
        isActive: user.isActive,
      },
      organization: toOrganizationSummary(org),
    };
  });
}

export async function getCurrentOrganization(actor: AuthUser): Promise<OrganizationSummary | null> {
  if (!actor.organizationId) {
    return null;
  }
  const org = await OrganizationModel.findById(actor.organizationId).lean();
  if (!org) {
    return null;
  }
  return toOrganizationSummary(org as unknown as OrganizationDoc);
}

export async function createInvitation(
  input: { email?: string | null; role?: 'employee' | 'pod_lead'; podId?: string | null; expiresInHours?: number },
  actor: AuthUser,
  requestId: string,
) {
  if (!actor.organizationId) {
    throw new AppError('BUSINESS_RULE', 'You must belong to an organization to invite employees');
  }
  const orgId = new Types.ObjectId(actor.organizationId);

  return withTransaction(async (session) => {
    const org = await OrganizationModel.findOne({ _id: orgId, status: 'active' }).session(session).lean();
    if (!org) {
      throw new AppError('NOT_FOUND', 'Organization not found or inactive');
    }

    if (input.podId) {
      const pod = await PodModel.findOne({ _id: input.podId, organizationId: orgId, status: 'active' })
        .session(session)
        .lean();
      if (!pod) {
        throw new AppError('NOT_FOUND', 'Referenced pod not found in your organization');
      }
    }

    const code = generateInvitationCode();
    const expiresInHours = input.expiresInHours ?? 72;
    const expiresAt = new Date(Date.now() + expiresInHours * 3600 * 1000);
    const role = input.role === 'pod_lead' ? 'pod_lead' : 'employee';

    const [created] = await InvitationModel.create(
      [
        {
          organizationId: orgId,
          code,
          email: input.email ? input.email.toLowerCase().trim() : null,
          role,
          podId: input.podId ? new Types.ObjectId(input.podId) : null,
          status: 'pending',
          expiresAt,
          invitedBy: new Types.ObjectId(actor.id),
        },
      ],
      { session },
    );

    await recordAuditEvent(
      {
        organizationId: orgId,
        actor,
        action: 'ORG_INVITE',
        entityType: 'invitation',
        entityId: created._id.toString(),
        requestId,
        summary: `Created ${role} invitation ${code}${created.email ? ` for ${created.email}` : ''}`,
        metadata: { code, role, email: created.email, expiresAt },
      },
      session,
    );

    return {
      id: created._id.toString(),
      organizationId: orgId.toString(),
      organizationCode: org.organizationCode,
      organizationName: org.name,
      code: created.code,
      email: created.email ?? null,
      role: created.role,
      podId: created.podId ? created.podId.toString() : null,
      status: created.status,
      expiresAt: created.expiresAt.toISOString(),
      createdAt: created.createdAt.toISOString(),
    };
  });
}

export async function listInvitations(actor: AuthUser) {
  if (!actor.organizationId) {
    return [];
  }
  const now = new Date();
  await InvitationModel.updateMany(
    { organizationId: new Types.ObjectId(actor.organizationId), status: 'pending', expiresAt: { $lte: now } },
    { $set: { status: 'expired' } },
  );
  const docs = await InvitationModel.find({ organizationId: new Types.ObjectId(actor.organizationId) })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();

  return docs.map((d) => ({
    id: d._id.toString(),
    organizationId: d.organizationId.toString(),
    code: d.code,
    email: d.email ?? null,
    role: d.role,
    podId: d.podId ? d.podId.toString() : null,
    status: d.status,
    expiresAt: d.expiresAt.toISOString(),
    acceptedAt: d.acceptedAt ? d.acceptedAt.toISOString() : null,
    createdAt: d.createdAt.toISOString(),
  }));
}

export async function revokeInvitation(
  invitationId: string,
  actor: AuthUser,
  requestId: string,
) {
  if (!actor.organizationId) {
    throw new AppError('FORBIDDEN', 'Organization context required');
  }
  const orgId = new Types.ObjectId(actor.organizationId);

  return withTransaction(async (session) => {
    const inv = await InvitationModel.findOneAndUpdate(
      { _id: invitationId, organizationId: orgId, status: 'pending' },
      { $set: { status: 'revoked', revokedBy: new Types.ObjectId(actor.id), revokedAt: new Date() } },
      { new: true, session },
    ).lean();

    if (!inv) {
      throw new AppError('NOT_FOUND', 'Pending invitation not found in your organization');
    }

    await recordAuditEvent(
      {
        organizationId: orgId,
        actor,
        action: 'ORG_INVITE_REVOKE',
        entityType: 'invitation',
        entityId: inv._id.toString(),
        requestId,
        summary: `Revoked invitation ${inv.code}`,
      },
      session,
    );

    return {
      id: inv._id.toString(),
      code: inv.code,
      status: inv.status,
    };
  });
}

export async function verifyInvitationCode(input: {
  code: string;
  organizationCode?: string;
}): Promise<{
  valid: true;
  code: string;
  organizationId: string;
  organizationCode: string;
  organizationName: string;
  role: 'employee' | 'pod_lead';
  emailRestricted: boolean;
  email: string | null;
  expiresAt: string;
}> {
  const normalizedCode = input.code.trim().toUpperCase();
  const inv = await InvitationModel.findOne({ code: normalizedCode }).lean();
  if (!inv) {
    throw new AppError('NOT_FOUND', 'Invitation code not found');
  }
  if (inv.status === 'accepted') {
    throw new AppError('BUSINESS_RULE', 'This invitation code has already been used');
  }
  if (inv.status === 'revoked') {
    throw new AppError('BUSINESS_RULE', 'This invitation code has been revoked');
  }
  if (inv.status === 'expired' || inv.expiresAt.getTime() <= Date.now()) {
    await InvitationModel.updateOne({ _id: inv._id, status: 'pending' }, { $set: { status: 'expired' } });
    throw new AppError('BUSINESS_RULE', 'This invitation code has expired');
  }

  const org = await OrganizationModel.findById(inv.organizationId).lean();
  if (!org || org.status !== 'active') {
    throw new AppError('BUSINESS_RULE', 'The organization for this invitation is inactive');
  }

  if (
    input.organizationCode &&
    org.organizationCode.toUpperCase() !== input.organizationCode.trim().toUpperCase() &&
    org._id.toString() !== input.organizationCode.trim()
  ) {
    throw new AppError('BUSINESS_RULE', 'Invitation code does not match the specified organization');
  }

  return {
    valid: true,
    code: inv.code,
    organizationId: org._id.toString(),
    organizationCode: org.organizationCode,
    organizationName: org.name,
    role: inv.role,
    emailRestricted: Boolean(inv.email),
    email: inv.email ?? null,
    expiresAt: inv.expiresAt.toISOString(),
  };
}

export async function consumeInvitationAtomically(
  params: {
    code: string;
    organizationCode?: string;
    email: string;
    acceptedByUserId: Types.ObjectId;
  },
  session: mongoose.ClientSession,
): Promise<{ invitation: InvitationDoc; organization: OrganizationDoc }> {
  const normalizedCode = params.code.trim().toUpperCase();
  const now = new Date();

  const inv = await InvitationModel.findOneAndUpdate(
    {
      code: normalizedCode,
      status: 'pending',
      expiresAt: { $gt: now },
    },
    {
      $set: {
        status: 'accepted',
        acceptedBy: params.acceptedByUserId,
        acceptedAt: now,
      },
    },
    { new: true, session },
  ).lean();

  if (!inv) {
    const existing = await InvitationModel.findOne({ code: normalizedCode }).session(session).lean();
    if (!existing) {
      throw new AppError('NOT_FOUND', 'Invalid invitation code');
    }
    if (existing.status === 'accepted') {
      throw new AppError('BUSINESS_RULE', 'Invitation code has already been used');
    }
    if (existing.status === 'revoked') {
      throw new AppError('BUSINESS_RULE', 'Invitation code has been revoked');
    }
    throw new AppError('BUSINESS_RULE', 'Invitation code has expired');
  }

  if (inv.email && inv.email.toLowerCase() !== params.email.toLowerCase().trim()) {
    throw new AppError(
      'BUSINESS_RULE',
      `This invitation was issued specifically for ${inv.email}`,
    );
  }

  const org = await OrganizationModel.findOne({ _id: inv.organizationId, status: 'active' })
    .session(session)
    .lean();
  if (!org) {
    throw new AppError('BUSINESS_RULE', 'Organization not found or inactive');
  }

  if (
    params.organizationCode &&
    org.organizationCode.toUpperCase() !== params.organizationCode.trim().toUpperCase() &&
    org._id.toString() !== params.organizationCode.trim()
  ) {
    throw new AppError('BUSINESS_RULE', 'Invitation code does not belong to the provided organization');
  }

  return {
    invitation: inv as unknown as InvitationDoc,
    organization: org as unknown as OrganizationDoc,
  };
}
