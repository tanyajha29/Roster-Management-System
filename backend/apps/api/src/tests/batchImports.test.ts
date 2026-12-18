import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import fs from 'fs';
import JSZip from 'jszip';
import path from 'path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setBatchImportTestHooks } from '../imports/batchImportService';
import {
  AssignmentModel,
  AuditEventModel,
  AvailabilityModel,
  BrandModel,
  BrandProcessModel,
  EmployeeModel,
  HolidayModel,
  LeaveModel,
  PodModel,
  ProcessModel,
  RosterModel,
  WorkingRuleModel,
} from '../models';
import { clearTestDb, createManagerAndLogin, setupTestDb, teardownTestDb, TestContext } from './testHelper';

function build10WorkspaceCsvs() {
  return {
    '01_pods.csv': [
      'code,name,description,podLeadEmployeeCode,status',
      'POD-ALPHA,Alpha Pod,Primary delivery pod,EMP-001,active',
      'POD-BETA,Beta Pod,Secondary delivery pod,,active',
    ].join('\n'),
    '02_employees.csv': [
      'employeeCode,name,email,podCode,region,joinDate,skills,maxAssignmentsPerDay,status',
      'EMP-001,Aarav Sharma,aarav@ds.local,POD-ALPHA,IN-DEFAULT,2026-01-01,support|qa,2,active',
      'EMP-002,Diya Nair,diya@ds.local,POD-BETA,IN-DEFAULT,2026-01-02,support,2,active',
    ].join('\n'),
    '03_brands.csv': [
      'code,name,region,description,status',
      'BR-ZEN,Zenith Foods,IN-DEFAULT,Food delivery brand,active',
    ].join('\n'),
    '04_processes.csv': [
      'code,name,description,status',
      'PR-CHAT,Live Chat Support,Customer chat desk,active',
    ].join('\n'),
    '05_brand_processes.csv': [
      'brandCode,processCode,code,defaultMinStaff,priority,status',
      'BR-ZEN,PR-CHAT,BR-ZEN-PR-CHAT,1,100,active',
    ].join('\n'),
    '06_assignments.csv': [
      'employeeCode,brandProcessCode,role,priority,exclusive,shiftStart,shiftEnd,effectiveFrom,status',
      'EMP-001,BR-ZEN-PR-CHAT,primary,10,false,09:00,18:00,2026-12-01,active',
      'EMP-002,BR-ZEN-PR-CHAT,backup,50,false,09:00,18:00,2026-12-01,active',
    ].join('\n'),
    '07_working_rules.csv': [
      'scope,targetCode,name,rulePreset,operatingWeekdays,minStaff,effectiveFrom,priority,status',
      'company,,Company 365 Rule,ALL_365,0|1|2|3|4|5|6,1,2026-01-01,100,active',
    ].join('\n'),
    '08_availability.csv': [
      'employeeCode,fixedWeeklyOffs,preferredWeeklyOffs,unavailableDates,effectiveFrom,status,notes',
      'EMP-001,0,6,,2026-01-01,approved,Sunday fixed off',
    ].join('\n'),
    '09_leaves.csv': [
      'employeeCode,leaveType,startDate,endDate,status,reason',
      'EMP-002,planned,2026-12-15,2026-12-15,approved,Family event',
    ].join('\n'),
    '10_holidays.csv': [
      'date,name,scope,targetCode,status',
      '2026-12-25,Christmas Day,company,,active',
    ].join('\n'),
  };
}

describe('One-Click Workspace Bulk Import (Multi-file & ZIP)', () => {
  let ctx: TestContext;
  let ownerToken: string;
  let ownerOrgId: string;

  beforeAll(async () => {
    ctx = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb(ctx.replSet);
  });

  afterEach(() => {
    setBatchImportTestHooks({});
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
    const reg = await request(ctx.app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Batch Owner',
        email: 'owner@batchco.local',
        password: 'Password123!',
        confirmPassword: 'Password123!',
        accountType: 'company_owner',
        companyName: 'Batch Workspace Co',
      });
    expect(reg.status).toBe(201);
    ownerToken = reg.body.data.token;
    ownerOrgId = reg.body.data.organization?.id ?? reg.body.data.user?.organizationId;
  });

  it('imports all 10 CSV files together in one batch, resolving circular Pod <-> PodLead & auto-mapping joinDate', async () => {
    const files = build10WorkspaceCsvs();
    let reqBuilder = request(ctx.app)
      .post('/api/v1/imports/batch/upload')
      .set('Authorization', `Bearer ${ownerToken}`);
    for (const [name, content] of Object.entries(files)) {
      reqBuilder = reqBuilder.attach('files', Buffer.from(content), name);
    }

    const up = await reqBuilder;
    expect(up.status).toBe(201);
    const batch = up.body.data;
    expect(batch.uploadType).toBe('multi_file');
    expect(batch.files).toHaveLength(10);
    // Verify joinDate auto-mapped to startDate and podLeadEmployeeCode resolved
    const empFile = batch.files.find((f: any) => f.originalFileName === '02_employees.csv');
    expect(empFile.dataType).toBe('employees');
    expect(empFile.columnMapping.startDate).toBe('joinDate');

    const valRes = await request(ctx.app)
      .post(`/api/v1/imports/batch/${batch.id}/validate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ importMode: 'create_only' });
    expect(valRes.status).toBe(200);
    expect(valRes.body.data.status).toBe('ready');
    expect(valRes.body.data.totals.invalidRows).toBe(0);
    expect(valRes.body.data.totals.validRows).toBe(13);

    const commitRes = await request(ctx.app)
      .post(`/api/v1/imports/batch/${batch.id}/commit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        importMode: 'create_only',
        importValidOnly: false,
        confirmed: true,
        idempotencyKey: 'batch-10-csv-key',
      });
    expect(commitRes.status).toBe(200);
    expect(commitRes.body.data.status).toBe('completed');
    expect(commitRes.body.data.totals.importedRows).toBe(13);

    // Check MongoDB state including circular pod lead resolution!
    const alphaPod = await PodModel.findOne({ code: 'POD-ALPHA' }).lean();
    const emp1 = await EmployeeModel.findOne({ employeeCode: 'EMP-001' }).lean();
    expect(alphaPod).toBeTruthy();
    expect(emp1).toBeTruthy();
    expect(emp1!.podId.toString()).toBe(alphaPod!._id.toString());
    expect(alphaPod!.podLeadEmployeeId?.toString()).toBe(emp1!._id.toString());
    expect(emp1!.startDate).toBe('2026-01-01');

    expect(await BrandModel.countDocuments({ code: 'BR-ZEN' })).toBe(1);
    expect(await ProcessModel.countDocuments({ code: 'PR-CHAT' })).toBe(1);
    expect(await BrandProcessModel.countDocuments({ code: 'BR-ZEN-PR-CHAT' })).toBe(1);
    expect(await AssignmentModel.countDocuments({})).toBe(2);
    expect(await WorkingRuleModel.countDocuments({})).toBe(1);
    expect(await AvailabilityModel.countDocuments({})).toBe(1);
    expect(await LeaveModel.countDocuments({})).toBe(1);
    expect(await HolidayModel.countDocuments({})).toBe(1);

    // Audit events logged
    const audits = await AuditEventModel.find({ entityType: 'importBatch' }).lean();
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['IMPORT_BATCH_UPLOAD', 'IMPORT_BATCH_COMMIT']),
    );

    // Idempotent retry does not duplicate
    const retry = await request(ctx.app)
      .post(`/api/v1/imports/batch/${batch.id}/commit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        importMode: 'create_only',
        importValidOnly: false,
        confirmed: true,
        idempotencyKey: 'batch-10-csv-key',
      });
    expect(retry.status).toBe(200);
    expect(retry.body.data.status).toBe('completed');
    expect(await EmployeeModel.countDocuments({})).toBe(2);
  });

  it('extracts a ZIP with all 10 CSVs (ignoring unsupported files) and commits cleanly', async () => {
    const zip = new JSZip();
    for (const [name, content] of Object.entries(build10WorkspaceCsvs())) {
      zip.file(`workspace/${name}`, content);
    }
    zip.file('workspace/README.txt', 'notes ignored');
    const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });

    const up = await request(ctx.app)
      .post('/api/v1/imports/batch/upload')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('files', zipBuf, 'workspace_setup.zip');

    expect(up.status).toBe(201);
    expect(up.body.data.uploadType).toBe('zip');
    expect(up.body.data.files).toHaveLength(10);
    expect(up.body.data.ignoredFiles).toHaveLength(1);
    expect(up.body.data.ignoredFiles[0].fileName).toContain('README.txt');

    const val = await request(ctx.app)
      .post(`/api/v1/imports/batch/${up.body.data.id}/validate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ importMode: 'create_only' });
    expect(val.status).toBe(200);
    expect(val.body.data.status).toBe('ready');

    const commit = await request(ctx.app)
      .post(`/api/v1/imports/batch/${up.body.data.id}/commit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ importMode: 'create_only', importValidOnly: false, confirmed: true });
    expect(commit.status).toBe(200);
    expect(commit.body.data.totals.importedRows).toBe(13);
  });

  it('rejects ZIP path traversal and encrypted ZIP archives', async () => {
    const badZip = new JSZip();
    badZip.file('../../evil.csv', 'code,name\nPOD-1,Evil');
    const badBuf = await badZip.generateAsync({ type: 'nodebuffer' });

    const travRes = await request(ctx.app)
      .post('/api/v1/imports/batch/upload')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('files', badBuf, 'traversal.zip');
    expect(travRes.status).toBe(400);

    // Fake encrypted ZIP general-purpose bit 0 (0x0001) at local header bytes 6..7
    const normalZip = new JSZip();
    normalZip.file('pods.csv', 'code,name\nPOD-1,Pod 1');
    const encBuf = Buffer.from(await normalZip.generateAsync({ type: 'nodebuffer' }));
    encBuf.writeUInt16LE(0x0001, 6);

    const encRes = await request(ctx.app)
      .post('/api/v1/imports/batch/upload')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('files', encBuf, 'encrypted.zip');
    expect(encRes.status).toBe(400);
  });

  it('supports mixed CSV + XLSX, header-based detection of renamed files, and manual assignment of unknown filenames', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.addRow(['code', 'name', 'status']);
    ws.addRow(['POD-X1', 'XLSX Pod', 'active']);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

    // Renamed employees file (header detection identifies employees)
    const renamedStaff = [
      'employeeCode,name,email,podCode,startDate',
      'EMP-X1,Rohan Verma,rohan@ds.local,POD-X1,2026-01-10',
    ].join('\n');

    // Ambiguous / unknown filename with custom headers requiring manual type & mapping
    const unknownFile = [
      'b_code,b_title,area',
      'BR-X1,X Brand,IN-DEFAULT',
    ].join('\n');

    const up = await request(ctx.app)
      .post('/api/v1/imports/batch/upload')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('files', xlsxBuf, 'departments.xlsx')
      .attach('files', Buffer.from(renamedStaff), 'random_roster_export.csv')
      .attach('files', Buffer.from(unknownFile), 'mystery_01.csv');

    expect(up.status).toBe(201);
    const files = up.body.data.files;
    const podF = files.find((f: any) => f.originalFileName === 'departments.xlsx');
    const empF = files.find((f: any) => f.originalFileName === 'random_roster_export.csv');
    const unkF = files.find((f: any) => f.originalFileName === 'mystery_01.csv');
    expect(podF.dataType).toBe('pods');
    expect(empF.dataType).toBe('employees');
    expect(unkF.dataType).toBeNull();

    // Manually map unknown file to brands
    const mapRes = await request(ctx.app)
      .post(`/api/v1/imports/batch/${up.body.data.id}/map`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        files: [
          {
            fileId: unkF.fileId,
            dataType: 'brands',
            columnMapping: { code: 'b_code', name: 'b_title', region: 'area' },
          },
        ],
      });
    expect(mapRes.status).toBe(200);

    const val = await request(ctx.app)
      .post(`/api/v1/imports/batch/${up.body.data.id}/validate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ importMode: 'create_only' });
    expect(val.status).toBe(200);
    expect(val.body.data.totals.validRows).toBe(3);

    const commit = await request(ctx.app)
      .post(`/api/v1/imports/batch/${up.body.data.id}/commit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ importMode: 'create_only', importValidOnly: false, confirmed: true });
    expect(commit.status).toBe(200);
    expect(await BrandModel.countDocuments({ code: 'BR-X1' })).toBe(1);
    expect(await EmployeeModel.countDocuments({ employeeCode: 'EMP-X1' })).toBe(1);
  });

  it('detects ambiguous startDate/joinDate, missing references, duplicate codes, invalid dates, and exports sanitized error report', async () => {
    const podsCsv = 'code,name,podLeadEmployeeCode\nPOD-1,Pod One,EMP-MISSING';
    const empCsv = [
      'employeeCode,name,email,podCode,startDate,joinDate',
      'EMP-1,First,first@ds.local,POD-1,2026-01-01,2026-01-05',
      'EMP-1,Dup Code,dup@ds.local,POD-1,2026-01-02,2026-01-02',
      'EMP-BADDATE,Invalid Date,bad@ds.local,POD-NONE,2026-02-30,2026-02-30',
      '=CMD|calc,Formula Name,f@ds.local,POD-1,2026-01-01,2026-01-01',
    ].join('\n');
    const asgCsv = [
      'employeeCode,brandProcessCode,effectiveFrom',
      'EMP-1,NONEXISTENT-BP,2026-12-01',
    ].join('\n');

    const up = await request(ctx.app)
      .post('/api/v1/imports/batch/upload')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('files', Buffer.from(podsCsv), 'pods.csv')
      .attach('files', Buffer.from(empCsv), 'employees.csv')
      .attach('files', Buffer.from(asgCsv), 'assignments.csv');

    expect(up.status).toBe(201);
    const empFile = up.body.data.files.find((f: any) => f.originalFileName === 'employees.csv');
    expect(empFile.ambiguousFields.some((a: any) => a.field === 'startDate')).toBe(true);

    // Validation must block until ambiguity on startDate is resolved
    const blockedVal = await request(ctx.app)
      .post(`/api/v1/imports/batch/${up.body.data.id}/validate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ importMode: 'create_only' });
    expect(blockedVal.status).toBe(422);

    // Resolve startDate mapping explicitly to joinDate
    await request(ctx.app)
      .post(`/api/v1/imports/batch/${up.body.data.id}/map`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        files: [{ fileId: empFile.fileId, columnMapping: { ...empFile.columnMapping, startDate: 'joinDate' } }],
      });

    const val = await request(ctx.app)
      .post(`/api/v1/imports/batch/${up.body.data.id}/validate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ importMode: 'create_only' });
    expect(val.status).toBe(200);
    expect(val.body.data.status).toBe('validated');
    expect(val.body.data.totals.invalidRows).toBeGreaterThan(0);
    expect(val.body.data.totals.duplicateRows).toBeGreaterThan(0);
    expect(val.body.data.totals.missingReferenceRows).toBeGreaterThan(0);

    const errCodes = val.body.data.errors.map((e: any) => e.code);
    expect(errCodes).toEqual(
      expect.arrayContaining(['DUPLICATE_IN_BATCH', 'REFERENCE_NOT_FOUND', 'VALIDATION_ERROR']),
    );

    const preview = await request(ctx.app)
      .get(`/api/v1/imports/batch/${up.body.data.id}/preview?filter=invalid`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(preview.status).toBe(200);
    expect(preview.body.data.rows.length).toBeGreaterThan(0);

    const report = await request(ctx.app)
      .get(`/api/v1/imports/batch/${up.body.data.id}/report`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(report.status).toBe(200);
    expect(report.text).toContain('FileName,DataType,RowNumber');
    expect(report.text).toContain("'=CMD|calc");
  });

  it('supports upsert_by_natural_key vs create_only, rolls back cleanly on mid-commit error, and marks draft rosters stale on commit', async () => {
    // Seed existing pod + brand + draft roster
    const existingPod = await PodModel.create({
      organizationId: ownerOrgId,
      code: 'POD-ALPHA',
      name: 'Old Alpha Name',
      status: 'active',
    });
    await RosterModel.create({
      organizationId: existingPod.organizationId,
      month: '2026-12',
      version: 1,
      status: 'draft',
      revision: 1,
      masterDataRevision: 1,
      inputHash: 'test-input-hash',
      contentHash: 'test-content-hash',
    });

    const podsCsv = 'code,name,status\nPOD-ALPHA,New Alpha Name,active';
    const brandsCsv = 'code,name,region,status\nBR-NEW,New Brand,IN-DEFAULT,active';

    const up = await request(ctx.app)
      .post('/api/v1/imports/batch/upload')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('files', Buffer.from(podsCsv), 'pods.csv')
      .attach('files', Buffer.from(brandsCsv), 'brands.csv');
    expect(up.status).toBe(201);

    // create_only catches POD-ALPHA existing in DB
    const createOnlyVal = await request(ctx.app)
      .post(`/api/v1/imports/batch/${up.body.data.id}/validate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ importMode: 'create_only' });
    expect(createOnlyVal.body.data.totals.invalidRows).toBe(1);

    // upsert_by_natural_key allows updating POD-ALPHA
    const upsertVal = await request(ctx.app)
      .post(`/api/v1/imports/batch/${up.body.data.id}/validate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ importMode: 'upsert_by_natural_key' });
    expect(upsertVal.body.data.status).toBe('ready');
    expect(upsertVal.body.data.totals.willUpdate).toBe(1);
    expect(upsertVal.body.data.totals.willCreate).toBe(1);

    // Simulate failure after pods_base stage -> verify full MongoDB transaction rollback
    setBatchImportTestHooks({ failAfterStage: 'pods_base' });
    const failCommit = await request(ctx.app)
      .post(`/api/v1/imports/batch/${up.body.data.id}/commit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ importMode: 'upsert_by_natural_key', importValidOnly: false, confirmed: true });
    expect(failCommit.status).toBe(422);
    expect(failCommit.body.error.code).toBe('IMPORT_COMMIT_FAILED');

    const podAfterRollback = await PodModel.findOne({ code: 'POD-ALPHA' }).lean();
    expect(podAfterRollback!.name).toBe('Old Alpha Name');
    expect(await BrandModel.countDocuments({ code: 'BR-NEW' })).toBe(0);

    const rollbackAudit = await AuditEventModel.findOne({ action: 'IMPORT_BATCH_ROLLBACK' }).lean();
    expect(rollbackAudit).toBeTruthy();

    // Clear test hook and retry commit cleanly -> succeeds + marks roster stale/revalidated
    setBatchImportTestHooks({});
    const okCommit = await request(ctx.app)
      .post(`/api/v1/imports/batch/${up.body.data.id}/commit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ importMode: 'upsert_by_natural_key', importValidOnly: false, confirmed: true });
    expect(okCommit.status).toBe(200);
    expect(okCommit.body.data.status).toBe('completed');

    const podAfterOk = await PodModel.findOne({ code: 'POD-ALPHA' }).lean();
    expect(podAfterOk!.name).toBe('New Alpha Name');
    expect(await BrandModel.countDocuments({ code: 'BR-NEW' })).toBe(1);

    const rosterAfter = await RosterModel.findOne({ organizationId: ownerOrgId, month: '2026-12' }).lean();
    expect(rosterAfter!.masterDataRevision).toBeGreaterThan(1);
  });

  it('persists row validation errors cleanly without empty-field Mongoose schema errors on working_rules & holidays', async () => {
    const holidaysCsv = [
      'date,name,scope,brandCode,status',
      '2026-12-25,Christmas,company,,active',
      '2026-12-26,Missing Brand Holiday,brand,,active',
      '2026-12-27,Missing Region Holiday,region,,active',
    ].join('\n');
    const rulesCsv = [
      'scope,targetCode,name,rulePreset,effectiveFrom,minStaff,status',
      'brand,,Missing Target Brand Rule,ALL_365,2026-12-01,1,active',
    ].join('\n');

    const up = await request(ctx.app)
      .post('/api/v1/imports/batch/upload')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('files', Buffer.from(holidaysCsv), '10_holidays.csv')
      .attach('files', Buffer.from(rulesCsv), '07_working_rules.csv');
    expect(up.status).toBe(201);

    const val = await request(ctx.app)
      .post(`/api/v1/imports/batch/${up.body.data.id}/validate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ importMode: 'create_only' });
    expect(val.status).toBe(200);
    expect(val.body.data.status).toBe('validated');
    expect(val.body.data.totals.invalidRows).toBe(3);
    expect(val.body.data.errors.every((e: any) => typeof e.field === 'string' && e.field.length > 0)).toBe(true);
  });

  it('rejects batch import endpoints for non-manager users', async () => {
    const hash = await bcrypt.hash('Pass123!', 8);
    const { UserModel } = await import('../models');
    await UserModel.create({
      email: 'staff@batchco.local',
      name: 'Employee',
      passwordHash: hash,
      role: 'employee',
      isActive: true,
    });
    const login = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'staff@batchco.local', password: 'Pass123!' });

    const forbidden = await request(ctx.app)
      .post('/api/v1/imports/batch/upload')
      .set('Authorization', `Bearer ${login.body.data.token}`)
      .attach('files', Buffer.from('code,name\nPOD-1,Test'), 'pods.csv');
    expect(forbidden.status).toBe(403);
  });

  it('downloads a single ZIP bundle containing all 10 ordered CSV templates', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/imports/templates/bundle')
      .set('Authorization', `Bearer ${ownerToken}`)
      .responseType('arraybuffer');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/zip');
    expect(res.headers['content-disposition']).toContain('datastraw_all_csv_templates.zip');

    const loadedZip = await JSZip.loadAsync(res.body);
    const entryNames = Object.keys(loadedZip.files).sort();
    expect(entryNames).toEqual([
      '01_pods.csv',
      '02_employees.csv',
      '03_brands.csv',
      '04_processes.csv',
      '05_brand_processes.csv',
      '06_assignments.csv',
      '07_working_rules.csv',
      '08_availability.csv',
      '09_leaves.csv',
      '10_holidays.csv',
    ]);
  });
});
