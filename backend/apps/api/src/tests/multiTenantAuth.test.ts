import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InvitationModel, OrganizationModel, UserModel } from '../models';
import { clearTestDb, createManagerAndLogin, setupTestDb, teardownTestDb, TestContext } from './testHelper';

describe('Open Self-Registration, Invitations & Multi-Tenant Isolation', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb(ctx.replSet);
  });

  beforeEach(async () => {
    await clearTestDb();
    ctx.managerToken = await createManagerAndLogin(ctx.app);
  });

  it('registers a Company Owner, auto-creates organization & settings, allows owner operations, and isolates tenants', async () => {
    // 1. Company Owner A registers
    const ownerARes = await request(ctx.app).post('/api/v1/auth/register').send({
      fullName: 'Alice Owner',
      email: 'alice@acme.io',
      password: 'StrongPassword123!',
      confirmPassword: 'StrongPassword123!',
      accountType: 'company_owner',
      companyName: 'Acme Operations',
    });

    expect(ownerARes.status).toBe(201);
    expect(ownerARes.body.data.token).toBeTruthy();
    expect(ownerARes.body.data.user.role).toBe('owner');
    expect(ownerARes.body.data.user.organizationId).toBeTruthy();
    expect(ownerARes.body.data.organization).toMatchObject({
      name: 'Acme Operations',
      status: 'active',
    });
    expect(ownerARes.body.data.organization.organizationCode).toMatch(/^ORG-/);

    const ownerAToken = ownerARes.body.data.token as string;
    const orgAId = ownerARes.body.data.organization.id as string;
    const orgACode = ownerARes.body.data.organization.organizationCode as string;

    // Duplicate email is rejected
    const dupRes = await request(ctx.app).post('/api/v1/auth/register').send({
      fullName: 'Alice Two',
      email: 'alice@acme.io',
      password: 'StrongPassword123!',
      confirmPassword: 'StrongPassword123!',
      accountType: 'company_owner',
      companyName: 'Other Org',
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('DUPLICATE');

    // Owner A can create a Pod and Brand inside Organization A (note same code as seeded/other org works!)
    const podARes = await request(ctx.app)
      .post('/api/v1/pods')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ code: 'CORE', name: 'Acme Core Pod' });
    expect(podARes.status).toBe(201);

    const brandARes = await request(ctx.app)
      .post('/api/v1/brands')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ code: 'ACME-B1', name: 'Acme Brand 1' });
    expect(brandARes.status).toBe(201);

    // Owner A can access organization dashboard
    const dashARes = await request(ctx.app)
      .get('/api/v1/reports/dashboard')
      .set('Authorization', `Bearer ${ownerAToken}`);
    expect(dashARes.status).toBe(200);
    expect(dashARes.body.data.kpis.activeBrands).toBe(1);

    // Owner A creates an invitation for an employee
    const inviteRes = await request(ctx.app)
      .post('/api/v1/organizations/invite')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({
        email: 'bob@acme.io',
        role: 'employee',
        podId: podARes.body.data._id,
        expiresInHours: 48,
      });
    expect(inviteRes.status).toBe(201);
    const inviteCode = inviteRes.body.data.code as string;
    expect(inviteCode).toMatch(/^DS-/);

    // Verify invitation succeeds before acceptance
    const verifyRes = await request(ctx.app)
      .post('/api/v1/auth/verify-invitation')
      .send({ code: inviteCode, organizationCode: orgACode });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.valid).toBe(true);
    expect(verifyRes.body.data.organizationName).toBe('Acme Operations');

    // Mismatched email for email-bound invitation is rejected
    const wrongEmailRes = await request(ctx.app).post('/api/v1/auth/register').send({
      fullName: 'Intruder',
      email: 'mallory@acme.io',
      password: 'StrongPassword123!',
      accountType: 'employee',
      invitationCode: inviteCode,
    });
    expect(wrongEmailRes.status).toBe(422);

    // Employee Bob registers using the valid invitation code (note: even if someone passes role: 'owner', it is ignored/forbidden)
    const bobRes = await request(ctx.app).post('/api/v1/auth/register').send({
      fullName: 'Bob Employee',
      email: 'bob@acme.io',
      password: 'StrongPassword123!',
      confirmPassword: 'StrongPassword123!',
      accountType: 'employee',
      invitationCode: inviteCode,
      organizationCode: orgACode,
      role: 'owner', // attempted privilege escalation must NOT grant owner role
    });
    expect(bobRes.status).toBe(201);
    expect(bobRes.body.data.user.role).toBe('employee');
    expect(bobRes.body.data.user.organizationId).toBe(orgAId);
    const bobToken = bobRes.body.data.token as string;

    // Single-use invitation cannot be reused
    const reuseRes = await request(ctx.app)
      .post('/api/v1/auth/verify-invitation')
      .send({ code: inviteCode });
    expect(reuseRes.status).toBe(422);

    // Bob (employee) cannot create org brands or invite others (RBAC enforced)
    const bobBrandRes = await request(ctx.app)
      .post('/api/v1/brands')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ code: 'ROGUE', name: 'Rogue Brand' });
    expect(bobBrandRes.status).toBe(403);

    const bobInviteRes = await request(ctx.app)
      .post('/api/v1/organizations/invite')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ email: 'x@acme.io' });
    expect(bobInviteRes.status).toBe(403);

    // Register Organization B (Owner B) with SAME Pod code 'CORE' -> allowed because tenant-scoped!
    const ownerBRes = await request(ctx.app).post('/api/v1/auth/register').send({
      fullName: 'Cara Owner',
      email: 'cara@beta.io',
      password: 'StrongPassword123!',
      accountType: 'company_owner',
      companyName: 'Beta Ops',
    });
    expect(ownerBRes.status).toBe(201);
    const ownerBToken = ownerBRes.body.data.token as string;

    const podBRes = await request(ctx.app)
      .post('/api/v1/pods')
      .set('Authorization', `Bearer ${ownerBToken}`)
      .send({ code: 'CORE', name: 'Beta Core Pod' });
    expect(podBRes.status).toBe(201);

    // Cross-organization isolation checks:
    // Owner B cannot see Org A's brands in list or by ID
    const ownerBBrands = await request(ctx.app)
      .get('/api/v1/brands')
      .set('Authorization', `Bearer ${ownerBToken}`);
    expect(ownerBBrands.status).toBe(200);
    expect(ownerBBrands.body.data).toHaveLength(0);

    const crossBrandById = await request(ctx.app)
      .get(`/api/v1/brands/${brandARes.body.data._id}`)
      .set('Authorization', `Bearer ${ownerBToken}`);
    expect(crossBrandById.status).toBe(403);

    // Legacy manager (organizationId: null) also cannot see Org A's brands
    const legacyBrandById = await request(ctx.app)
      .get(`/api/v1/brands/${brandARes.body.data._id}`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(legacyBrandById.status).toBe(403);
  });

  it('rejects invalid or expired invitation codes, supports individual users + upgrade to org, and keeps legacy users working', async () => {
    // Invalid invitation code rejected
    const badVerify = await request(ctx.app)
      .post('/api/v1/auth/verify-invitation')
      .send({ code: 'DS-INVALID-0000' });
    expect(badVerify.status).toBe(404);

    // Expired invitation rejected
    const owner = await request(ctx.app).post('/api/v1/auth/register').send({
      fullName: 'Owner Two',
      email: 'owner2@org.io',
      password: 'StrongPassword123!',
      accountType: 'company_owner',
      companyName: 'Org Two',
    });
    const inv = await request(ctx.app)
      .post('/api/v1/organizations/invite')
      .set('Authorization', `Bearer ${owner.body.data.token}`)
      .send({ email: 'late@org.io', expiresInHours: 1 });
    await InvitationModel.updateOne(
      { code: inv.body.data.code },
      { $set: { expiresAt: new Date(Date.now() - 60_000) } },
    );

    const expiredAccept = await request(ctx.app).post('/api/v1/auth/accept-invitation').send({
      code: inv.body.data.code,
      fullName: 'Late User',
      email: 'late@org.io',
      password: 'StrongPassword123!',
    });
    expect(expiredAccept.status).toBe(422);

    // Individual registration works & is isolated from legacy org data
    const indRes = await request(ctx.app).post('/api/v1/auth/register').send({
      fullName: 'Solo Planner',
      email: 'solo@ind.io',
      password: 'StrongPassword123!',
      accountType: 'individual',
    });
    expect(indRes.status).toBe(201);
    expect(indRes.body.data.user.role).toBe('individual');
    expect(indRes.body.data.user.organizationId).toBeNull();
    const indToken = indRes.body.data.token as string;

    // Individual user cannot access organization endpoints before creating/joining an org
    const indBrands = await request(ctx.app)
      .get('/api/v1/brands')
      .set('Authorization', `Bearer ${indToken}`);
    expect(indBrands.status).toBe(403);

    // Individual user can create an organization via POST /organizations/create and become Owner
    const orgUpgradeRes = await request(ctx.app)
      .post('/api/v1/organizations/create')
      .set('Authorization', `Bearer ${indToken}`)
      .send({ name: 'Solo Studio' });
    expect(orgUpgradeRes.status).toBe(201);
    expect(orgUpgradeRes.body.data.user.role).toBe('owner');
    expect(orgUpgradeRes.body.data.organization.name).toBe('Solo Studio');
    const upgradedToken = orgUpgradeRes.body.data.token as string;

    const soloBrands = await request(ctx.app)
      .get('/api/v1/brands')
      .set('Authorization', `Bearer ${upgradedToken}`);
    expect(soloBrands.status).toBe(200);

    // Backward compatibility: existing provisioned user without organizationId still logs in & works
    const legacyHash = await bcrypt.hash('LegacyPass123!', 8);
    await UserModel.create({
      email: 'legacy.manager@datastraw.local',
      name: 'Legacy Provisioned Manager',
      passwordHash: legacyHash,
      role: 'manager',
      isActive: true,
    });
    const legacyLogin = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'legacy.manager@datastraw.local', password: 'LegacyPass123!' });
    expect(legacyLogin.status).toBe(200);
    expect(legacyLogin.body.data.user.role).toBe('manager');
    expect(legacyLogin.body.data.user.organizationId).toBeNull();

    // Ensure OrganizationModel count matches the 2 organizations created in this test
    const orgCount = await OrganizationModel.countDocuments({});
    expect(orgCount).toBe(2);
  });
});
