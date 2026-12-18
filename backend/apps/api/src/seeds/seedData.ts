import {
  generateRoster,
} from '@datastraw/scheduling-engine';
import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
import { getEnv } from '../config/env';
import {
  AssignmentModel,
  AvailabilityModel,
  BrandModel,
  BrandProcessModel,
  EmployeeModel,
  HolidayModel,
  LeaveModel,
  PodModel,
  ProcessModel,
  RosterEntryModel,
  RosterModel,
  UserModel,
  WorkingRuleModel,
} from '../models';
import { loadEngineInputForMonth, persistValidationResultForRoster } from '../services/impactService';
import { buildHolidayScopeKey, buildWorkingRuleScopeKey } from '../services/rulesService';
import { allocateMonthlyRosterVersion, getOrCreateSettings } from '../services/settingsService';

export async function runIdempotentSeed(opts?: { demoMonth?: string }): Promise<{
  employeesCount: number;
  brandsCount: number;
  podsCount: number;
  rosterId: string;
  demoMonth: string;
}> {
  const env = getEnv();
  const demoMonth = opts?.demoMonth ?? '2026-12';

  await getOrCreateSettings();

  // 1. Pods
  const podDefs = [
    { code: 'POD-ALPHA', name: 'Alpha Operations Pod', description: 'Primary single-resource client brands' },
    { code: 'POD-BETA', name: 'Beta Operations Pod', description: 'Multi-brand and cross-trained specialists' },
    { code: 'POD-GAMMA', name: 'Gamma Operations Pod', description: '24x7 and high-volume voice/chat brands' },
    { code: 'POD-DELTA', name: 'Delta Operations Pod', description: 'Specialized email & moderation pod' },
  ];

  const podMap = new Map<string, Types.ObjectId>();
  for (const p of podDefs) {
    const doc = await PodModel.findOneAndUpdate(
      { code: p.code },
      { $set: { name: p.name, description: p.description, status: 'active' } },
      { upsert: true, new: true },
    );
    podMap.set(p.code, doc._id);
  }

  // 2. 32 Employees across 4 pods
  const employeeDefs: Array<{
    code: string;
    name: string;
    email: string;
    podCode: string;
    region: string;
    skills: string[];
    maxAssignmentsPerDay?: number;
  }> = [];

  const podCodes = ['POD-ALPHA', 'POD-BETA', 'POD-GAMMA', 'POD-DELTA'];
  const regions = ['IN-BLR', 'IN-MUM', 'IN-DEL', 'IN-HYD'];
  for (let i = 1; i <= 32; i++) {
    const num = String(i).padStart(3, '0');
    const podCode = podCodes[(i - 1) % podCodes.length];
    employeeDefs.push({
      code: `EMP-${num}`,
      name: `Specialist ${num}`,
      email: `emp${num}@datastraw.local`,
      podCode,
      region: regions[(i - 1) % regions.length],
      skills: i % 2 === 0 ? ['chat', 'email'] : ['voice', 'chat'],
      maxAssignmentsPerDay: 3,
    });
  }

  const empMap = new Map<string, Types.ObjectId>();
  for (const e of employeeDefs) {
    const podId = podMap.get(e.podCode)!;
    const doc = await EmployeeModel.findOneAndUpdate(
      { employeeCode: e.code },
      {
        $set: {
          name: e.name,
          email: e.email,
          podId,
          region: e.region,
          startDate: '2026-01-01',
          endDate: null,
          skills: e.skills,
          maxAssignmentsPerDay: e.maxAssignmentsPerDay,
          status: 'active',
        },
      },
      { upsert: true, new: true },
    );
    empMap.set(e.code, doc._id);
  }

  // Assign pod leads (active members of each pod: EMP-001 -> ALPHA, EMP-002 -> BETA, EMP-003 -> GAMMA, EMP-004 -> DELTA)
  await PodModel.updateOne({ code: 'POD-ALPHA' }, { $set: { podLeadEmployeeId: empMap.get('EMP-001') } });
  await PodModel.updateOne({ code: 'POD-BETA' }, { $set: { podLeadEmployeeId: empMap.get('EMP-002') } });
  await PodModel.updateOne({ code: 'POD-GAMMA' }, { $set: { podLeadEmployeeId: empMap.get('EMP-003') } });
  await PodModel.updateOne({ code: 'POD-DELTA' }, { $set: { podLeadEmployeeId: empMap.get('EMP-004') } });

  // 3. Users (Manager, Pod Lead, Employee) using environment-controlled seed credentials
  const [mgrHash, leadHash, empHash] = await Promise.all([
    bcrypt.hash(env.SEED_MANAGER_PASSWORD, 10),
    bcrypt.hash(env.SEED_POD_LEAD_PASSWORD, 10),
    bcrypt.hash(env.SEED_EMPLOYEE_PASSWORD, 10),
  ]);

  await UserModel.findOneAndUpdate(
    { email: env.SEED_MANAGER_EMAIL.toLowerCase() },
    {
      $set: {
        name: 'DataStraw Operations Manager',
        passwordHash: mgrHash,
        role: 'manager',
        isActive: true,
      },
    },
    { upsert: true, new: true },
  );

  await UserModel.findOneAndUpdate(
    { email: 'podlead.alpha@datastraw.local' },
    {
      $set: {
        name: 'Alpha Pod Lead',
        passwordHash: leadHash,
        role: 'pod_lead',
        employeeId: empMap.get('EMP-001'),
        podId: podMap.get('POD-ALPHA'),
        isActive: true,
      },
    },
    { upsert: true, new: true },
  );

  await UserModel.findOneAndUpdate(
    { email: 'emp001@datastraw.local' },
    {
      $set: {
        name: 'Specialist 001',
        passwordHash: empHash,
        role: 'employee',
        employeeId: empMap.get('EMP-001'),
        podId: podMap.get('POD-ALPHA'),
        isActive: true,
      },
    },
    { upsert: true, new: true },
  );

  // 4. Processes
  const processDefs = [
    { code: 'PR-CHAT', name: 'Live Chat Support' },
    { code: 'PR-EMAIL', name: 'Email Ticket Resolution' },
    { code: 'PR-VOICE', name: 'Inbound Voice Support' },
    { code: 'PR-MOD', name: 'Content Moderation' },
  ];
  const procMap = new Map<string, Types.ObjectId>();
  for (const p of processDefs) {
    const doc = await ProcessModel.findOneAndUpdate(
      { code: p.code },
      { $set: { name: p.name, status: 'active' } },
      { upsert: true, new: true },
    );
    procMap.set(p.code, doc._id);
  }

  // 5. 15 Brands (12 single-resource = 80%, 3 multi-resource = 20%)
  const brandMap = new Map<string, Types.ObjectId>();
  for (let i = 1; i <= 15; i++) {
    const code = `BR-${String(i).padStart(2, '0')}`;
    const doc = await BrandModel.findOneAndUpdate(
      { code },
      {
        $set: {
          name: i <= 12 ? `Single Resource Brand ${i}` : `Enterprise Brand ${i}`,
          region: i % 3 === 0 ? 'IN-MUM' : 'IN-DEFAULT',
          status: 'active',
        },
      },
      { upsert: true, new: true },
    );
    brandMap.set(code, doc._id);
  }

  // 6. BrandProcesses
  const bpMap = new Map<string, { id: Types.ObjectId; brandId: Types.ObjectId; processId: Types.ObjectId }>();
  async function upsertBp(brandCode: string, procCode: string, defaultMinStaff: number, priority = 100) {
    const brandId = brandMap.get(brandCode)!;
    const processId = procMap.get(procCode)!;
    const code = `${brandCode}-${procCode}`;
    const doc = await BrandProcessModel.findOneAndUpdate(
      { brandId, processId },
      { $set: { code, defaultMinStaff, priority, status: 'active' } },
      { upsert: true, new: true },
    );
    bpMap.set(code, { id: doc._id, brandId, processId });
    return doc;
  }

  // 12 single-resource brand-processes
  for (let i = 1; i <= 12; i++) {
    const bCode = `BR-${String(i).padStart(2, '0')}`;
    const pCode = i === 3 ? 'PR-EMAIL' : 'PR-CHAT';
    await upsertBp(bCode, pCode, 1, 100);
  }
  // Multi-resource brand BR-13 with 2 processes having different calendars
  await upsertBp('BR-13', 'PR-CHAT', 2, 120);   // ALL_365
  await upsertBp('BR-13', 'PR-VOICE', 1, 110);  // SUNDAY_HOLIDAY_OFF
  // Multi-resource brand BR-14 (Scenario 4: minStaff=4, only 2 assigned)
  await upsertBp('BR-14', 'PR-VOICE', 4, 130);
  // Multi-resource brand BR-15 (2-3 employees)
  await upsertBp('BR-15', 'PR-MOD', 2, 100);

  // 7. Working Rules
  const companyScopeKey = buildWorkingRuleScopeKey('company');
  await WorkingRuleModel.findOneAndUpdate(
    { scopeKey: companyScopeKey, effectiveFrom: '2026-01-01', priority: 100 },
    {
      $set: {
        scope: 'company',
        name: 'Company Standard Sunday & Holiday Off',
        rulePreset: 'SUNDAY_HOLIDAY_OFF',
        operatingWeekdays: [1, 2, 3, 4, 5, 6],
        minStaff: 1,
        effectiveTo: null,
        status: 'active',
      },
    },
    { upsert: true },
  );

  // 365-day rule for BR-13-PR-CHAT and BR-05-PR-CHAT
  for (const bpCode of ['BR-13-PR-CHAT', 'BR-05-PR-CHAT']) {
    const bp = bpMap.get(bpCode)!;
    const scopeKey = buildWorkingRuleScopeKey('brand_process', bp.brandId.toString(), bp.id.toString());
    await WorkingRuleModel.findOneAndUpdate(
      { scopeKey, effectiveFrom: '2026-01-01', priority: 200 },
      {
        $set: {
          scope: 'brand_process',
          brandId: bp.brandId,
          brandProcessId: bp.id,
          name: `${bpCode} 365-Day Operations`,
          rulePreset: 'ALL_365',
          operatingWeekdays: [0, 1, 2, 3, 4, 5, 6],
          minStaff: bpCode === 'BR-13-PR-CHAT' ? 2 : 1,
          effectiveTo: null,
          status: 'active',
        },
      },
      { upsert: true },
    );
  }

  // Scenario 4 rule: BR-14-PR-VOICE requires minStaff=4
  const bp14 = bpMap.get('BR-14-PR-VOICE')!;
  await WorkingRuleModel.findOneAndUpdate(
    {
      scopeKey: buildWorkingRuleScopeKey('brand_process', bp14.brandId.toString(), bp14.id.toString()),
      effectiveFrom: '2026-01-01',
      priority: 200,
    },
    {
      $set: {
        scope: 'brand_process',
        brandId: bp14.brandId,
        brandProcessId: bp14.id,
        name: 'BR-14 Voice High Staffing Rule',
        rulePreset: 'SUNDAY_HOLIDAY_OFF',
        operatingWeekdays: [1, 2, 3, 4, 5, 6],
        minStaff: 4,
        effectiveTo: null,
        status: 'active',
      },
    },
    { upsert: true },
  );

  // 8. Assignments
  async function upsertAssignment(params: {
    empCode: string;
    bpCode: string;
    role?: 'primary' | 'backup';
    exclusive?: boolean;
    shiftStart?: string | null;
    shiftEnd?: string | null;
    priority?: number;
  }) {
    const employeeId = empMap.get(params.empCode)!;
    const bp = bpMap.get(params.bpCode)!;
    await AssignmentModel.findOneAndUpdate(
      { employeeId, brandProcessId: bp.id, effectiveFrom: '2026-01-01' },
      {
        $set: {
          brandId: bp.brandId,
          processId: bp.processId,
          role: params.role ?? 'primary',
          priority: params.priority ?? 100,
          exclusive: params.exclusive ?? false,
          shiftStart: params.shiftStart ?? null,
          shiftEnd: params.shiftEnd ?? null,
          effectiveTo: null,
          status: 'active',
        },
      },
      { upsert: true },
    );
  }

  // Scenario 1: Single-resource brand BR-01 only has EMP-001
  await upsertAssignment({ empCode: 'EMP-001', bpCode: 'BR-01-PR-CHAT', exclusive: true });
  // Scenario 3: EMP-002 works across two brands BR-02 and BR-03 with non-overlapping shifts
  await upsertAssignment({ empCode: 'EMP-002', bpCode: 'BR-02-PR-CHAT', shiftStart: '09:00', shiftEnd: '13:00' });
  await upsertAssignment({ empCode: 'EMP-002', bpCode: 'BR-03-PR-EMAIL', shiftStart: '14:00', shiftEnd: '18:00' });
  // Remaining single-resource brands BR-04..BR-12 mapped to EMP-004..EMP-012 (EMP-003 is backup/cross-brand)
  await upsertAssignment({ empCode: 'EMP-004', bpCode: 'BR-04-PR-CHAT' });
  await upsertAssignment({ empCode: 'EMP-005', bpCode: 'BR-05-PR-CHAT', shiftStart: '22:00', shiftEnd: '06:00' }); // Overnight shift!
  await upsertAssignment({ empCode: 'EMP-006', bpCode: 'BR-06-PR-CHAT' });
  await upsertAssignment({ empCode: 'EMP-007', bpCode: 'BR-07-PR-CHAT' });
  await upsertAssignment({ empCode: 'EMP-008', bpCode: 'BR-08-PR-CHAT' });
  await upsertAssignment({ empCode: 'EMP-009', bpCode: 'BR-09-PR-CHAT' });
  await upsertAssignment({ empCode: 'EMP-010', bpCode: 'BR-10-PR-CHAT' });
  await upsertAssignment({ empCode: 'EMP-011', bpCode: 'BR-11-PR-CHAT' });
  await upsertAssignment({ empCode: 'EMP-012', bpCode: 'BR-12-PR-CHAT' });

  // Scenario 2: BR-13-PR-CHAT has 3 employees (EMP-013, EMP-014, EMP-015) for minStaff=2
  await upsertAssignment({ empCode: 'EMP-013', bpCode: 'BR-13-PR-CHAT' });
  await upsertAssignment({ empCode: 'EMP-014', bpCode: 'BR-13-PR-CHAT' });
  await upsertAssignment({ empCode: 'EMP-015', bpCode: 'BR-13-PR-CHAT' });
  await upsertAssignment({ empCode: 'EMP-018', bpCode: 'BR-13-PR-VOICE' });
  await upsertAssignment({ empCode: 'EMP-019', bpCode: 'BR-13-PR-VOICE', role: 'backup', priority: 50 });

  // Scenario 4: BR-14-PR-VOICE needs 4, only 2 assigned (EMP-016, EMP-017)
  await upsertAssignment({ empCode: 'EMP-016', bpCode: 'BR-14-PR-VOICE' });
  await upsertAssignment({ empCode: 'EMP-017', bpCode: 'BR-14-PR-VOICE' });

  // BR-15-PR-MOD has 3 employees (EMP-020..022)
  await upsertAssignment({ empCode: 'EMP-020', bpCode: 'BR-15-PR-MOD' });
  await upsertAssignment({ empCode: 'EMP-021', bpCode: 'BR-15-PR-MOD' });
  await upsertAssignment({ empCode: 'EMP-022', bpCode: 'BR-15-PR-MOD', role: 'backup', priority: 50 });

  // Backup pool EMP-023..EMP-032 across various brands (except BR-01 & BR-14 so Scenarios 1 & 4 stay crisp)
  await upsertAssignment({ empCode: 'EMP-003', bpCode: 'BR-06-PR-CHAT', role: 'backup', priority: 50 });
  await upsertAssignment({ empCode: 'EMP-023', bpCode: 'BR-07-PR-CHAT', role: 'backup', priority: 50 });
  await upsertAssignment({ empCode: 'EMP-024', bpCode: 'BR-08-PR-CHAT', role: 'backup', priority: 50 });
  await upsertAssignment({ empCode: 'EMP-025', bpCode: 'BR-09-PR-CHAT', role: 'backup', priority: 50 });
  await upsertAssignment({ empCode: 'EMP-026', bpCode: 'BR-10-PR-CHAT', role: 'backup', priority: 50 });
  await upsertAssignment({ empCode: 'EMP-027', bpCode: 'BR-11-PR-CHAT', role: 'backup', priority: 50 });
  await upsertAssignment({ empCode: 'EMP-028', bpCode: 'BR-12-PR-CHAT', role: 'backup', priority: 50 });

  // 9. Availability & Leaves (Demo Scenarios 1, 2, 3)
  // Scenario 1: EMP-001 (sole resource on BR-01) has approved leave on 2026-12-10
  await LeaveModel.findOneAndUpdate(
    { employeeId: empMap.get('EMP-001'), startDate: `${demoMonth}-10`, endDate: `${demoMonth}-10`, leaveType: 'sick' },
    { $set: { status: 'approved', reason: 'Demo Scenario 1: sole resource sick leave' } },
    { upsert: true },
  );

  // Scenario 2: EMP-013 (1 of 3 on BR-13-PR-CHAT) has approved leave on 2026-12-14 (EMP-014 & EMP-015 still cover minStaff=2)
  await LeaveModel.findOneAndUpdate(
    { employeeId: empMap.get('EMP-013'), startDate: `${demoMonth}-14`, endDate: `${demoMonth}-14`, leaveType: 'planned' },
    { $set: { status: 'approved', reason: 'Demo Scenario 2: 1 of 3 unavailable, remaining 2 cover' } },
    { upsert: true },
  );

  // Scenario 3: EMP-002 (cross-brand BR-02 & BR-03) has approved leave on 2026-12-16 -> downstream gap on both brands
  await LeaveModel.findOneAndUpdate(
    { employeeId: empMap.get('EMP-002'), startDate: `${demoMonth}-16`, endDate: `${demoMonth}-16`, leaveType: 'casual' },
    { $set: { status: 'approved', reason: 'Demo Scenario 3: cross-brand employee leave creates dual gap' } },
    { upsert: true },
  );

  // Pending leave (informational only, must NOT block scheduling)
  await LeaveModel.findOneAndUpdate(
    { employeeId: empMap.get('EMP-006'), startDate: `${demoMonth}-11`, endDate: `${demoMonth}-11`, leaveType: 'planned' },
    { $set: { status: 'pending', reason: 'Pending leave should not block scheduling' } },
    { upsert: true },
  );

  // Availability with fixed weekly off on Sunday for EMP-004..012 and preferred off for EMP-013..015
  await AvailabilityModel.findOneAndUpdate(
    { employeeId: empMap.get('EMP-014'), effectiveFrom: '2026-01-01' },
    { $set: { fixedWeeklyOffs: [], preferredWeeklyOffs: [6], unavailableDates: [], status: 'approved', notes: 'Prefers Saturday off' } },
    { upsert: true },
  );

  // 10. Holidays (Christmas 2026-12-25 company-wide, plus region holiday)
  await HolidayModel.findOneAndUpdate(
    { date: `${demoMonth}-25`, scopeKey: buildHolidayScopeKey('company') },
    { $set: { name: 'Christmas Day', scope: 'company', status: 'active' } },
    { upsert: true },
  );
  await HolidayModel.findOneAndUpdate(
    { date: `${demoMonth}-06`, scopeKey: buildHolidayScopeKey('company') },
    { $set: { name: 'Sunday Observance Test Holiday', scope: 'company', status: 'active' } },
    { upsert: true },
  );

  // 11. Realistic Monthly Roster + Scenario 5 (manual weekly-off edit creating a blocking conflict)
  let roster = await RosterModel.findOne({ month: demoMonth, status: { $in: ['draft', 'validated'] } });
  if (!roster) {
    const { engineInput, masterDataRevision } = await loadEngineInputForMonth(demoMonth);
    const generated = generateRoster(engineInput);
    const session = await RosterModel.startSession();
    let createdRosterId!: Types.ObjectId;
    await session.withTransaction(async () => {
      const version = await allocateMonthlyRosterVersion(demoMonth, session);
      const [r] = await RosterModel.create(
        [
          {
            month: demoMonth,
            version,
            status: 'draft',
            revision: 1,
            masterDataRevision,
            inputHash: generated.inputHash,
            contentHash: generated.contentHash,
            stale: false,
            truncated: generated.truncated,
            diagnostics: generated.diagnostics as unknown as Record<string, unknown>,
            blockingConflictCount: generated.conflicts.filter((c) => c.severity === 'blocking').length,
            warningCount: generated.conflicts.filter((c) => c.severity === 'warning').length,
            coverageSummary: {
              totalDemands: generated.coverage.length,
              metDemands: generated.coverage.filter((c) => c.status === 'met').length,
              understaffedDemands: generated.coverage.filter((c) => c.status === 'understaffed').length,
            },
            notes: 'Seeded demo monthly roster with Scenarios 1-5',
          },
        ],
        { session },
      );
      createdRosterId = r._id;

      await RosterEntryModel.insertMany(
        generated.entries.map((e) => ({
          rosterId: r._id,
          employeeId: new Types.ObjectId(e.employeeId),
          podId: new Types.ObjectId(e.podId),
          date: e.date,
          status: e.status,
          offReason: e.offReason ?? null,
          allocations: e.allocations.map((a) => ({
            brandProcessId: new Types.ObjectId(a.brandProcessId),
            brandId: new Types.ObjectId(a.brandId),
            processId: new Types.ObjectId(a.processId),
            allocationType: a.allocationType,
            role: a.role,
            shiftStart: a.shiftStart ?? null,
            shiftEnd: a.shiftEnd ?? null,
            source: a.source,
          })),
          source: e.source,
          locked: e.locked,
        })),
        { session },
      );

      // Scenario 5: Manual weekly-off change on EMP-004 for 2026-12-18 creates a schedule_caused_gap conflict
      await RosterEntryModel.updateOne(
        { rosterId: r._id, employeeId: empMap.get('EMP-004'), date: `${demoMonth}-18` },
        {
          $set: {
            status: 'OFF',
            offReason: 'MANUAL_OFF',
            allocations: [],
            source: 'manual',
            locked: true,
            note: 'Demo Scenario 5: manual weekly-off creating blocking coverage conflict',
          },
        },
        { session },
      );

      const updatedEntries = generated.entries.map((e) =>
        e.employeeId === empMap.get('EMP-004')!.toString() && e.date === `${demoMonth}-18`
          ? {
              ...e,
              status: 'OFF' as const,
              offReason: 'MANUAL_OFF' as const,
              allocations: [],
              source: 'manual' as const,
              locked: true,
            }
          : e,
      );
      await persistValidationResultForRoster(
        r._id,
        engineInput,
        masterDataRevision,
        updatedEntries,
        session,
      );
    });
    await session.endSession();
    roster = await RosterModel.findById(createdRosterId);
  }

  return {
    employeesCount: employeeDefs.length,
    brandsCount: 15,
    podsCount: podDefs.length,
    rosterId: roster!._id.toString(),
    demoMonth,
  };
}
