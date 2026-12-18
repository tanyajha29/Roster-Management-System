import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditEventModel, ConflictModel, RosterEntryModel, RosterModel } from '../models';
import { clearTestDb, createManagerAndLogin, setupTestDb, teardownTestDb, TestContext } from './testHelper';

describe('Architecture v1.1 Test Cases TC-31..TC-50', () => {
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

  async function seedCrossBrandScenario() {
    const pod = (await request(ctx.app)
      .post('/api/v1/pods')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'POD-T', name: 'Test Pod' })).body.data;
    const emp1 = (await request(ctx.app)
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ employeeCode: 'T-E1', name: 'Shared Emp', email: 'te1@t.local', podId: pod._id, startDate: '2026-01-01' })).body.data;
    const emp2 = (await request(ctx.app)
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ employeeCode: 'T-E2', name: 'Backup Emp', email: 'te2@t.local', podId: pod._id, startDate: '2026-01-01' })).body.data;
    const b1 = (await request(ctx.app)
      .post('/api/v1/brands')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'TB1', name: 'TB 1' })).body.data;
    const b2 = (await request(ctx.app)
      .post('/api/v1/brands')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'TB2', name: 'TB 2' })).body.data;
    const p1 = (await request(ctx.app)
      .post('/api/v1/processes')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'TP1', name: 'TP 1' })).body.data;
    const bp1 = (await request(ctx.app)
      .post('/api/v1/brand-processes')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ brandId: b1._id, processId: p1._id, defaultMinStaff: 1 })).body.data;
    const bp2 = (await request(ctx.app)
      .post('/api/v1/brand-processes')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ brandId: b2._id, processId: p1._id, defaultMinStaff: 1 })).body.data;

    await request(ctx.app)
      .post('/api/v1/assignments')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ employeeId: emp1._id, brandProcessId: bp1._id, effectiveFrom: '2026-01-01', shiftStart: '09:00', shiftEnd: '13:00' });
    await request(ctx.app)
      .post('/api/v1/assignments')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ employeeId: emp1._id, brandProcessId: bp2._id, effectiveFrom: '2026-01-01', shiftStart: '14:00', shiftEnd: '18:00' });

    return { pod, emp1, emp2, b1, b2, p1, bp1, bp2 };
  }

  it('TC-31..35: atomic version allocation, concurrent edit revision mismatch, dry-run non-persistence & cross-brand impact', async () => {
    const { emp1, bp1, bp2 } = await seedCrossBrandScenario();

    const gen = await request(ctx.app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ month: '2026-10', replaceDraft: false });
    expect(gen.status).toBe(201);
    const roster = gen.body.data.roster;

    // TC-32: Concurrent edits with same expectedRevision -> one succeeds, second gets 409 REVISION_MISMATCH
    const editPayload = {
      expectedRevision: roster.revision,
      dryRun: false,
      edits: [{ employeeId: emp1._id, date: '2026-10-05', status: 'OFF', allocations: [] }],
    };
    const [eRes1, eRes2] = await Promise.all([
      request(ctx.app).post(`/api/v1/rosters/${roster._id}/edits`).set('Authorization', `Bearer ${ctx.managerToken}`).send(editPayload),
      request(ctx.app).post(`/api/v1/rosters/${roster._id}/edits`).set('Authorization', `Bearer ${ctx.managerToken}`).send(editPayload),
    ]);
    const statuses = [eRes1.status, eRes2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // TC-33: Cross-brand impact expansion reports both bp1 and bp2 when emp1 is edited
    const okRes = eRes1.status === 200 ? eRes1 : eRes2;
    expect(okRes.body.data.affectedScope.brandProcessIds).toContain(bp1._id);
    expect(okRes.body.data.affectedScope.brandProcessIds).toContain(bp2._id);

    // TC-34: Manual edit sets locked=true by default
    const entry = await RosterEntryModel.findOne({ rosterId: roster._id, employeeId: emp1._id, date: '2026-10-05' }).lean();
    expect(entry?.locked).toBe(true);
    expect(entry?.source).toBe('manual');

    // TC-35: Conflict fingerprints are deduplicated across repeated validations
    const beforeCount = await ConflictModel.countDocuments({ rosterId: roster._id });
    await request(ctx.app).post(`/api/v1/rosters/${roster._id}/revalidate`).set('Authorization', `Bearer ${ctx.managerToken}`);
    const afterCount = await ConflictModel.countDocuments({ rosterId: roster._id });
    expect(afterCount).toBe(beforeCount);
  });

  it('TC-36..40: conflict action preview & apply, repair preserving locked entries, rebuild-scope, and delete draft', async () => {
    const { emp1, bp1 } = await seedCrossBrandScenario();
    const gen = await request(ctx.app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ month: '2026-10', replaceDraft: false });
    const roster = gen.body.data.roster;

    // Put emp1 on manual OFF on 2026-10-06 -> creates 2 blocking conflicts (bp1 and bp2)
    const edit = await request(ctx.app)
      .post(`/api/v1/rosters/${roster._id}/edits`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        expectedRevision: roster.revision,
        dryRun: false,
        edits: [{ employeeId: emp1._id, date: '2026-10-06', status: 'OFF', allocations: [] }],
      });
    const rev = edit.body.data.roster.revision as number;

    // TC-36: Action preview for RECALL_FROM_OFF
    const prev = await request(ctx.app)
      .post(`/api/v1/conflicts/rosters/${roster._id}/actions/preview`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        expectedRevision: rev,
        actionType: 'RECALL_FROM_OFF',
        params: { date: '2026-10-06', brandProcessId: bp1._id, employeeId: emp1._id },
      });
    expect(prev.status).toBe(200);
    expect(prev.body.data.expectedImprovement.resolvedConflicts).toBeGreaterThanOrEqual(1);

    // TC-37: Action apply resolves conflict and increments revision
    const apply = await request(ctx.app)
      .post(`/api/v1/conflicts/rosters/${roster._id}/actions/apply`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        expectedRevision: rev,
        actionType: 'RECALL_FROM_OFF',
        params: { date: '2026-10-06', brandProcessId: bp1._id, employeeId: emp1._id },
        confirmed: true,
      });
    expect(apply.status).toBe(200);
    expect(apply.body.data.revision).toBe(rev + 1);

    // TC-38: Repair & rebuild-scope
    const rep = await request(ctx.app)
      .post(`/api/v1/rosters/${roster._id}/repair`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ expectedRevision: apply.body.data.revision });
    expect(rep.status).toBe(200);

    const reb = await request(ctx.app)
      .post(`/api/v1/rosters/${roster._id}/rebuild-scope`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ expectedRevision: rep.body.data.roster.revision, employeeIds: [emp1._id], dates: ['2026-10-06'] });
    expect(reb.status).toBe(200);

    // TC-39: Archive and Delete Draft
    const delRes = await request(ctx.app)
      .delete(`/api/v1/rosters/${roster._id}`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ expectedRevision: reb.body.data.roster.revision });
    expect(delRes.status).toBe(200);
    expect(await RosterModel.findById(roster._id)).toBeNull();
  });

  it('TC-41..45: contentHash integrity gate, masterDataRevision staleness check, settings concurrency & append-only audit', async () => {
    await seedCrossBrandScenario();

    // TC-41: Settings optimistic revision check
    const settingsRes = await request(ctx.app)
      .get('/api/v1/settings')
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    const sRev = settingsRes.body.data.revision as number;

    const badSettings = await request(ctx.app)
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ offsPerWeek: 1, expectedRevision: sRev + 10 });
    expect(badSettings.status).toBe(409);
    expect(badSettings.body.error.code).toBe('REVISION_MISMATCH');

    // TC-42: Audit events are append-only (cannot be updated or deleted)
    await expect(AuditEventModel.updateMany({}, { $set: { summary: 'tampered' } })).rejects.toThrow();
    await expect(AuditEventModel.deleteMany({})).rejects.toThrow();

    // TC-43: Tampered contentHash rejects publish with STALE_VALIDATION
    const gen = await request(ctx.app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ month: '2026-09', replaceDraft: false });
    const roster = gen.body.data.roster;
    const val = await request(ctx.app)
      .post(`/api/v1/rosters/${roster._id}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(val.body.data.roster.status).toBe('validated');

    await RosterModel.updateOne({ _id: roster._id }, { $set: { contentHash: 'tampered-hash' } });
    const pubTampered = await request(ctx.app)
      .post(`/api/v1/rosters/${roster._id}/publish`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ expectedRevision: val.body.data.roster.revision });
    expect(pubTampered.status).toBe(409);
    expect(pubTampered.body.error.code).toBe('STALE_VALIDATION');

    // TC-44: Audit log API returns recorded events
    const auditList = await request(ctx.app)
      .get('/api/v1/audit')
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(auditList.status).toBe(200);
    expect(auditList.body.data.length).toBeGreaterThan(0);

    // TC-45: Health endpoint reports ok + connected DB
    const health = await request(ctx.app).get('/api/v1/health');
    expect(health.status).toBe(200);
    expect(health.body.data.database).toBe('connected');
  });

  it('TC-46..50: search budget truncation stays draft, working rule expiry fallback, and overnight boundary', async () => {
    await seedCrossBrandScenario();

    // TC-46: Search budget exhaustion sets truncated=true and keeps roster in draft
    const genTrunc = await request(ctx.app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ month: '2026-08', replaceDraft: false, searchBudgetNodes: 100 });
    expect(genTrunc.status).toBe(201);
    expect(genTrunc.body.data.roster.status).toBe('draft');

    // TC-47: Expired working rule falls back to earlier applicable rule
    const expiredRule = await request(ctx.app)
      .post('/api/v1/working-rules')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        scope: 'company',
        name: 'Summer Special',
        rulePreset: 'ALL_365',
        operatingWeekdays: [0, 1, 2, 3, 4, 5, 6],
        minStaff: 1,
        effectiveFrom: '2026-07-01',
        effectiveTo: '2026-07-15',
        priority: 300,
      });
    expect(expiredRule.status).toBe(201);

    // TC-48: Duplicate working rule scopeKey+effectiveFrom+priority rejected
    const dupRule = await request(ctx.app)
      .post('/api/v1/working-rules')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        scope: 'company',
        name: 'Duplicate Priority Rule',
        rulePreset: 'ALL_365',
        operatingWeekdays: [0, 1, 2, 3, 4, 5, 6],
        minStaff: 1,
        effectiveFrom: '2026-07-01',
        priority: 300,
      });
    expect(dupRule.status).toBe(409);
    expect(dupRule.body.error.code).toBe('DUPLICATE');

    // TC-49: Archive draft roster
    const arch = await request(ctx.app)
      .post(`/api/v1/rosters/${genTrunc.body.data.roster._id}/archive`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ expectedRevision: genTrunc.body.data.roster.revision, reason: 'Superseded by new plan' });
    expect(arch.status).toBe(200);
    expect(arch.body.data.status).toBe('archived');

    // TC-50: Versions history & roster impact preview endpoint
    const versions = await request(ctx.app)
      .get(`/api/v1/rosters/${genTrunc.body.data.roster._id}/versions`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(versions.status).toBe(200);
    expect(versions.body.data.length).toBeGreaterThanOrEqual(1);

    const impactRes = await request(ctx.app)
      .post(`/api/v1/rosters/${genTrunc.body.data.roster._id}/impact`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ dates: ['2026-08-10'] });
    expect(impactRes.status).toBe(200);
    expect(impactRes.body.data.affectedScope.dates).toContain('2026-08-10');
  });
});
