import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runIdempotentSeed } from '../seeds/seedData';
import { clearTestDb, createManagerAndLogin, setupTestDb, teardownTestDb, TestContext } from './testHelper';

describe('Roster Lifecycle, 5 Views, Dry-Run, Concurrency, Publish & Seed Scenarios', () => {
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

  async function setupCleanMonthData() {
    const pod = (await request(ctx.app)
      .post('/api/v1/pods')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'POD-1', name: 'Pod 1' })).body.data;
    const emp1 = (await request(ctx.app)
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ employeeCode: 'E1', name: 'Alice', email: 'e1@t.local', podId: pod._id, startDate: '2026-01-01' })).body.data;
    const emp2 = (await request(ctx.app)
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ employeeCode: 'E2', name: 'Bob', email: 'e2@t.local', podId: pod._id, startDate: '2026-01-01' })).body.data;
    const brand = (await request(ctx.app)
      .post('/api/v1/brands')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'B1', name: 'Brand 1' })).body.data;
    const proc = (await request(ctx.app)
      .post('/api/v1/processes')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'P1', name: 'Chat' })).body.data;
    const bp = (await request(ctx.app)
      .post('/api/v1/brand-processes')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ brandId: brand._id, processId: proc._id, defaultMinStaff: 1 })).body.data;

    await request(ctx.app)
      .post('/api/v1/assignments')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ employeeId: emp1._id, brandProcessId: bp._id, effectiveFrom: '2026-01-01' });
    await request(ctx.app)
      .post('/api/v1/assignments')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ employeeId: emp2._id, brandProcessId: bp._id, effectiveFrom: '2026-01-01' });

    return { pod, emp1, emp2, brand, proc, bp };
  }

  it('runs full Draft -> Validate -> Published lifecycle, protects published rosters, supports clone & replaceDraft', async () => {
    const { emp1, emp2, bp } = await setupCleanMonthData();

    // Generate draft
    const gen1 = await request(ctx.app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ month: '2026-11', replaceDraft: false });
    expect(gen1.status).toBe(201);
    const roster = gen1.body.data.roster;
    expect(roster.status).toBe('draft');
    expect(roster.version).toBe(1);

    // Generating again with replaceDraft=false returns ACTIVE_DRAFT_EXISTS
    const genDup = await request(ctx.app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ month: '2026-11', replaceDraft: false });
    expect(genDup.status).toBe(409);
    expect(genDup.body.error.code).toBe('ACTIVE_DRAFT_EXISTS');

    // Cannot publish while still draft (STALE_VALIDATION)
    const pubDraft = await request(ctx.app)
      .post(`/api/v1/rosters/${roster._id}/publish`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ expectedRevision: roster.revision });
    expect(pubDraft.status).toBe(409);
    expect(pubDraft.body.error.code).toBe('STALE_VALIDATION');

    // Dry-run edit does not write to DB or increment revision
    const dryRun = await request(ctx.app)
      .post(`/api/v1/rosters/${roster._id}/edits`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        expectedRevision: roster.revision,
        dryRun: true,
        edits: [
          { employeeId: emp1._id, date: '2026-11-02', status: 'OFF', allocations: [] },
          { employeeId: emp2._id, date: '2026-11-02', status: 'OFF', allocations: [] },
        ],
      });
    expect(dryRun.status).toBe(200);
    expect(dryRun.body.data.dryRun).toBe(true);
    expect(dryRun.body.data.validation.valid).toBe(false);

    const afterDry = await request(ctx.app)
      .get(`/api/v1/rosters/${roster._id}`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(afterDry.body.data.revision).toBe(roster.revision);

    // Validate -> status becomes validated
    const valRes = await request(ctx.app)
      .post(`/api/v1/rosters/${roster._id}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(valRes.status).toBe(200);
    expect(valRes.body.data.roster.status).toBe('validated');

    // Revision mismatch on wrong expectedRevision
    const revMismatch = await request(ctx.app)
      .post(`/api/v1/rosters/${roster._id}/publish`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ expectedRevision: 999 });
    expect(revMismatch.status).toBe(409);
    expect(revMismatch.body.error.code).toBe('REVISION_MISMATCH');

    // Publish succeeds
    const pubRes = await request(ctx.app)
      .post(`/api/v1/rosters/${roster._id}/publish`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ expectedRevision: valRes.body.data.roster.revision });
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.data.status).toBe('published');
    const publishedRev = pubRes.body.data.revision as number;
    const publishedContentHash = pubRes.body.data.contentHash as string;

    // Editing a published roster is blocked (ROSTER_PUBLISHED)
    const editPub = await request(ctx.app)
      .post(`/api/v1/rosters/${roster._id}/edits`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        expectedRevision: publishedRev,
        dryRun: false,
        edits: [{ employeeId: emp1._id, date: '2026-11-02', status: 'OFF', allocations: [] }],
      });
    expect(editPub.status).toBe(409);
    expect(editPub.body.error.code).toBe('ROSTER_PUBLISHED');

    // Master-data mutation marks published roster stale without modifying contentHash
    const leaveRes = await request(ctx.app)
      .post('/api/v1/leaves')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        employeeId: emp1._id,
        leaveType: 'sick',
        startDate: '2026-11-05',
        endDate: '2026-11-05',
        status: 'approved',
      });
    expect(leaveRes.status).toBe(201);

    const staleCheck = await request(ctx.app)
      .get(`/api/v1/rosters/${roster._id}`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(staleCheck.body.data.stale).toBe(true);
    expect(staleCheck.body.data.contentHash).toBe(publishedContentHash);

    // Clone published roster into v2 draft
    const cloneRes = await request(ctx.app)
      .post(`/api/v1/rosters/${roster._id}/clone`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ replaceDraft: false });
    expect(cloneRes.status).toBe(201);
    expect(cloneRes.body.data.version).toBe(2);
    expect(cloneRes.body.data.status).toBe('draft');

    // Check all 5 views + coverage + diff
    for (const view of ['company', 'pod', 'brand', 'process', 'employee']) {
      const vRes = await request(ctx.app)
        .get(`/api/v1/rosters/${roster._id}/views/${view}`)
        .set('Authorization', `Bearer ${ctx.managerToken}`);
      expect(vRes.status).toBe(200);
      expect(vRes.body.data.view).toBe(view);
    }

    const covRes = await request(ctx.app)
      .get(`/api/v1/rosters/${roster._id}/coverage`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(covRes.status).toBe(200);
    expect(covRes.body.data.coverage.length).toBeGreaterThan(0);

    const diffRes = await request(ctx.app)
      .get(`/api/v1/rosters/${roster._id}/diff?otherRosterId=${cloneRes.body.data._id}`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(diffRes.status).toBe(200);
    expect(diffRes.body.data.totalChangedEntries).toBe(0);

    // Replace draft with generate(replaceDraft: true) archives v2 and creates v3
    const genReplace = await request(ctx.app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ month: '2026-11', replaceDraft: true });
    expect(genReplace.status).toBe(201);
    expect(genReplace.body.data.roster.version).toBe(3);

    const v2After = await request(ctx.app)
      .get(`/api/v1/rosters/${cloneRes.body.data._id}`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(v2After.body.data.status).toBe('archived');
    void bp;
  });

  it('seed data is idempotent and produces all demo scenarios 1..5', async () => {
    const s1 = await runIdempotentSeed({ demoMonth: '2026-12' });
    const s2 = await runIdempotentSeed({ demoMonth: '2026-12' });
    expect(s1.employeesCount).toBe(32);
    expect(s1.rosterId).toBe(s2.rosterId);

    const conflictsRes = await request(ctx.app)
      .get(`/api/v1/conflicts?rosterId=${s1.rosterId}&limit=200`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(conflictsRes.status).toBe(200);

    const rootCauses = new Set(
      (conflictsRes.body.data as Array<{ rootCause?: string }>).map((c) => c.rootCause),
    );
    expect(rootCauses.has('temporary_unavailability')).toBe(true); // Scenarios 1 & 3
    expect(rootCauses.has('insufficient_eligible')).toBe(true);    // Scenario 4
    expect(rootCauses.has('schedule_caused_gap')).toBe(true);      // Scenario 5

    // Cannot publish demo roster while blocking conflicts exist
    const rosterRes = await request(ctx.app)
      .get(`/api/v1/rosters/${s1.rosterId}`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    const valRes = await request(ctx.app)
      .post(`/api/v1/rosters/${s1.rosterId}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(valRes.body.data.validation.valid).toBe(false);

    const pubFail = await request(ctx.app)
      .post(`/api/v1/rosters/${s1.rosterId}/publish`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ expectedRevision: rosterRes.body.data.revision });
    expect(pubFail.status).toBe(409);
  });
});
