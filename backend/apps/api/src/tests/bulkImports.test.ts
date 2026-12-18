import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EmployeeModel, UserModel } from '../models';
import { clearTestDb, createManagerAndLogin, setupTestDb, teardownTestDb, TestContext } from './testHelper';

describe('Bulk CSV & XLSX Import Pipeline', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb(ctx.replSet);
  });

  beforeEach(async () => {
    const uploadDir = path.resolve(process.cwd(), './tmp/test-uploads');
    if (fs.existsSync(uploadDir)) {
      for (const f of fs.readdirSync(uploadDir)) {
        fs.unlinkSync(path.join(uploadDir, f));
      }
    }
    await clearTestDb();
    ctx.managerToken = await createManagerAndLogin(ctx.app);
  });

  it('downloads CSV & XLSX templates and restricts upload to managers', async () => {
    const listTpl = await request(ctx.app)
      .get('/api/v1/imports/templates')
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(listTpl.status).toBe(200);
    expect(listTpl.body.data).toHaveLength(10);

    const csvTpl = await request(ctx.app)
      .get('/api/v1/imports/templates/employees?format=csv')
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(csvTpl.status).toBe(200);
    expect(csvTpl.text).toContain('employeeCode,name,email,podCode');

    const xlsxTpl = await request(ctx.app)
      .get('/api/v1/imports/templates/pods?format=xlsx')
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(xlsxTpl.status).toBe(200);

    const hash = await bcrypt.hash('Pass123!', 8);
    await UserModel.create({
      email: 'nonmgr@t.local',
      name: 'Emp',
      passwordHash: hash,
      role: 'employee',
      isActive: true,
    });
    const login = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'nonmgr@t.local', password: 'Pass123!' });

    const forbidden = await request(ctx.app)
      .post('/api/v1/imports/upload')
      .set('Authorization', `Bearer ${login.body.data.token}`)
      .field('dataType', 'pods')
      .attach('file', Buffer.from('code,name\nP1,Pod 1'), 'pods.csv');
    expect(forbidden.status).toBe(403);
  });

  it('rejects unsupported extensions, malformed CSV/XLSX, and binary spoofed as CSV', async () => {
    const badExt = await request(ctx.app)
      .post('/api/v1/imports/upload')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .field('dataType', 'pods')
      .attach('file', Buffer.from('hello'), 'bad.txt');
    expect(badExt.status).toBe(400);

    const spoofedCsv = await request(ctx.app)
      .post('/api/v1/imports/upload')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .field('dataType', 'pods')
      .attach('file', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]), 'fake.csv');
    expect(spoofedCsv.status).toBe(400);

    const malformedXlsx = await request(ctx.app)
      .post('/api/v1/imports/upload')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .field('dataType', 'pods')
      .attach('file', Buffer.from('not a zip file'), 'corrupt.xlsx');
    expect(malformedXlsx.status).toBe(400);
  });

  it('imports pods via XLSX and employees via CSV with mapping, validation, error report escaping, commit idempotency & cleanup', async () => {
    // 1. Upload Pods XLSX
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('PodsSheet');
    ws.addRow(['pod_code', 'pod_name', 'status']);
    ws.addRow(['POD-IMP-1', 'Imported Pod One', 'active']);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const podUp = await request(ctx.app)
      .post('/api/v1/imports/upload')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .field('dataType', 'pods')
      .attach('file', xlsxBuf, 'pods.xlsx');
    expect(podUp.status).toBe(201);
    const podJobId = podUp.body.data.job.id as string;

    const podVal = await request(ctx.app)
      .post(`/api/v1/imports/${podJobId}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only' });
    expect(podVal.status).toBe(200);
    expect(podVal.body.data.counts.validRows).toBe(1);

    const podCommit = await request(ctx.app)
      .post(`/api/v1/imports/${podJobId}/commit`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only', importValidOnly: false, confirmed: true, idempotencyKey: 'key-pod-import-1' });
    expect(podCommit.status).toBe(200);
    expect(podCommit.body.data.status).toBe('completed');
    expect(podCommit.body.data.importedRows).toBe(1);

    // Retry commit with same idempotencyKey -> does not duplicate
    const podRetry = await request(ctx.app)
      .post(`/api/v1/imports/${podJobId}/commit`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only', importValidOnly: false, confirmed: true, idempotencyKey: 'key-pod-import-1' });
    expect(podRetry.status).toBe(200);
    expect(podRetry.body.data.importedRows).toBe(1);

    // 2. Upload Employees CSV with valid row, duplicate row, invalid date/email/ref, and formula injection payload
    const csvData = [
      'emp_code,full_name,work_email,pod_code,start_date,status',
      'EMP-IMP-1,Neha Gupta,neha@t.local,POD-IMP-1,2026-01-01,active',
      'EMP-IMP-1,Neha Dup,neha2@t.local,POD-IMP-1,2026-01-01,active',
      '=CMD(),Bad Row,not-an-email,POD-MISSING,2026-99-99,bad_enum',
    ].join('\n');

    const empUp = await request(ctx.app)
      .post('/api/v1/imports/upload')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .field('dataType', 'employees')
      .attach('file', Buffer.from(csvData), 'employees.csv');
    expect(empUp.status).toBe(201);
    const empJobId = empUp.body.data.job.id as string;

    // Test manual column mapping check (missing required field check)
    const badMap = await request(ctx.app)
      .post(`/api/v1/imports/${empJobId}/map-columns`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ columnMapping: { employeeCode: 'emp_code' } });
    expect(badMap.status).toBe(200);
    expect(badMap.body.data.missingRequiredFields.length).toBeGreaterThan(0);

    // Restore full manual mapping
    const goodMap = await request(ctx.app)
      .post(`/api/v1/imports/${empJobId}/map-columns`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        columnMapping: {
          employeeCode: 'emp_code',
          name: 'full_name',
          email: 'work_email',
          podCode: 'pod_code',
          startDate: 'start_date',
          status: 'status',
        },
      });
    expect(goodMap.body.data.missingRequiredFields).toHaveLength(0);

    const empVal = await request(ctx.app)
      .post(`/api/v1/imports/${empJobId}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only' });
    expect(empVal.status).toBe(200);
    expect(empVal.body.data.counts.validRows).toBe(1);
    expect(empVal.body.data.counts.duplicateRows).toBe(1);
    expect(empVal.body.data.counts.invalidRows).toBe(1);

    // Preview pagination
    const prevRes = await request(ctx.app)
      .get(`/api/v1/imports/${empJobId}/preview?page=1&limit=2`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(prevRes.status).toBe(200);
    expect(prevRes.body.data.items).toHaveLength(2);

    // Error report escapes spreadsheet formula injection
    const repRes = await request(ctx.app)
      .get(`/api/v1/imports/${empJobId}/report`)
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(repRes.status).toBe(200);
    expect(repRes.text).toContain("'=CMD()");

    // All-or-nothing commit fails cleanly without writing anything
    const allOrNothingFail = await request(ctx.app)
      .post(`/api/v1/imports/${empJobId}/commit`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only', importValidOnly: false, confirmed: true });
    expect(allOrNothingFail.status).toBe(422);
    expect(allOrNothingFail.body.error.code).toBe('IMPORT_VALIDATION_FAILED');
    expect(await EmployeeModel.countDocuments({ employeeCode: 'EMP-IMP-1' })).toBe(0);

    // Re-validate then commit valid rows only
    await request(ctx.app)
      .post(`/api/v1/imports/${empJobId}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only' });

    const validOnlyCommit = await request(ctx.app)
      .post(`/api/v1/imports/${empJobId}/commit`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only', importValidOnly: true, confirmed: true });
    expect(validOnlyCommit.status).toBe(200);
    expect(validOnlyCommit.body.data.status).toBe('partially_completed');
    expect(validOnlyCommit.body.data.importedRows).toBe(1);
    expect(validOnlyCommit.body.data.skippedRows).toBe(2);
    expect(await EmployeeModel.countDocuments({ employeeCode: 'EMP-IMP-1' })).toBe(1);

    // Verify temp upload directory has no leftover files
    const uploadDir = path.resolve(process.cwd(), './tmp/test-uploads');
    if (fs.existsSync(uploadDir)) {
      expect(fs.readdirSync(uploadDir)).toHaveLength(0);
    }

    // Test explicit upsert_by_natural_key
    const upsertCsv = 'employeeCode,name,email,podCode,startDate,status\nEMP-IMP-1,Neha Updated,neha@t.local,POD-IMP-1,2026-01-01,active\n';
    const up2 = await request(ctx.app)
      .post('/api/v1/imports/upload')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .field('dataType', 'employees')
      .attach('file', Buffer.from(upsertCsv), 'upsert.csv');
    expect(up2.status).toBe(201);
    const up2Id = up2.body.data.job.id as string;
    const valUp2 = await request(ctx.app)
      .post(`/api/v1/imports/${up2Id}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'upsert_by_natural_key' });
    expect(valUp2.body.data.counts.willUpdate).toBe(1);

    await request(ctx.app)
      .post(`/api/v1/imports/${up2Id}/commit`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'upsert_by_natural_key', importValidOnly: false, confirmed: true });
    const empUpdated = await EmployeeModel.findOne({ employeeCode: 'EMP-IMP-1' }).lean();
    expect(empUpdated?.name).toBe('Neha Updated');

    // Import history endpoint
    const hist = await request(ctx.app)
      .get('/api/v1/imports')
      .set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(hist.status).toBe(200);
    expect(hist.body.data.length).toBeGreaterThanOrEqual(3);
  });

  it('handles startDate vs joinDate alias auto-mapping, dual-column ambiguity, missing start date, and date normalization/validation', async () => {
    // Seed a pod first
    const podRes = await request(ctx.app)
      .post('/api/v1/pods')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ code: 'POD-MAP', name: 'Mapping Pod' });
    expect(podRes.status).toBe(201);

    // 1. Canonical startDate + YYYY/MM/DD normalization -> persists canonical YYYY-MM-DD
    const canonicalCsv = [
      'code,name,email,podCode,startDate,status',
      'EMP-CAN-1,Canonical One,can1@t.local,POD-MAP,2026/1/5,active',
    ].join('\n');
    const upCan = await request(ctx.app)
      .post('/api/v1/imports/upload')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .field('dataType', 'employees')
      .attach('file', Buffer.from(canonicalCsv), 'canonical.csv');
    expect(upCan.status).toBe(201);
    expect(upCan.body.data.suggestedMapping.startDate).toBe('startDate');
    expect(upCan.body.data.ambiguousFields).toHaveLength(0);

    const valCan = await request(ctx.app)
      .post(`/api/v1/imports/${upCan.body.data.job.id}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only' });
    expect(valCan.status).toBe(200);
    expect(valCan.body.data.counts.validRows).toBe(1);

    const commitCan = await request(ctx.app)
      .post(`/api/v1/imports/${upCan.body.data.job.id}/commit`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only', importValidOnly: false, confirmed: true });
    expect(commitCan.status).toBe(200);
    const savedCan = await EmployeeModel.findOne({ employeeCode: 'EMP-CAN-1' }).lean();
    expect(savedCan?.startDate).toBe('2026-01-05');

    // 2. Alias joinDate when startDate is absent -> auto-maps joinDate -> startDate and persists to MongoDB
    const joinDateCsv = [
      'code,name,email,podCode,joinDate,skills,status',
      'EMP-JOIN-1,Join Alias User,join1@t.local,POD-MAP,15/02/2026,chat|email,active',
    ].join('\n');
    const upJoin = await request(ctx.app)
      .post('/api/v1/imports/upload')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .field('dataType', 'employees')
      .attach('file', Buffer.from(joinDateCsv), '02_employees.csv');
    expect(upJoin.status).toBe(201);
    expect(upJoin.body.data.suggestedMapping.employeeCode).toBe('code');
    expect(upJoin.body.data.suggestedMapping.startDate).toBe('joinDate');
    expect(upJoin.body.data.ambiguousFields).toHaveLength(0);

    const valJoin = await request(ctx.app)
      .post(`/api/v1/imports/${upJoin.body.data.job.id}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only' });
    expect(valJoin.status).toBe(200);
    expect(valJoin.body.data.counts.validRows).toBe(1);

    const commitJoin = await request(ctx.app)
      .post(`/api/v1/imports/${upJoin.body.data.job.id}/commit`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only', importValidOnly: false, confirmed: true });
    expect(commitJoin.status).toBe(200);
    const savedJoin = await EmployeeModel.findOne({ employeeCode: 'EMP-JOIN-1' }).lean();
    expect(savedJoin?.startDate).toBe('2026-02-15');

    // 3. Both startDate and joinDate present -> detects ambiguity, refuses silent pick, succeeds once resolved
    const bothCsv = [
      'employeeCode,name,email,podCode,startDate,joinDate,status',
      'EMP-BOTH-1,Dual Date User,both1@t.local,POD-MAP,2026-03-01,2026-04-01,active',
    ].join('\n');
    const upBoth = await request(ctx.app)
      .post('/api/v1/imports/upload')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .field('dataType', 'employees')
      .attach('file', Buffer.from(bothCsv), 'both.csv');
    expect(upBoth.status).toBe(201);
    expect(upBoth.body.data.suggestedMapping.startDate).toBeUndefined();
    expect(upBoth.body.data.ambiguousFields).toHaveLength(1);
    expect(upBoth.body.data.ambiguousFields[0]).toMatchObject({
      field: 'startDate',
      candidates: ['startDate', 'joinDate'],
    });

    // Attempting validate without resolving ambiguity fails cleanly
    const valBothFail = await request(ctx.app)
      .post(`/api/v1/imports/${upBoth.body.data.job.id}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only' });
    expect(valBothFail.status).toBe(422);
    expect(valBothFail.body.error.code).toBe('IMPORT_VALIDATION_FAILED');
    expect(valBothFail.body.error.message).toMatch(/Ambiguous/i);

    // User explicitly selects joinDate via map-columns -> resolves ambiguity
    const resolveMap = await request(ctx.app)
      .post(`/api/v1/imports/${upBoth.body.data.job.id}/map-columns`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({
        columnMapping: {
          ...upBoth.body.data.suggestedMapping,
          startDate: 'joinDate',
        },
      });
    expect(resolveMap.status).toBe(200);
    expect(resolveMap.body.data.ambiguousFields).toHaveLength(0);
    expect(resolveMap.body.data.missingRequiredFields).toHaveLength(0);

    const valBothOk = await request(ctx.app)
      .post(`/api/v1/imports/${upBoth.body.data.job.id}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only' });
    expect(valBothOk.status).toBe(200);
    expect(valBothOk.body.data.counts.validRows).toBe(1);

    await request(ctx.app)
      .post(`/api/v1/imports/${upBoth.body.data.job.id}/commit`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only', importValidOnly: false, confirmed: true });
    const savedBoth = await EmployeeModel.findOne({ employeeCode: 'EMP-BOTH-1' }).lean();
    expect(savedBoth?.startDate).toBe('2026-04-01');

    // 4. Missing start date column completely -> rejected cleanly
    const noDateColCsv = [
      'employeeCode,name,email,podCode,status',
      'EMP-NODATE-1,No Date Col,nodate1@t.local,POD-MAP,active',
    ].join('\n');
    const upNoCol = await request(ctx.app)
      .post('/api/v1/imports/upload')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .field('dataType', 'employees')
      .attach('file', Buffer.from(noDateColCsv), 'nodatecol.csv');
    expect(upNoCol.status).toBe(201);
    const valNoCol = await request(ctx.app)
      .post(`/api/v1/imports/${upNoCol.body.data.job.id}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only' });
    expect(valNoCol.status).toBe(422);
    expect(valNoCol.body.error.code).toBe('IMPORT_VALIDATION_FAILED');

    // 5. Present joinDate column with blank value OR invalid date format -> row-level startDate validation errors
    const badDateRowsCsv = [
      'code,name,email,podCode,joinDate,status',
      'EMP-BLANK-1,Blank Date,blank1@t.local,POD-MAP,,active',
      'EMP-BAD-1,Bad Date 1,bad1@t.local,POD-MAP,2026-02-30,active',
      'EMP-BAD-2,Bad Date 2,bad2@t.local,POD-MAP,not-a-date,active',
    ].join('\n');
    const upBadRows = await request(ctx.app)
      .post('/api/v1/imports/upload')
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .field('dataType', 'employees')
      .attach('file', Buffer.from(badDateRowsCsv), 'baddates.csv');
    expect(upBadRows.status).toBe(201);

    const valBadRows = await request(ctx.app)
      .post(`/api/v1/imports/${upBadRows.body.data.job.id}/validate`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ importMode: 'create_only' });
    expect(valBadRows.status).toBe(200);
    expect(valBadRows.body.data.counts.validRows).toBe(0);
    expect(valBadRows.body.data.counts.invalidRows).toBe(3);
    expect(valBadRows.body.data.errors.every((e: { field: string }) => e.field === 'startDate')).toBe(true);
  });
});
