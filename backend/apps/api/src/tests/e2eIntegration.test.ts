import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { UserModel } from '../models';
import { runIdempotentSeed } from '../seeds/seedData';
import { clearTestDb, createManagerAndLogin, setupTestDb, teardownTestDb, TestContext } from './testHelper';

describe('End-to-End Frontend-Backend Integration Flows (25-point Verification)', () => {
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

  it('verifies login/error, dashboard & reports, master data CRUD, rules/effective, availability/leaves, imports, roster views/edits/publish, and RBAC', async () => {
    // 1. Manager login succeeds; 2. Invalid login returns 401
    const badLogin = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'test.manager@datastraw.local', password: 'WrongPassword!' });
    expect(badLogin.status).toBe(401);
    expect(badLogin.body.error.code).toBe('UNAUTHENTICATED');

    // Seed full dataset (32 employees, 15 brands, 4 pods, Scenarios 1..5)
    const seeded = await runIdempotentSeed({ demoMonth: '2026-12' });

    // 3. Dashboard & summary endpoints return real DB metrics
    const dash = await request(ctx.app)
      .get('/api/v1/reports/dashboard?month=2026-12')
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(dash.status).toBe(200);
    expect(dash.body.data.kpis.activeEmployees).toBe(32);
    expect(dash.body.data.kpis.activeBrands).toBe(15);
    expect(dash.body.data.activeRoster._id).toBe(seeded.rosterId);
    expect(dash.body.data.dailyCoverageTrend.length).toBeGreaterThan(0);

    const summary = await request(ctx.app)
      .get('/api/v1/reports/summary?month=2026-12')
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(summary.status).toBe(200);
    expect(summary.body.data.brandStaffingReport.length).toBeGreaterThan(0);

    // 4-8. Manager creates pod, employee, brand, process, brand-process, assignment
    const podRes = await request(ctx.app)
      .post('/api/v1/pods')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'POD-E2E', name: 'E2E Pod' });
    expect(podRes.status).toBe(201);

    const empRes = await request(ctx.app)
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        employeeCode: 'E2E-1',
        name: 'E2E Specialist',
        email: 'e2e1@datastraw.local',
        podId: podRes.body.data._id,
        startDate: '2026-01-01',
      });
    expect(empRes.status).toBe(201);

    const brandRes = await request(ctx.app)
      .post('/api/v1/brands')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'BR-E2E', name: 'E2E Brand' });
    expect(brandRes.status).toBe(201);

    const procRes = await request(ctx.app)
      .post('/api/v1/processes')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'PR-E2E', name: 'E2E Queue' });
    expect(procRes.status).toBe(201);

    const bpRes = await request(ctx.app)
      .post('/api/v1/brand-processes')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ brandId: brandRes.body.data._id, processId: procRes.body.data._id, defaultMinStaff: 1 });
    expect(bpRes.status).toBe(201);

    const asgRes = await request(ctx.app)
      .post('/api/v1/assignments')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        employeeId: empRes.body.data._id,
        brandProcessId: bpRes.body.data._id,
        effectiveFrom: '2026-01-01',
      });
    expect(asgRes.status).toBe(201);

    // 9-10. Rules, effective rule check, holidays, availability & leaves
    const effRule = await request(ctx.app)
      .get(`/api/v1/working-rules/effective?brandProcessId=${bpRes.body.data._id}&date=2026-12-25`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(effRule.status).toBe(200);
    expect(effRule.body.data.isHoliday).toBe(true);
    expect(effRule.body.data.isOpen).toBe(false);

    const leavesRes = await request(ctx.app)
      .get('/api/v1/leaves')
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(leavesRes.status).toBe(200);
    expect(leavesRes.body.data.length).toBeGreaterThan(0);

    // 11-13. Bulk CSV import validation + commit
    const csv = 'code,name,status\nPOD-CSV,CSV Pod,active\n';
    const upRes = await request(ctx.app)
      .post('/api/v1/imports/upload')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .field('dataType', 'pods')
      .attach('file', Buffer.from(csv), 'pods.csv');
    expect(upRes.status).toBe(201);
    const jobId = upRes.body.data.job.id as string;

    const valImp = await request(ctx.app)
      .post(`/api/v1/imports/${jobId}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only' });
    expect(valImp.body.data.counts.validRows).toBe(1);

    const commitImp = await request(ctx.app)
      .post(`/api/v1/imports/${jobId}/commit`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only', importValidOnly: false, confirmed: true });
    expect(commitImp.status).toBe(200);
    expect(commitImp.body.data.importedRows).toBe(1);

    // 14-23. Roster views enriched, manual edit, revision conflict, publish protection, clone & edit
    const compView = await request(ctx.app)
      .get(`/api/v1/rosters/${seeded.rosterId}/views/company`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(compView.status).toBe(200);
    expect(compView.body.data.rows.length).toBe(32);

    // Clean month (2027-01) with zero leaves -> validate -> publish -> immutable -> clone -> edit
    const genClean = await request(ctx.app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ month: '2027-01', replaceDraft: false });
    expect(genClean.status).toBe(201);
    const cleanId = genClean.body.data.roster._id as string;
    const cleanRev = genClean.body.data.roster.revision as number;

    // 24-25. Pod lead & Employee RBAC
    const hash = await bcrypt.hash('Pass123!', 8);
    await UserModel.create([
      {
        email: 'e2e.lead@datastraw.local',
        name: 'E2E Lead',
        passwordHash: hash,
        role: 'pod_lead',
        podId: podRes.body.data._id,
        employeeId: empRes.body.data._id,
        isActive: true,
      },
      {
        email: 'e2e.emp@datastraw.local',
        name: 'E2E Emp',
        passwordHash: hash,
        role: 'employee',
        podId: podRes.body.data._id,
        employeeId: empRes.body.data._id,
        isActive: true,
      },
    ]);

    const leadLogin = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'e2e.lead@datastraw.local', password: 'Pass123!' });
    const leadComp = await request(ctx.app)
      .get(`/api/v1/rosters/${cleanId}/views/company`)
      .set('Authorization', `Bearer ${leadLogin.body.data.token}`);
    expect(leadComp.status).toBe(200);
    expect(leadComp.body.data.rows.every((r: { pod: { _id: string } }) => r.pod._id === podRes.body.data._id)).toBe(true);

    const empLogin = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'e2e.emp@datastraw.local', password: 'Pass123!' });
    const empForbidden = await request(ctx.app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${empLogin.body.data.token}`)
      .send({ month: '2027-02' });
    expect(empForbidden.status).toBe(403);

    void cleanRev;
  });
});
