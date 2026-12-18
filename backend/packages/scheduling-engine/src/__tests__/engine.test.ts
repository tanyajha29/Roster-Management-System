import { describe, expect, it } from 'vitest';
import {
  buildDemands,
  computeClippedWeekOffQuota,
  EngineInput,
  EngineRosterEntry,
  generateRoster,
  hashInput,
  hashRosterContent,
  mergeConflicts,
  previewAction,
  splitMonthIntoClippedWeeks,
  suggestFixes,
  validateRoster,
} from '../index';

function makeBaseInput(overrides?: Partial<EngineInput>): EngineInput {
  return {
    month: '2026-12',
    settings: {
      timezone: 'Asia/Kolkata',
      weekStartsOn: 0,
      offsPerWeek: 1,
      quotaCountsHoliday: false,
      maxConsecutiveWorkDays: 6,
      maxAssignmentsPerEmployeePerDay: 3,
      searchBudgetNodes: 20000,
      defaultMinStaff: 1,
    },
    employees: [
      {
        id: 'emp1',
        employeeCode: 'EMP-001',
        name: 'Alice',
        podId: 'pod1',
        region: 'IN-BLR',
        startDate: '2026-01-01',
        status: 'active',
      },
      {
        id: 'emp2',
        employeeCode: 'EMP-002',
        name: 'Bob',
        podId: 'pod1',
        region: 'IN-BLR',
        startDate: '2026-01-01',
        status: 'active',
      },
    ],
    brands: [
      { id: 'br1', code: 'BR-1', name: 'Brand One', region: 'IN-BLR', status: 'active' },
    ],
    processes: [
      { id: 'pr1', code: 'PR-CHAT', name: 'Chat', status: 'active' },
    ],
    brandProcesses: [
      { id: 'bp1', brandId: 'br1', processId: 'pr1', code: 'BR-1-PR-CHAT', defaultMinStaff: 1, priority: 100, status: 'active' },
    ],
    assignments: [
      {
        id: 'asg1',
        employeeId: 'emp1',
        brandProcessId: 'bp1',
        brandId: 'br1',
        processId: 'pr1',
        role: 'primary',
        priority: 100,
        exclusive: false,
        effectiveFrom: '2026-01-01',
        status: 'active',
      },
      {
        id: 'asg2',
        employeeId: 'emp2',
        brandProcessId: 'bp1',
        brandId: 'br1',
        processId: 'pr1',
        role: 'primary',
        priority: 100,
        exclusive: false,
        effectiveFrom: '2026-01-01',
        status: 'active',
      },
    ],
    workingRules: [
      {
        id: 'wr-company',
        scope: 'company',
        name: 'Company Default',
        rulePreset: 'SUNDAY_HOLIDAY_OFF',
        operatingWeekdays: [1, 2, 3, 4, 5, 6],
        minStaff: 1,
        dateExceptions: [],
        effectiveFrom: '2026-01-01',
        priority: 100,
        status: 'active',
      },
    ],
    availability: [],
    leaves: [],
    holidays: [],
    ...overrides,
  };
}

describe('Pure Scheduling Engine & Independent Validator', () => {
  it('is 100% deterministic across repeated runs', () => {
    const input = makeBaseInput();
    const run1 = generateRoster(input);
    const run2 = generateRoster(input);
    expect(run1.inputHash).toBe(run2.inputHash);
    expect(run1.contentHash).toBe(run2.contentHash);
    expect(run1.entries).toEqual(run2.entries);
    expect(run1.conflicts).toEqual(run2.conflicts);
  });

  it('handles 365-day vs SUNDAY_HOLIDAY_OFF calendars and different process calendars under the same brand', () => {
    const input = makeBaseInput({
      processes: [
        { id: 'pr1', code: 'PR-CHAT', name: 'Chat', status: 'active' },
        { id: 'pr2', code: 'PR-VOICE', name: 'Voice', status: 'active' },
      ],
      brandProcesses: [
        { id: 'bp1', brandId: 'br1', processId: 'pr1', code: 'BR-1-CHAT', defaultMinStaff: 1, priority: 100, status: 'active' },
        { id: 'bp2', brandId: 'br1', processId: 'pr2', code: 'BR-1-VOICE', defaultMinStaff: 1, priority: 100, status: 'active' },
      ],
      workingRules: [
        {
          id: 'wr-comp',
          scope: 'company',
          name: 'Sunday Holiday Off',
          rulePreset: 'SUNDAY_HOLIDAY_OFF',
          operatingWeekdays: [1, 2, 3, 4, 5, 6],
          minStaff: 1,
          dateExceptions: [],
          effectiveFrom: '2026-01-01',
          priority: 100,
          status: 'active',
        },
        {
          id: 'wr-bp1',
          scope: 'brand_process',
          brandId: 'br1',
          brandProcessId: 'bp1',
          name: 'Chat 365',
          rulePreset: 'ALL_365',
          operatingWeekdays: [0, 1, 2, 3, 4, 5, 6],
          minStaff: 1,
          dateExceptions: [
            { date: '2026-12-25', isOpen: false, reason: 'Special shutdown' },
          ],
          effectiveFrom: '2026-01-01',
          priority: 200,
          status: 'active',
        },
      ],
      holidays: [
        { id: 'h1', date: '2026-12-06', name: 'Sunday Holiday', scope: 'company', status: 'active' },
        { id: 'h2', date: '2026-12-25', name: 'Christmas', scope: 'company', status: 'active' },
      ],
    });

    const demands = buildDemands(input);
    // 2026-12 has 31 days. bp1 is ALL_365 except explicit closed exception 2026-12-25 -> 30 open days
    const bp1Demands = demands.filter((d) => d.brandProcessId === 'bp1');
    expect(bp1Demands.length).toBe(30);
    // bp2 uses company SUNDAY_HOLIDAY_OFF: Dec 2026 has 4 Sundays (6, 13, 20, 27) + Christmas (25).
    // Dec 6 is both Sunday and Holiday (no duplicate closure!), so 31 - 5 = 26 open days!
    const bp2Demands = demands.filter((d) => d.brandProcessId === 'bp2');
    expect(bp2Demands.length).toBe(26);
  });

  it('enforces whole-rule precedence without merging fields across scopes', () => {
    const input = makeBaseInput({
      workingRules: [
        {
          id: 'wr-comp',
          scope: 'company',
          name: 'Company Rule',
          rulePreset: 'SUNDAY_HOLIDAY_OFF',
          operatingWeekdays: [1, 2, 3, 4, 5, 6],
          minStaff: 1,
          weekdayStaffing: { '1': 5 },
          dateExceptions: [],
          effectiveFrom: '2026-01-01',
          priority: 100,
          status: 'active',
        },
        {
          id: 'wr-brand',
          scope: 'brand',
          brandId: 'br1',
          name: 'Brand Rule Override',
          rulePreset: 'ALL_365',
          operatingWeekdays: [0, 1, 2, 3, 4, 5, 6],
          minStaff: 2,
          // Note: no weekdayStaffing on brand rule -> must NOT inherit '1': 5 from company rule!
          dateExceptions: [],
          effectiveFrom: '2026-01-01',
          priority: 100,
          status: 'active',
        },
      ],
    });
    const demands = buildDemands(input);
    const monday = demands.find((d) => d.date === '2026-12-07');
    expect(monday?.requiredMinStaff).toBe(2);
    expect(monday?.applicableRuleId).toBe('wr-brand');
  });

  it('treats pending leave as informational and approved leave/comp-off/unavailable/fixed-off as hard blocks', () => {
    const input = makeBaseInput({
      leaves: [
        { id: 'l1', employeeId: 'emp1', leaveType: 'planned', startDate: '2026-12-01', endDate: '2026-12-01', status: 'pending' },
        { id: 'l2', employeeId: 'emp1', leaveType: 'comp_off', startDate: '2026-12-02', endDate: '2026-12-02', status: 'approved' },
      ],
      availability: [
        {
          id: 'av1',
          employeeId: 'emp2',
          fixedWeeklyOffs: [6], // Saturdays
          preferredWeeklyOffs: [5],
          unavailableDates: ['2026-12-03'],
          effectiveFrom: '2026-01-01',
          status: 'approved',
        },
      ],
    });

    const res = generateRoster(input);
    // Dec 2: emp1 must be LEAVE (COMP_OFF)
    const emp1Dec2 = res.entries.find((e) => e.employeeId === 'emp1' && e.date === '2026-12-02');
    expect(emp1Dec2?.status).toBe('LEAVE');
    expect(emp1Dec2?.offReason).toBe('COMP_OFF');

    // Dec 3: emp2 must be UNAVAILABLE
    const emp2Dec3 = res.entries.find((e) => e.employeeId === 'emp2' && e.date === '2026-12-03');
    expect(emp2Dec3?.status).toBe('UNAVAILABLE');

    // Dec 5 (Saturday): emp2 must be OFF (FIXED_WEEKLY_OFF)
    const emp2Dec5 = res.entries.find((e) => e.employeeId === 'emp2' && e.date === '2026-12-05');
    expect(emp2Dec5?.status).toBe('OFF');
    expect(emp2Dec5?.offReason).toBe('FIXED_WEEKLY_OFF');

    // Pending leave on Dec 1 does NOT block emp1 from being eligible
    const dec1Metric = res.coverage.find((c) => c.date === '2026-12-01');
    expect(dec1Metric?.eligiblePool).toBe(2);
    expect(res.conflicts.filter((c) => c.severity === 'blocking')).toHaveLength(0);
  });

  it('prevents double-counting shared employees in assignableCapacity and detects allocation_conflict', () => {
    const input = makeBaseInput({
      employees: [
        { id: 'emp1', employeeCode: 'EMP-001', name: 'Shared', podId: 'pod1', region: 'IN-BLR', startDate: '2026-01-01', status: 'active' },
      ],
      brands: [
        { id: 'br1', code: 'BR-1', name: 'Brand 1', region: 'IN-BLR', status: 'active' },
        { id: 'br2', code: 'BR-2', name: 'Brand 2', region: 'IN-BLR', status: 'active' },
      ],
      brandProcesses: [
        { id: 'bp1', brandId: 'br1', processId: 'pr1', code: 'BR-1-CHAT', defaultMinStaff: 1, priority: 100, status: 'active' },
        { id: 'bp2', brandId: 'br2', processId: 'pr1', code: 'BR-2-CHAT', defaultMinStaff: 1, priority: 90, status: 'active' },
      ],
      assignments: [
        { id: 'a1', employeeId: 'emp1', brandProcessId: 'bp1', brandId: 'br1', processId: 'pr1', role: 'primary', priority: 100, exclusive: true, effectiveFrom: '2026-01-01', status: 'active' },
        { id: 'a2', employeeId: 'emp1', brandProcessId: 'bp2', brandId: 'br2', processId: 'pr1', role: 'primary', priority: 100, exclusive: false, effectiveFrom: '2026-01-01', status: 'active' },
      ],
    });

    const res = generateRoster(input);
    const dec1Bp1 = res.coverage.find((c) => c.date === '2026-12-01' && c.brandProcessId === 'bp1')!;
    const dec1Bp2 = res.coverage.find((c) => c.date === '2026-12-01' && c.brandProcessId === 'bp2')!;

    // Joint assignable capacity sum cannot exceed 1 for exclusive shared employee!
    expect(dec1Bp1.assignableCapacity + dec1Bp2.assignableCapacity).toBe(1);
    expect(dec1Bp2.eligiblePool).toBe(1);
    expect(dec1Bp2.assignableCapacity).toBe(0);

    const bp2Conflict = res.conflicts.find((c) => c.date === '2026-12-01' && c.brandProcessId === 'bp2');
    expect(bp2Conflict?.rootCause).toBe('allocation_conflict');
  });

  it('allows non-overlapping half-open shifts on same day and rejects overlapping & overnight cross-midnight shifts', () => {
    const input = makeBaseInput({
      employees: [
        { id: 'emp1', employeeCode: 'EMP-001', name: 'Dual Shift', podId: 'pod1', region: 'IN-BLR', startDate: '2026-01-01', status: 'active' },
      ],
      brands: [
        { id: 'br1', code: 'BR-1', name: 'Brand 1', region: 'IN-BLR', status: 'active' },
        { id: 'br2', code: 'BR-2', name: 'Brand 2', region: 'IN-BLR', status: 'active' },
      ],
      brandProcesses: [
        { id: 'bp1', brandId: 'br1', processId: 'pr1', code: 'BR-1-CHAT', defaultMinStaff: 1, priority: 100, status: 'active' },
        { id: 'bp2', brandId: 'br2', processId: 'pr1', code: 'BR-2-CHAT', defaultMinStaff: 1, priority: 90, status: 'active' },
      ],
      assignments: [
        { id: 'a1', employeeId: 'emp1', brandProcessId: 'bp1', brandId: 'br1', processId: 'pr1', role: 'primary', priority: 100, exclusive: false, shiftStart: '09:00', shiftEnd: '13:00', effectiveFrom: '2026-01-01', status: 'active' },
        { id: 'a2', employeeId: 'emp1', brandProcessId: 'bp2', brandId: 'br2', processId: 'pr1', role: 'primary', priority: 100, exclusive: false, shiftStart: '13:00', shiftEnd: '17:00', effectiveFrom: '2026-01-01', status: 'active' },
      ],
    });

    const res = generateRoster(input);
    const dec1 = res.entries.find((e) => e.date === '2026-12-01' && e.employeeId === 'emp1');
    expect(dec1?.status).toBe('WORK');
    expect(dec1?.allocations).toHaveLength(2);

    // Now test overnight cross-midnight overlap detection from adjacentEntries (Nov 30 22:00-06:00 bleeding into Dec 1 05:00-13:00)
    const overnightInput = makeBaseInput({
      employees: [
        { id: 'emp1', employeeCode: 'EMP-001', name: 'Night', podId: 'pod1', region: 'IN-BLR', startDate: '2026-01-01', status: 'active' },
      ],
      assignments: [
        { id: 'a1', employeeId: 'emp1', brandProcessId: 'bp1', brandId: 'br1', processId: 'pr1', role: 'primary', priority: 100, exclusive: false, shiftStart: '05:00', shiftEnd: '13:00', effectiveFrom: '2026-01-01', status: 'active' },
      ],
      adjacentEntries: [
        {
          employeeId: 'emp1',
          podId: 'pod1',
          date: '2026-11-30',
          status: 'WORK',
          allocations: [
            { brandProcessId: 'bp1', brandId: 'br1', processId: 'pr1', allocationType: 'WORK', role: 'primary', shiftStart: '22:00', shiftEnd: '06:00', source: 'engine' },
          ],
          source: 'engine',
          locked: false,
        },
      ],
    });

    const badEntries: EngineRosterEntry[] = [
      {
        employeeId: 'emp1',
        podId: 'pod1',
        date: '2026-12-01',
        status: 'WORK',
        allocations: [
          { brandProcessId: 'bp1', brandId: 'br1', processId: 'pr1', allocationType: 'WORK', role: 'primary', shiftStart: '05:00', shiftEnd: '13:00', source: 'manual' },
        ],
        source: 'manual',
        locked: true,
      },
    ];
    const val = validateRoster(overnightInput, badEntries);
    expect(val.valid).toBe(false);
    expect(val.conflicts.some((c) => c.explanation.includes('Overnight shift'))).toBe(true);
  });

  it('computes month-clipped weekly-off quotas correctly without cross-month carry', () => {
    const weeks = splitMonthIntoClippedWeeks(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'], 0);
    // Dec 1 is Tue, Dec 5 is Sat (5 days before Sunday Dec 6)
    expect(weeks[0]).toHaveLength(5);
    expect(computeClippedWeekOffQuota(1, weeks[0].length)).toBe(0); // floor(1*5/7)=0
    expect(computeClippedWeekOffQuota(2, weeks[0].length)).toBe(1); // floor(2*5/7)=1
    expect(computeClippedWeekOffQuota(1, 7)).toBe(1);
  });

  it('marks truncated=true when search budget is exhausted and preserves diagnostics', () => {
    const input = makeBaseInput({
      settings: {
        ...makeBaseInput().settings,
        searchBudgetNodes: 1,
      },
    });
    const res = generateRoster(input);
    expect(res.truncated).toBe(true);
    expect(res.diagnostics.nodesVisited).toBeGreaterThanOrEqual(1);
    expect(res.diagnostics.truncated).toBe(true);
  });

  it('merges conflicts cleanly without duplication and generates action previews', () => {
    const input = makeBaseInput({
      employees: [
        { id: 'emp1', employeeCode: 'EMP-001', name: 'Solo', podId: 'pod1', region: 'IN-BLR', startDate: '2026-01-01', status: 'active' },
      ],
      assignments: [
        { id: 'a1', employeeId: 'emp1', brandProcessId: 'bp1', brandId: 'br1', processId: 'pr1', role: 'primary', priority: 100, exclusive: false, effectiveFrom: '2026-01-01', status: 'active' },
      ],
      leaves: [
        { id: 'l1', employeeId: 'emp1', leaveType: 'sick', startDate: '2026-12-07', endDate: '2026-12-07', status: 'approved' },
      ],
    });
    const res = generateRoster(input);
    const gap = res.conflicts.find((c) => c.date === '2026-12-07' && c.type === 'COVERAGE_GAP');
    expect(gap).toBeDefined();
    expect(gap?.rootCause).toBe('temporary_unavailability');

    const withSuggestions = suggestFixes(input, res.entries, res.conflicts);
    expect(withSuggestions[0].suggestions.length).toBeGreaterThan(0);

    const preview = previewAction(input, res.entries, {
      actionType: 'CLOSE_DAY',
      params: { date: '2026-12-07', brandProcessId: 'bp1' },
    });
    expect(preview.expectedImprovement.resolvedConflicts).toBe(1);
    expect(preview.validationDelta.afterBlocking).toBeLessThan(preview.validationDelta.beforeBlocking);

    const merged = mergeConflicts(res.conflicts, res.conflicts);
    expect(merged).toHaveLength(res.conflicts.length);
  });

  it('property invariant: zero blocking conflicts is equivalent to full validator passing all hard invariants', () => {
    const input = makeBaseInput({
      settings: {
        ...makeBaseInput().settings,
        maxConsecutiveWorkDays: 5,
      },
    });
    const gen = generateRoster(input);
    const reval = validateRoster(input, gen.entries);
    const blockingCount = reval.conflicts.filter((c) => c.severity === 'blocking').length;
    expect(reval.valid).toBe(blockingCount === 0);
    expect(reval.blockingConflictCount).toBe(blockingCount);
    expect(reval.inputHash).toBe(hashInput(input));
    expect(reval.contentHash).toBe(hashRosterContent(gen.entries));
  });
});
