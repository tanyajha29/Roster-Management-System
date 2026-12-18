import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { UserModel } from '../models';
import { clearTestDb, createManagerAndLogin, setupTestDb, teardownTestDb, TestContext } from './testHelper';

describe('Master Data, Auth & RBAC APIs', () => {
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

  it('authenticates, protects routes, invalidates JWT on logout, and enforces RBAC', async () => {
    const unauth = await request(ctx.app).get('/api/v1/employees');
    expect(unauth.status).toBe(401);
    expect(unauth.body.error.code).toBe('UNAUTHENTICATED');

    // Create pod + two employees + pod_lead & employee user accounts
    const podA = await request(ctx.app)
      .post('/api/v1/pods')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'POD-A', name: 'Pod A' });
    expect(podA.status).toBe(201);

    const podB = await request(ctx.app)
      .post('/api/v1/pods')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'POD-B', name: 'Pod B' });
    expect(podB.status).toBe(201);

    const emp1 = await request(ctx.app)
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        employeeCode: 'E001',
        name: 'Emp One',
        email: 'e001@test.local',
        podId: podA.body.data._id,
        startDate: '2026-01-01',
      });
    expect(emp1.status).toBe(201);

    const emp2 = await request(ctx.app)
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        employeeCode: 'E002',
        name: 'Emp Two',
        email: 'e002@test.local',
        podId: podB.body.data._id,
        startDate: '2026-01-01',
      });
    expect(emp2.status).toBe(201);

    const hash = await bcrypt.hash('Pass123!', 8);
    await UserModel.create([
      {
        email: 'lead@test.local',
        name: 'Pod Lead A',
        passwordHash: hash,
        role: 'pod_lead',
        podId: podA.body.data._id,
        employeeId: emp1.body.data._id,
        isActive: true,
      },
      {
        email: 'emp@test.local',
        name: 'Emp One',
        passwordHash: hash,
        role: 'employee',
        podId: podA.body.data._id,
        employeeId: emp1.body.data._id,
        isActive: true,
      },
    ]);

    const leadLogin = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'lead@test.local', password: 'Pass123!' });
    expect(leadLogin.status).toBe(200);
    const leadToken = leadLogin.body.data.token as string;
    expect(leadLogin.body.data.user.passwordHash).toBeUndefined();

    // Pod lead can list only Pod A employees, and cannot create pods
    const leadEmps = await request(ctx.app)
      .get('/api/v1/employees')
      .set('Authorization', `Bearer ${leadToken}`);
    expect(leadEmps.status).toBe(200);
    expect(leadEmps.body.data).toHaveLength(1);
    expect(leadEmps.body.data[0].employeeCode).toBe('E001');

    const leadCreatePod = await request(ctx.app)
      .post('/api/v1/pods')
      .set('Authorization', `Bearer ${leadToken}`)
      .send({ code: 'POD-X', name: 'Forbidden' });
    expect(leadCreatePod.status).toBe(403);
    expect(leadCreatePod.body.error.code).toBe('FORBIDDEN');

    // Employee can read own record, forbidden from reading E002
    const empLogin = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'emp@test.local', password: 'Pass123!' });
    const empToken = empLogin.body.data.token as string;

    const ownRes = await request(ctx.app)
      .get(`/api/v1/employees/${emp1.body.data._id}`)
      .set('Authorization', `Bearer ${empToken}`);
    expect(ownRes.status).toBe(200);

    const otherRes = await request(ctx.app)
      .get(`/api/v1/employees/${emp2.body.data._id}`)
      .set('Authorization', `Bearer ${empToken}`);
    expect(otherRes.status).toBe(403);

    // Logout invalidates token immediately
    const logoutRes = await request(ctx.app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${empToken}`);
    expect(logoutRes.status).toBe(200);

    const afterLogout = await request(ctx.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${empToken}`);
    expect(afterLogout.status).toBe(401);
  });

  it('enforces pod lead integrity, unique brand-process, assignment overlap, and invalid ObjectId rejection', async () => {
    const badId = await request(ctx.app)
      .get('/api/v1/employees/not-an-object-id')
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(badId.status).toBe(400);
    expect(badId.body.error.code).toBe('INVALID_ID');

    const podA = (await request(ctx.app)
      .post('/api/v1/pods')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'POD-A', name: 'Pod A' })).body.data;
    const podB = (await request(ctx.app)
      .post('/api/v1/pods')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'POD-B', name: 'Pod B' })).body.data;

    const empB = (await request(ctx.app)
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ employeeCode: 'E010', name: 'B Member', email: 'b10@test.local', podId: podB._id, startDate: '2026-01-01' })).body.data;

    // Cannot assign Pod B employee as Pod A lead
    const badLead = await request(ctx.app)
      .post(`/api/v1/pods/${podA._id}/assign-lead`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ podLeadEmployeeId: empB._id });
    expect(badLead.status).toBe(422);
    expect(badLead.body.error.code).toBe('BUSINESS_RULE');

    const brand = (await request(ctx.app)
      .post('/api/v1/brands')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'BR-X', name: 'Brand X' })).body.data;
    const proc = (await request(ctx.app)
      .post('/api/v1/processes')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'PR-X', name: 'Process X' })).body.data;

    const bp1 = await request(ctx.app)
      .post('/api/v1/brand-processes')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ brandId: brand._id, processId: proc._id });
    expect(bp1.status).toBe(201);

    const bpDup = await request(ctx.app)
      .post('/api/v1/brand-processes')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ brandId: brand._id, processId: proc._id });
    expect(bpDup.status).toBe(409);
    expect(bpDup.body.error.code).toBe('DUPLICATE');

    // Reject partial shift window
    const partialShift = await request(ctx.app)
      .post('/api/v1/assignments')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        employeeId: empB._id,
        brandProcessId: bp1.body.data._id,
        effectiveFrom: '2026-01-01',
        shiftStart: '09:00',
      });
    expect(partialShift.status).toBe(400);
    expect(partialShift.body.error.code).toBe('VALIDATION_ERROR');

    // Valid assignment + overlapping duplicate check
    const asg1 = await request(ctx.app)
      .post('/api/v1/assignments')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        employeeId: empB._id,
        brandProcessId: bp1.body.data._id,
        effectiveFrom: '2026-01-01',
        effectiveTo: '2026-12-31',
        shiftStart: '09:00',
        shiftEnd: '17:00',
      });
    expect(asg1.status).toBe(201);

    const asgOverlap = await request(ctx.app)
      .post('/api/v1/assignments')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        employeeId: empB._id,
        brandProcessId: bp1.body.data._id,
        effectiveFrom: '2026-06-01',
      });
    expect(asgOverlap.status).toBe(409);
    expect(asgOverlap.body.error.code).toBe('DUPLICATE');
  });
});
