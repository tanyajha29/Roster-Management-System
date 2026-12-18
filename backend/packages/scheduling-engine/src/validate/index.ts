import { allocateDateJointly } from '../allocation';
import {
  addDays,
  computeClippedWeekOffQuota,
  getMonthDates,
  intervalsOverlap,
  isDateInRange,
  isValidShiftWindow,
  resolveHolidayOnDate,
  splitMonthIntoClippedWeeks,
  TimelineInterval,
  toTimelineInterval,
} from '../calendar';
import {
  buildConflictFingerprint,
  buildCoverageSuggestions,
  classifyCoverageRootCause,
} from '../conflicts';
import { buildDemands } from '../demand';
import { checkEmployeeDailyEligibility, evaluateDemandEligibility } from '../eligibility';
import { hashInput, hashRosterContent } from '../hash';
import {
  DemandCoverageMetric,
  DemandEligibility,
  EngineConflict,
  EngineDemand,
  EngineInput,
  EngineRosterEntry,
  EngineValidationResult,
} from '../types';

export function validateRoster(
  input: EngineInput,
  entries: EngineRosterEntry[],
): EngineValidationResult {
  const monthDates = getMonthDates(input.month);
  const monthDateSet = new Set(monthDates);
  const demands = buildDemands(input);
  const employeeMap = new Map(input.employees.map((e) => [e.id, e]));
  const brandMap = new Map(input.brands.map((b) => [b.id, b]));

  const demandsByDate = new Map<string, EngineDemand[]>();
  const demandByKey = new Map<string, EngineDemand>();
  for (const d of demands) {
    const list = demandsByDate.get(d.date) ?? [];
    list.push(d);
    demandsByDate.set(d.date, list);
    demandByKey.set(`${d.date}:${d.brandProcessId}`, d);
  }

  const eligibilityByKey = new Map<string, DemandEligibility>();
  for (const d of demands) {
    eligibilityByKey.set(`${d.date}:${d.brandProcessId}`, evaluateDemandEligibility(d, input));
  }

  const adjacentByEmployee = new Map<string, EngineRosterEntry[]>();
  for (const adj of input.adjacentEntries ?? []) {
    const list = adjacentByEmployee.get(adj.employeeId) ?? [];
    list.push(adj);
    adjacentByEmployee.set(adj.employeeId, list);
  }

  const conflicts: EngineConflict[] = [];
  const entriesByDateAndEmployee = new Map<string, EngineRosterEntry>();
  const duplicateEntryKeys = new Set<string>();

  for (const entry of entries) {
    const key = `${entry.date}:${entry.employeeId}`;
    if (entriesByDateAndEmployee.has(key)) {
      duplicateEntryKeys.add(key);
      conflicts.push({
        fingerprint: buildConflictFingerprint({
          type: 'HARD_CONSTRAINT_VIOLATION',
          date: entry.date,
          employeeId: entry.employeeId,
          code: 'DUPLICATE_ROSTER_ENTRY',
        }),
        type: 'HARD_CONSTRAINT_VIOLATION',
        severity: 'blocking',
        rootCause: 'allocation_conflict',
        status: 'open',
        date: entry.date,
        employeeId: entry.employeeId,
        eligibleEmployeeIds: [],
        scheduledEmployeeIds: [],
        blockedEmployees: [],
        explanation: `Duplicate roster entry for employee ${entry.employeeId} on ${entry.date}.`,
        suggestions: [],
      });
    } else {
      entriesByDateAndEmployee.set(key, entry);
    }
  }

  // Track valid scheduled employees per demand (distinct)
  const validScheduledByDemand = new Map<string, Set<string>>();
  for (const d of demands) {
    validScheduledByDemand.set(`${d.date}:${d.brandProcessId}`, new Set());
  }

  // Helper to get adjacent intervals (from entries on d-1/d+1 or adjacentEntries)
  const allEntriesByEmployee = new Map<string, EngineRosterEntry[]>();
  for (const entry of entries) {
    const list = allEntriesByEmployee.get(entry.employeeId) ?? [];
    list.push(entry);
    allEntriesByEmployee.set(entry.employeeId, list);
  }
  for (const [empId, list] of adjacentByEmployee.entries()) {
    const existing = allEntriesByEmployee.get(empId) ?? [];
    allEntriesByEmployee.set(empId, [...existing, ...list]);
  }

  // 1. Validate every entry independently
  for (const entry of entries) {
    const emp = employeeMap.get(entry.employeeId);
    if (!emp) {
      conflicts.push({
        fingerprint: buildConflictFingerprint({
          type: 'HARD_CONSTRAINT_VIOLATION',
          date: entry.date,
          employeeId: entry.employeeId,
          code: 'UNKNOWN_EMPLOYEE',
        }),
        type: 'HARD_CONSTRAINT_VIOLATION',
        severity: 'blocking',
        rootCause: 'allocation_conflict',
        status: 'open',
        date: entry.date,
        employeeId: entry.employeeId,
        eligibleEmployeeIds: [],
        scheduledEmployeeIds: [],
        blockedEmployees: [],
        explanation: `Roster entry references unknown employee ${entry.employeeId}.`,
        suggestions: [],
      });
      continue;
    }

    if (!monthDateSet.has(entry.date)) {
      conflicts.push({
        fingerprint: buildConflictFingerprint({
          type: 'HARD_CONSTRAINT_VIOLATION',
          date: entry.date,
          employeeId: entry.employeeId,
          code: 'OUTSIDE_MONTH',
        }),
        type: 'HARD_CONSTRAINT_VIOLATION',
        severity: 'blocking',
        rootCause: 'allocation_conflict',
        status: 'open',
        date: entry.date,
        employeeId: entry.employeeId,
        eligibleEmployeeIds: [],
        scheduledEmployeeIds: [],
        blockedEmployees: [],
        explanation: `Roster entry date ${entry.date} does not belong to roster month ${input.month}.`,
        suggestions: [],
      });
      continue;
    }

    if (entry.status !== 'WORK') {
      if (entry.allocations.length > 0) {
        conflicts.push({
          fingerprint: buildConflictFingerprint({
            type: 'HARD_CONSTRAINT_VIOLATION',
            date: entry.date,
            employeeId: entry.employeeId,
            code: 'NON_WORK_WITH_ALLOCATIONS',
          }),
          type: 'HARD_CONSTRAINT_VIOLATION',
          severity: 'blocking',
          rootCause: 'allocation_conflict',
          status: 'open',
          date: entry.date,
          employeeId: entry.employeeId,
          eligibleEmployeeIds: [],
          scheduledEmployeeIds: [],
          blockedEmployees: [],
          explanation: `Entry on ${entry.date} has status ${entry.status} but contains WORK allocations.`,
          suggestions: [],
        });
      }
      continue;
    }

    // status === 'WORK'
    if (entry.allocations.length === 0) {
      conflicts.push({
        fingerprint: buildConflictFingerprint({
          type: 'HARD_CONSTRAINT_VIOLATION',
          date: entry.date,
          employeeId: entry.employeeId,
          code: 'WORK_WITHOUT_ALLOCATIONS',
        }),
        type: 'HARD_CONSTRAINT_VIOLATION',
        severity: 'blocking',
        rootCause: 'allocation_conflict',
        status: 'open',
        date: entry.date,
        employeeId: entry.employeeId,
        eligibleEmployeeIds: [],
        scheduledEmployeeIds: [],
        blockedEmployees: [],
        explanation: `Employee ${emp.employeeCode} is marked WORK on ${entry.date} without any brand-process allocation.`,
        suggestions: [],
      });
      continue;
    }

    const dailyElig = checkEmployeeDailyEligibility(emp, entry.date, input.availability, input.leaves);
    if (!dailyElig.eligible) {
      conflicts.push({
        fingerprint: buildConflictFingerprint({
          type: 'HARD_CONSTRAINT_VIOLATION',
          date: entry.date,
          employeeId: entry.employeeId,
          code: `INELIGIBLE_${dailyElig.reasons.join('_')}`,
        }),
        type: 'HARD_CONSTRAINT_VIOLATION',
        severity: 'blocking',
        rootCause: 'temporary_unavailability',
        status: 'open',
        date: entry.date,
        employeeId: entry.employeeId,
        eligibleEmployeeIds: [],
        scheduledEmployeeIds: [],
        blockedEmployees: [{ employeeId: emp.id, reason: dailyElig.reasons.join(', ') }],
        explanation: `Employee ${emp.employeeCode} is scheduled WORK on ${entry.date} despite hard block(s): ${dailyElig.reasons.join(', ')}.`,
        suggestions: [],
      });
    }

    // Check daily cap
    const maxDaily = emp.maxAssignmentsPerDay ?? input.settings.maxAssignmentsPerEmployeePerDay;
    if (entry.allocations.length > maxDaily) {
      conflicts.push({
        fingerprint: buildConflictFingerprint({
          type: 'HARD_CONSTRAINT_VIOLATION',
          date: entry.date,
          employeeId: entry.employeeId,
          code: 'DAILY_CAP_EXCEEDED',
        }),
        type: 'HARD_CONSTRAINT_VIOLATION',
        severity: 'blocking',
        rootCause: 'allocation_conflict',
        status: 'open',
        date: entry.date,
        employeeId: entry.employeeId,
        eligibleEmployeeIds: [],
        scheduledEmployeeIds: [],
        blockedEmployees: [],
        explanation: `Employee ${emp.employeeCode} has ${entry.allocations.length} allocations on ${entry.date}, exceeding daily cap ${maxDaily}.`,
        suggestions: [],
      });
    }

    const seenBrandProcesses = new Set<string>();
    const intervalsOnDay: Array<{ bpId: string; interval: TimelineInterval }> = [];
    let hasInvalidAllocationOnDay = false;

    for (const alloc of entry.allocations) {
      if (seenBrandProcesses.has(alloc.brandProcessId)) {
        hasInvalidAllocationOnDay = true;
        conflicts.push({
          fingerprint: buildConflictFingerprint({
            type: 'HARD_CONSTRAINT_VIOLATION',
            date: entry.date,
            brandProcessId: alloc.brandProcessId,
            employeeId: entry.employeeId,
            code: 'DUPLICATE_ALLOCATION',
          }),
          type: 'HARD_CONSTRAINT_VIOLATION',
          severity: 'blocking',
          rootCause: 'allocation_conflict',
          status: 'open',
          date: entry.date,
          brandProcessId: alloc.brandProcessId,
          brandId: alloc.brandId,
          processId: alloc.processId,
          employeeId: entry.employeeId,
          eligibleEmployeeIds: [],
          scheduledEmployeeIds: [],
          blockedEmployees: [],
          explanation: `Duplicate allocation of employee ${emp.employeeCode} to brand-process ${alloc.brandProcessId} on ${entry.date}.`,
          suggestions: [],
        });
      }
      seenBrandProcesses.add(alloc.brandProcessId);

      // Check open demand
      const demand = demandByKey.get(`${entry.date}:${alloc.brandProcessId}`);
      if (!demand || !demand.isOpen) {
        hasInvalidAllocationOnDay = true;
        conflicts.push({
          fingerprint: buildConflictFingerprint({
            type: 'HARD_CONSTRAINT_VIOLATION',
            date: entry.date,
            brandProcessId: alloc.brandProcessId,
            employeeId: entry.employeeId,
            code: 'CLOSED_CALENDAR_ALLOCATION',
          }),
          type: 'HARD_CONSTRAINT_VIOLATION',
          severity: 'blocking',
          rootCause: 'allocation_conflict',
          status: 'open',
          date: entry.date,
          brandProcessId: alloc.brandProcessId,
          brandId: alloc.brandId,
          processId: alloc.processId,
          employeeId: entry.employeeId,
          eligibleEmployeeIds: [],
          scheduledEmployeeIds: [],
          blockedEmployees: [],
          explanation: `Employee ${emp.employeeCode} is allocated to closed brand-process ${alloc.brandProcessId} on ${entry.date}.`,
          suggestions: [],
        });
      }

      // Verify effective assignment
      const matchingAssignments = input.assignments.filter(
        (a) =>
          a.status === 'active' &&
          a.employeeId === entry.employeeId &&
          a.brandProcessId === alloc.brandProcessId &&
          isDateInRange(entry.date, a.effectiveFrom, a.effectiveTo) &&
          isValidShiftWindow(a.shiftStart, a.shiftEnd),
      );
      const exactAsg =
        matchingAssignments.find(
          (a) =>
            (a.shiftStart ?? null) === (alloc.shiftStart ?? null) &&
            (a.shiftEnd ?? null) === (alloc.shiftEnd ?? null),
        ) ?? matchingAssignments[0];

      if (!exactAsg) {
        hasInvalidAllocationOnDay = true;
        conflicts.push({
          fingerprint: buildConflictFingerprint({
            type: 'HARD_CONSTRAINT_VIOLATION',
            date: entry.date,
            brandProcessId: alloc.brandProcessId,
            employeeId: entry.employeeId,
            code: 'INVALID_ASSIGNMENT',
          }),
          type: 'HARD_CONSTRAINT_VIOLATION',
          severity: 'blocking',
          rootCause: 'insufficient_eligible',
          status: 'open',
          date: entry.date,
          brandProcessId: alloc.brandProcessId,
          brandId: alloc.brandId,
          processId: alloc.processId,
          employeeId: entry.employeeId,
          eligibleEmployeeIds: [],
          scheduledEmployeeIds: [],
          blockedEmployees: [],
          explanation: `Employee ${emp.employeeCode} lacks an effective active assignment for ${alloc.brandProcessId} on ${entry.date}.`,
          suggestions: [],
        });
      } else if (exactAsg.exclusive && entry.allocations.length > 1) {
        hasInvalidAllocationOnDay = true;
        conflicts.push({
          fingerprint: buildConflictFingerprint({
            type: 'HARD_CONSTRAINT_VIOLATION',
            date: entry.date,
            brandProcessId: alloc.brandProcessId,
            employeeId: entry.employeeId,
            code: 'EXCLUSIVE_ASSIGNMENT_CONFLICT',
          }),
          type: 'HARD_CONSTRAINT_VIOLATION',
          severity: 'blocking',
          rootCause: 'allocation_conflict',
          status: 'open',
          date: entry.date,
          brandProcessId: alloc.brandProcessId,
          brandId: alloc.brandId,
          processId: alloc.processId,
          employeeId: entry.employeeId,
          eligibleEmployeeIds: [],
          scheduledEmployeeIds: [],
          blockedEmployees: [],
          explanation: `Exclusive assignment for ${emp.employeeCode} on ${entry.date} cannot coexist with other allocations.`,
          suggestions: [],
        });
      }

      if (!isValidShiftWindow(alloc.shiftStart, alloc.shiftEnd)) {
        hasInvalidAllocationOnDay = true;
        conflicts.push({
          fingerprint: buildConflictFingerprint({
            type: 'HARD_CONSTRAINT_VIOLATION',
            date: entry.date,
            brandProcessId: alloc.brandProcessId,
            employeeId: entry.employeeId,
            code: 'INVALID_SHIFT_WINDOW',
          }),
          type: 'HARD_CONSTRAINT_VIOLATION',
          severity: 'blocking',
          rootCause: 'allocation_conflict',
          status: 'open',
          date: entry.date,
          brandProcessId: alloc.brandProcessId,
          employeeId: entry.employeeId,
          eligibleEmployeeIds: [],
          scheduledEmployeeIds: [],
          blockedEmployees: [],
          explanation: `Invalid or zero-length shift window for ${emp.employeeCode} on ${entry.date}.`,
          suggestions: [],
        });
      } else {
        const interval = toTimelineInterval(entry.date, alloc.shiftStart, alloc.shiftEnd);
        for (const prev of intervalsOnDay) {
          if (intervalsOverlap(interval, prev.interval)) {
            hasInvalidAllocationOnDay = true;
            conflicts.push({
              fingerprint: buildConflictFingerprint({
                type: 'HARD_CONSTRAINT_VIOLATION',
                date: entry.date,
                employeeId: entry.employeeId,
                code: 'SHIFT_OVERLAP',
              }),
              type: 'HARD_CONSTRAINT_VIOLATION',
              severity: 'blocking',
              rootCause: 'allocation_conflict',
              status: 'open',
              date: entry.date,
              employeeId: entry.employeeId,
              eligibleEmployeeIds: [],
              scheduledEmployeeIds: [],
              blockedEmployees: [],
              explanation: `Overlapping shift intervals for employee ${emp.employeeCode} on ${entry.date}.`,
              suggestions: [],
            });
          }
        }
        intervalsOnDay.push({ bpId: alloc.brandProcessId, interval });

        // Check cross-midnight overlap with prev day (d-1) ONLY once per overlap pair (checking against prevDate avoids duplicating on both sides)
        const prevDate = addDays(entry.date, -1);
        const empOtherEntries = allEntriesByEmployee.get(entry.employeeId) ?? [];
        const prevEntry = empOtherEntries.find((e) => e.date === prevDate && e.status === 'WORK');
        if (prevEntry) {
          for (const prevAlloc of prevEntry.allocations) {
            if (isValidShiftWindow(prevAlloc.shiftStart, prevAlloc.shiftEnd)) {
              const prevInterval = toTimelineInterval(prevDate, prevAlloc.shiftStart, prevAlloc.shiftEnd);
              if (intervalsOverlap(prevInterval, interval)) {
                hasInvalidAllocationOnDay = true;
                conflicts.push({
                  fingerprint: buildConflictFingerprint({
                    type: 'HARD_CONSTRAINT_VIOLATION',
                    date: entry.date,
                    employeeId: entry.employeeId,
                    code: 'OVERNIGHT_SHIFT_OVERLAP',
                  }),
                  type: 'HARD_CONSTRAINT_VIOLATION',
                  severity: 'blocking',
                  rootCause: 'allocation_conflict',
                  status: 'open',
                  date: entry.date,
                  employeeId: entry.employeeId,
                  eligibleEmployeeIds: [],
                  scheduledEmployeeIds: [],
                  blockedEmployees: [],
                  explanation: `Overnight shift from ${prevDate} overlaps with shift on ${entry.date} for employee ${emp.employeeCode}.`,
                  suggestions: [],
                });
              }
            }
          }
        }
      }

      if (
        dailyElig.eligible &&
        exactAsg &&
        demand &&
        demand.isOpen &&
        !hasInvalidAllocationOnDay &&
        entry.allocations.length <= maxDaily &&
        !duplicateEntryKeys.has(`${entry.date}:${entry.employeeId}`)
      ) {
        validScheduledByDemand.get(`${entry.date}:${alloc.brandProcessId}`)?.add(entry.employeeId);
      }
    }
  }

  // 2. Check consecutive work days & weekly off quotas per active employee
  const activeEmployees = input.employees.filter((e) => e.status === 'active');
  const weeks = splitMonthIntoClippedWeeks(monthDates, input.settings.weekStartsOn);

  for (const emp of activeEmployees) {
    // Consecutive work days
    if (input.settings.maxConsecutiveWorkDays != null) {
      let streak = 0;
      // Include trailing consecutive work days from adjacentEntries immediately before month start
      const firstMonthDate = monthDates[0];
      if (firstMonthDate) {
        for (let back = 1; back <= input.settings.maxConsecutiveWorkDays; back++) {
          const checkDate = addDays(firstMonthDate, -back);
          const adj = (adjacentByEmployee.get(emp.id) ?? []).find((e) => e.date === checkDate);
          if (adj && adj.status === 'WORK') streak++;
          else break;
        }
      }

      for (const date of monthDates) {
        const entry = entriesByDateAndEmployee.get(`${date}:${emp.id}`);
        if (entry?.status === 'WORK') {
          streak++;
          if (streak > input.settings.maxConsecutiveWorkDays) {
            conflicts.push({
              fingerprint: buildConflictFingerprint({
                type: 'HARD_CONSTRAINT_VIOLATION',
                date,
                employeeId: emp.id,
                code: 'MAX_CONSECUTIVE_WORK_DAYS',
              }),
              type: 'HARD_CONSTRAINT_VIOLATION',
              severity: 'blocking',
              rootCause: 'allocation_conflict',
              status: 'open',
              date,
              employeeId: emp.id,
              eligibleEmployeeIds: [],
              scheduledEmployeeIds: [],
              blockedEmployees: [],
              explanation: `Employee ${emp.employeeCode} worked ${streak} consecutive days ending ${date}, exceeding limit of ${input.settings.maxConsecutiveWorkDays}.`,
              suggestions: [],
            });
          }
        } else {
          streak = 0;
        }
      }
    }

    // Clipped weekly-off quota warnings
    for (const weekDates of weeks) {
      const employedDates = weekDates.filter((d) => isDateInRange(d, emp.startDate, emp.endDate));
      if (employedDates.length === 0) continue;
      const quota = computeClippedWeekOffQuota(input.settings.offsPerWeek, employedDates.length);
      if (quota <= 0) continue;

      let qualifyingOffs = 0;
      for (const d of employedDates) {
        const entry = entriesByDateAndEmployee.get(`${d}:${emp.id}`);
        if (!entry) continue;
        if (entry.status === 'OFF' || entry.status === 'LEAVE' || entry.status === 'UNAVAILABLE') {
          qualifyingOffs++;
        } else if (entry.status === 'HOLIDAY' && input.settings.quotaCountsHoliday) {
          qualifyingOffs++;
        } else if (input.settings.quotaCountsHoliday) {
          const hol = resolveHolidayOnDate(input.holidays, d, '', emp.region);
          if (hol.isHoliday && entry.status !== 'WORK') {
            qualifyingOffs++;
          }
        }
      }

      if (qualifyingOffs < quota) {
        const weekEnd = employedDates[employedDates.length - 1];
        conflicts.push({
          fingerprint: buildConflictFingerprint({
            type: 'SOFT_QUOTA_WARNING',
            date: weekEnd,
            employeeId: emp.id,
            code: `WEEKLY_OFF_QUOTA_${employedDates[0]}_${weekEnd}`,
          }),
          type: 'SOFT_QUOTA_WARNING',
          severity: 'warning',
          rootCause: null,
          status: 'open',
          date: weekEnd,
          employeeId: emp.id,
          eligibleEmployeeIds: [],
          scheduledEmployeeIds: [],
          blockedEmployees: [],
          explanation: `Employee ${emp.employeeCode} received ${qualifyingOffs}/${quota} weekly offs in week ${employedDates[0]}..${weekEnd}.`,
          suggestions: [],
        });
      }
    }
  }

  // 3. Recompute joint assignableCapacity per date independently & compute demand coverage
  const coverage: DemandCoverageMetric[] = [];
  const employeesMap = new Map(input.employees.map((e) => [e.id, e]));

  for (const date of monthDates) {
    const dayDemands = demandsByDate.get(date) ?? [];
    if (dayDemands.length === 0) continue;

    const dayEligMap = new Map<string, DemandEligibility>();
    const allEligibleOnDate = new Set<string>();
    for (const d of dayDemands) {
      const elig = eligibilityByKey.get(`${date}:${d.brandProcessId}`)!;
      dayEligMap.set(d.brandProcessId, elig);
      for (const empId of elig.eligibleEmployeeIds) {
        allEligibleOnDate.add(empId);
      }
    }

    const jointCapResult = allocateDateJointly({
      date,
      demands: dayDemands,
      eligibilities: dayEligMap,
      employees: employeesMap,
      assignments: input.assignments,
      settings: input.settings,
      availableEmployeeIds: allEligibleOnDate,
      adjacentEntries: adjacentByEmployee,
    });

    for (const d of dayDemands) {
      const elig = dayEligMap.get(d.brandProcessId)!;
      const assignableCapacity = jointCapResult.allocationsByDemand.get(d.brandProcessId)?.length ?? 0;
      const scheduledIds = [...(validScheduledByDemand.get(`${date}:${d.brandProcessId}`) ?? [])].sort();
      const actualCoverage = scheduledIds.length;
      const gap = Math.max(0, d.requiredMinStaff - actualCoverage);
      const brand = brandMap.get(d.brandId);

      const metric: DemandCoverageMetric = {
        date,
        brandProcessId: d.brandProcessId,
        brandId: d.brandId,
        processId: d.processId,
        isOpen: d.isOpen,
        requiredMinStaff: d.requiredMinStaff,
        assignedPool: elig.assignedEmployeeIds.length,
        eligiblePool: elig.eligibleEmployeeIds.length,
        assignableCapacity,
        actualCoverage,
        gap,
        status: actualCoverage >= d.requiredMinStaff ? 'met' : 'understaffed',
        eligibleEmployeeIds: elig.eligibleEmployeeIds,
        scheduledEmployeeIds: scheduledIds,
        blockedEmployees: elig.blockedEmployees,
      };
      coverage.push(metric);

      if (actualCoverage < d.requiredMinStaff) {
        const rootCause = classifyCoverageRootCause({
          requiredMinStaff: d.requiredMinStaff,
          assignedPool: metric.assignedPool,
          eligiblePool: metric.eligiblePool,
          assignableCapacity: metric.assignableCapacity,
          actualCoverage: metric.actualCoverage,
          blockedEmployees: metric.blockedEmployees,
        });

        const suggestions = buildCoverageSuggestions(
          metric,
          rootCause,
          input,
          entriesByDateAndEmployee,
        );

        conflicts.push({
          fingerprint: buildConflictFingerprint({
            type: 'COVERAGE_GAP',
            date,
            brandProcessId: d.brandProcessId,
            code: 'COVERAGE_GAP',
          }),
          type: 'COVERAGE_GAP',
          severity: 'blocking',
          rootCause,
          status: 'open',
          date,
          brandProcessId: d.brandProcessId,
          brandId: d.brandId,
          processId: d.processId,
          requiredStaffing: d.requiredMinStaff,
          assignedPool: metric.assignedPool,
          eligiblePool: metric.eligiblePool,
          assignableCapacity: metric.assignableCapacity,
          actualCoverage: metric.actualCoverage,
          eligibleEmployeeIds: metric.eligibleEmployeeIds,
          scheduledEmployeeIds: metric.scheduledEmployeeIds,
          blockedEmployees: metric.blockedEmployees,
          explanation: `Coverage gap on ${date} for ${brand?.code ?? d.brandId}/${d.brandProcessId}: required ${d.requiredMinStaff}, scheduled ${actualCoverage} (assignedPool=${metric.assignedPool}, eligiblePool=${metric.eligiblePool}, assignableCapacity=${metric.assignableCapacity}, rootCause=${rootCause}).`,
          suggestions,
        });
      }
    }
  }

  // Deduplicate conflicts by fingerprint in deterministic order
  const uniqueByFp = new Map<string, EngineConflict>();
  for (const c of conflicts) {
    if (!uniqueByFp.has(c.fingerprint)) {
      uniqueByFp.set(c.fingerprint, c);
    }
  }
  const dedupedConflicts = [...uniqueByFp.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.fingerprint.localeCompare(b.fingerprint),
  );

  const blockingConflictCount = dedupedConflicts.filter((c) => c.severity === 'blocking').length;
  const warningCount = dedupedConflicts.filter((c) => c.severity === 'warning').length;

  return {
    valid: blockingConflictCount === 0,
    blockingConflictCount,
    warningCount,
    conflicts: dedupedConflicts,
    coverage,
    inputHash: hashInput(input),
    contentHash: hashRosterContent(entries),
  };
}
