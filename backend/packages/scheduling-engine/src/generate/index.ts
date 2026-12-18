import { allocateDateJointly } from '../allocation';
import {
  addDays,
  computeClippedWeekOffQuota,
  getMonthDates,
  getWeekday,
  isDateInRange,
  resolveHolidayOnDate,
  splitMonthIntoClippedWeeks,
} from '../calendar';
import { buildDemands } from '../demand';
import { checkEmployeeDailyEligibility, evaluateDemandEligibility } from '../eligibility';
import {
  DemandEligibility,
  ENGINE_VERSION,
  EngineDemand,
  EngineDiagnostics,
  EngineGenerateResult,
  EngineInput,
  EngineRosterEntry,
  GenerateOptions,
} from '../types';
import { validateRoster } from '../validate';

export function generateRoster(
  input: EngineInput,
  options: GenerateOptions = {},
): EngineGenerateResult {
  const searchBudgetNodes = options.searchBudgetNodes ?? input.settings.searchBudgetNodes ?? 20000;
  const monthDates = getMonthDates(input.month);
  const demands = buildDemands(input);
  const activeEmployees = input.employees
    .filter((e) => e.status === 'active')
    .sort((a, b) => a.id.localeCompare(b.id));
  const employeeMap = new Map(activeEmployees.map((e) => [e.id, e]));
  const brandMap = new Map(input.brands.map((b) => [b.id, b]));

  const demandsByDate = new Map<string, EngineDemand[]>();
  for (const d of demands) {
    const list = demandsByDate.get(d.date) ?? [];
    list.push(d);
    demandsByDate.set(d.date, list);
  }

  const eligByDateAndBp = new Map<string, DemandEligibility>();
  for (const d of demands) {
    eligByDateAndBp.set(`${d.date}:${d.brandProcessId}`, evaluateDemandEligibility(d, input));
  }

  // Index locked entries if provided (for partial rebuild / preservation)
  const lockedMap = new Map<string, EngineRosterEntry>();
  for (const le of options.lockedEntries ?? []) {
    lockedMap.set(`${le.date}:${le.employeeId}`, le);
  }

  // Track employee hard blocks & soft off plan
  const hardStatusMap = new Map<
    string,
    { status: EngineRosterEntry['status']; offReason: EngineRosterEntry['offReason'] }
  >();
  const preferredDaysMap = new Map<string, boolean>();
  const employeeDemandsByDate = new Map<string, EngineDemand[]>();

  for (const date of monthDates) {
    const dayDemands = demandsByDate.get(date) ?? [];
    for (const emp of activeEmployees) {
      const key = `${date}:${emp.id}`;
      if (!isDateInRange(date, emp.startDate, emp.endDate)) {
        hardStatusMap.set(key, { status: 'UNAVAILABLE', offReason: 'UNAVAILABLE' });
        continue;
      }

      const daily = checkEmployeeDailyEligibility(emp, date, input.availability, input.leaves);
      if (daily.preferredWeeklyOff) {
        preferredDaysMap.set(key, true);
      }

      if (daily.approvedLeaveType) {
        hardStatusMap.set(key, {
          status: 'LEAVE',
          offReason: daily.approvedLeaveType === 'comp_off' ? 'COMP_OFF' : 'APPROVED_LEAVE',
        });
      } else if (daily.approvedUnavailable) {
        hardStatusMap.set(key, { status: 'UNAVAILABLE', offReason: 'UNAVAILABLE' });
      } else if (daily.fixedWeeklyOff) {
        hardStatusMap.set(key, { status: 'OFF', offReason: 'FIXED_WEEKLY_OFF' });
      }

      // Track open demands this employee could serve on this date
      const servable: EngineDemand[] = [];
      for (const d of dayDemands) {
        const elig = eligByDateAndBp.get(`${date}:${d.brandProcessId}`);
        if (elig?.eligibleEmployeeIds.includes(emp.id)) {
          servable.push(d);
        }
      }
      employeeDemandsByDate.set(key, servable);
    }
  }

  // 1. Weekly-off planning with MRV + Forward Checking + Bounded Deterministic Backtracking
  const weeks = splitMonthIntoClippedWeeks(monthDates, input.settings.weekStartsOn);
  const softOffDates = new Set<string>(); // `${date}:${empId}`

  // Track demand remaining eligible counts for forward checking
  const demandRemainingEligible = new Map<string, number>();
  for (const d of demands) {
    const elig = eligByDateAndBp.get(`${d.date}:${d.brandProcessId}`);
    demandRemainingEligible.set(`${d.date}:${d.brandProcessId}`, elig?.eligibleEmployeeIds.length ?? 0);
  }

  interface OffSlotTask {
    empId: string;
    weekIdx: number;
    needed: number;
    candidateDates: string[];
  }

  const tasks: OffSlotTask[] = [];
  for (let wIdx = 0; wIdx < weeks.length; wIdx++) {
    const weekDates = weeks[wIdx];
    for (const emp of activeEmployees) {
      const employedDates = weekDates.filter((d) => isDateInRange(d, emp.startDate, emp.endDate));
      if (employedDates.length === 0) continue;

      const quota = computeClippedWeekOffQuota(input.settings.offsPerWeek, employedDates.length);
      if (quota <= 0) continue;

      let existingQualifyingOffs = 0;
      const candidateDates: string[] = [];

      for (const date of employedDates) {
        const key = `${date}:${emp.id}`;
        const locked = lockedMap.get(key);
        if (locked) {
          if (locked.status !== 'WORK') existingQualifyingOffs++;
          continue;
        }
        const hard = hardStatusMap.get(key);
        if (hard) {
          if (hard.status === 'OFF' || hard.status === 'LEAVE' || hard.status === 'UNAVAILABLE') {
            existingQualifyingOffs++;
          }
          continue;
        }

        // Check if employee's assigned brands are all closed due to holiday
        const openDemands = employeeDemandsByDate.get(key) ?? [];
        const hol = resolveHolidayOnDate(input.holidays, date, '', emp.region);
        if (openDemands.length === 0 && hol.isHoliday) {
          if (input.settings.quotaCountsHoliday) existingQualifyingOffs++;
          continue;
        }

        candidateDates.push(date);
      }

      const needed = Math.max(0, quota - existingQualifyingOffs);
      if (needed > 0 && candidateDates.length > 0) {
        // Order candidate dates by safety & preference:
        // 1. No open demands on that day (free off!)
        // 2. Forward-check safe (no demand drops below requiredMinStaff)
        // 3. Preferred weekly off
        // 4. Highest minimum demand slack
        candidateDates.sort((dA, dB) => {
          const safeA = isSoftOffSafe(emp.id, dA, employeeDemandsByDate, demandRemainingEligible);
          const safeB = isSoftOffSafe(emp.id, dB, employeeDemandsByDate, demandRemainingEligible);
          if (safeA !== safeB) return safeA ? -1 : 1;

          const demA = employeeDemandsByDate.get(`${dA}:${emp.id}`) ?? [];
          const demB = employeeDemandsByDate.get(`${dB}:${emp.id}`) ?? [];
          const zeroDemA = demA.length === 0 ? 1 : 0;
          const zeroDemB = demB.length === 0 ? 1 : 0;
          if (zeroDemA !== zeroDemB) return zeroDemB - zeroDemA;

          const prefA = preferredDaysMap.get(`${dA}:${emp.id}`) ? 1 : 0;
          const prefB = preferredDaysMap.get(`${dB}:${emp.id}`) ? 1 : 0;
          if (prefA !== prefB) return prefB - prefA;

          const minSlackA = computeMinSlack(dA, demA, demandRemainingEligible);
          const minSlackB = computeMinSlack(dB, demB, demandRemainingEligible);
          if (minSlackA !== minSlackB) return minSlackB - minSlackA;

          return dA.localeCompare(dB);
        });

        tasks.push({ empId: emp.id, weekIdx: wIdx, needed, candidateDates });
      }
    }
  }

  // MRV ordering: tasks with fewest safe candidate dates first
  tasks.sort((a, b) => {
    const safeCountA = a.candidateDates.filter((d) =>
      isSoftOffSafe(a.empId, d, employeeDemandsByDate, demandRemainingEligible),
    ).length;
    const safeCountB = b.candidateDates.filter((d) =>
      isSoftOffSafe(b.empId, d, employeeDemandsByDate, demandRemainingEligible),
    ).length;
    if (safeCountA !== safeCountB) return safeCountA - safeCountB;
    if (a.weekIdx !== b.weekIdx) return a.weekIdx - b.weekIdx;
    return a.empId.localeCompare(b.empId);
  });

  let nodesVisited = 0;
  let truncated = false;
  let bestOffCount = -1;
  let bestSoftOffSet = new Set<string>();

  function searchSoftOffs(taskIdx: number, placedCount: number): void {
    nodesVisited++;
    if (placedCount > bestOffCount) {
      bestOffCount = placedCount;
      bestSoftOffSet = new Set(softOffDates);
    }
    if (nodesVisited >= searchBudgetNodes) {
      truncated = true;
      return;
    }
    if (taskIdx >= tasks.length) {
      return;
    }

    const task = tasks[taskIdx];
    const safeCandidates = task.candidateDates.filter((d) =>
      isSoftOffSafe(task.empId, d, employeeDemandsByDate, demandRemainingEligible),
    );

    if (safeCandidates.length >= task.needed) {
      // Try picking combinations of `task.needed` safe candidates (bounded branching)
      const chosenList: string[] = [];
      const maxBranch = Math.min(safeCandidates.length, 4);
      let branched = 0;

      function pickComb(startIdx: number): void {
        if (truncated || branched >= 6) return;
        if (chosenList.length === task.needed) {
          branched++;
          // Apply chosen offs with forward checking
          for (const d of chosenList) {
            softOffDates.add(`${d}:${task.empId}`);
            for (const dem of employeeDemandsByDate.get(`${d}:${task.empId}`) ?? []) {
              const dk = `${d}:${dem.brandProcessId}`;
              demandRemainingEligible.set(dk, (demandRemainingEligible.get(dk) ?? 0) - 1);
            }
          }
          searchSoftOffs(taskIdx + 1, placedCount + chosenList.length);
          // Backtrack
          for (const d of chosenList) {
            softOffDates.delete(`${d}:${task.empId}`);
            for (const dem of employeeDemandsByDate.get(`${d}:${task.empId}`) ?? []) {
              const dk = `${d}:${dem.brandProcessId}`;
              demandRemainingEligible.set(dk, (demandRemainingEligible.get(dk) ?? 0) + 1);
            }
          }
          return;
        }
        for (let i = startIdx; i < Math.min(safeCandidates.length, startIdx + maxBranch); i++) {
          const d = safeCandidates[i];
          if (isSoftOffSafe(task.empId, d, employeeDemandsByDate, demandRemainingEligible)) {
            chosenList.push(d);
            pickComb(i + 1);
            chosenList.pop();
            if (truncated) return;
          }
        }
      }

      pickComb(0);
      if (branched > 0) return;
    }

    // Fallback: place as many safe offs as possible without violating coverage, then move to next task
    const placedHere: string[] = [];
    for (const d of safeCandidates) {
      if (placedHere.length >= task.needed) break;
      if (isSoftOffSafe(task.empId, d, employeeDemandsByDate, demandRemainingEligible)) {
        placedHere.push(d);
        softOffDates.add(`${d}:${task.empId}`);
        for (const dem of employeeDemandsByDate.get(`${d}:${task.empId}`) ?? []) {
          const dk = `${d}:${dem.brandProcessId}`;
          demandRemainingEligible.set(dk, (demandRemainingEligible.get(dk) ?? 0) - 1);
        }
      }
    }
    searchSoftOffs(taskIdx + 1, placedCount + placedHere.length);
    for (const d of placedHere) {
      softOffDates.delete(`${d}:${task.empId}`);
      for (const dem of employeeDemandsByDate.get(`${d}:${task.empId}`) ?? []) {
        const dk = `${d}:${dem.brandProcessId}`;
        demandRemainingEligible.set(dk, (demandRemainingEligible.get(dk) ?? 0) + 1);
      }
    }
  }

  if (tasks.length > 0) {
    searchSoftOffs(0, 0);
  }
  const plannedSoftOffs = bestSoftOffSet;

  // Enforce hard maxConsecutiveWorkDays by marking mandatory offs if a streak exceeds limit
  const consecutiveWorkCap = input.settings.maxConsecutiveWorkDays;
  const adjacentByEmployee = new Map<string, EngineRosterEntry[]>();
  for (const adj of input.adjacentEntries ?? []) {
    const list = adjacentByEmployee.get(adj.employeeId) ?? [];
    list.push(adj);
    adjacentByEmployee.set(adj.employeeId, list);
  }

  if (consecutiveWorkCap != null && monthDates.length > 0) {
    for (const emp of activeEmployees) {
      let streak = 0;
      const firstDate = monthDates[0];
      for (let back = 1; back <= consecutiveWorkCap; back++) {
        const prevDate = addDays(firstDate, -back);
        const adj = (adjacentByEmployee.get(emp.id) ?? []).find((e) => e.date === prevDate);
        if (adj && adj.status === 'WORK') streak++;
        else break;
      }

      for (const date of monthDates) {
        const key = `${date}:${emp.id}`;
        const locked = lockedMap.get(key);
        const hard = hardStatusMap.get(key);
        const isOff =
          (locked && locked.status !== 'WORK') ||
          Boolean(hard) ||
          plannedSoftOffs.has(key) ||
          (employeeDemandsByDate.get(key) ?? []).length === 0;

        if (isOff) {
          streak = 0;
        } else {
          if (streak >= consecutiveWorkCap && !locked) {
            plannedSoftOffs.add(key);
            streak = 0;
          } else {
            streak++;
          }
        }
      }
    }
  }

  // 2. Date-by-date joint allocation
  const entriesByDate = new Map<string, Map<string, EngineRosterEntry>>();
  const workDaysCountByEmployee = new Map<string, number>();

  for (const date of monthDates) {
    const dayDemands = demandsByDate.get(date) ?? [];
    const dayEligMap = new Map<string, DemandEligibility>();
    for (const d of dayDemands) {
      dayEligMap.set(d.brandProcessId, eligByDateAndBp.get(`${date}:${d.brandProcessId}`)!);
    }

    const availableEmployeeIds = new Set<string>();
    const initialEntriesOnDate = new Map<string, EngineRosterEntry>();

    for (const emp of activeEmployees) {
      const key = `${date}:${emp.id}`;
      const locked = lockedMap.get(key);
      if (locked) {
        initialEntriesOnDate.set(emp.id, locked);
        if (locked.status === 'WORK') {
          availableEmployeeIds.add(emp.id);
        }
        continue;
      }
      if (hardStatusMap.has(key) || plannedSoftOffs.has(key)) {
        continue;
      }
      availableEmployeeIds.add(emp.id);
    }

    // Include d-1 entries in adjacent map for overnight cross-midnight detection
    const prevDate = addDays(date, -1);
    const currentAdjacent = new Map<string, EngineRosterEntry[]>();
    for (const emp of activeEmployees) {
      const adjList = [...(adjacentByEmployee.get(emp.id) ?? [])];
      const prevDayEntry = entriesByDate.get(prevDate)?.get(emp.id);
      if (prevDayEntry) adjList.push(prevDayEntry);
      if (adjList.length > 0) currentAdjacent.set(emp.id, adjList);
    }

    const allocResult = allocateDateJointly({
      date,
      demands: dayDemands,
      eligibilities: dayEligMap,
      employees: employeeMap,
      assignments: input.assignments,
      settings: input.settings,
      availableEmployeeIds,
      initialEntriesOnDate,
      adjacentEntries: currentAdjacent,
      workDaysCountByEmployee,
      source: 'engine',
    });

    const dayEntryMap = new Map<string, EngineRosterEntry>();
    for (const emp of activeEmployees) {
      const key = `${date}:${emp.id}`;
      const locked = lockedMap.get(key);
      if (locked) {
        dayEntryMap.set(emp.id, locked);
        if (locked.status === 'WORK') {
          workDaysCountByEmployee.set(emp.id, (workDaysCountByEmployee.get(emp.id) ?? 0) + 1);
        }
        continue;
      }

      const hard = hardStatusMap.get(key);
      if (hard) {
        dayEntryMap.set(emp.id, {
          employeeId: emp.id,
          podId: emp.podId,
          date,
          status: hard.status,
          offReason: hard.offReason,
          allocations: [],
          source: 'engine',
          locked: false,
        });
        continue;
      }

      if (plannedSoftOffs.has(key)) {
        dayEntryMap.set(emp.id, {
          employeeId: emp.id,
          podId: emp.podId,
          date,
          status: 'OFF',
          offReason: preferredDaysMap.get(key) ? 'PREFERRED_WEEKLY_OFF' : 'WEEKLY_QUOTA_OFF',
          allocations: [],
          source: 'engine',
          locked: false,
        });
        continue;
      }

      const empAllocations = allocResult.allocationsByEmployee.get(emp.id) ?? [];
      if (empAllocations.length > 0) {
        dayEntryMap.set(emp.id, {
          employeeId: emp.id,
          podId: emp.podId,
          date,
          status: 'WORK',
          offReason: null,
          allocations: empAllocations,
          source: 'engine',
          locked: false,
        });
        workDaysCountByEmployee.set(emp.id, (workDaysCountByEmployee.get(emp.id) ?? 0) + 1);
      } else {
        // Check if employee's region/company had holiday on this day
        const hol = resolveHolidayOnDate(input.holidays, date, '', emp.region);
        const isSunday = getWeekday(date) === 0;
        dayEntryMap.set(emp.id, {
          employeeId: emp.id,
          podId: emp.podId,
          date,
          status: hol.isHoliday ? 'HOLIDAY' : 'OFF',
          offReason: hol.isHoliday
            ? 'HOLIDAY'
            : isSunday
              ? 'WEEKLY_QUOTA_OFF'
              : preferredDaysMap.get(key)
                ? 'PREFERRED_WEEKLY_OFF'
                : 'WEEKLY_QUOTA_OFF',
          allocations: [],
          source: 'engine',
          locked: false,
        });
      }
    }
    entriesByDate.set(date, dayEntryMap);
  }

  // 3. Residual gap repair pass: recall employees from soft weekly offs where safe
  let repairedGaps = 0;
  for (const date of monthDates) {
    const dayDemands = demandsByDate.get(date) ?? [];
    const dayEntryMap = entriesByDate.get(date)!;

    // Check if any demand on this date is understaffed
    const understaffed = dayDemands.filter((d) => {
      let count = 0;
      for (const entry of dayEntryMap.values()) {
        if (entry.status === 'WORK' && entry.allocations.some((a) => a.brandProcessId === d.brandProcessId)) {
          count++;
        }
      }
      return count < d.requiredMinStaff;
    });

    if (understaffed.length === 0) continue;

    // Find eligible employees on soft OFF who can safely be recalled without violating maxConsecutiveWorkDays
    const recallableIds = new Set<string>();
    for (const d of understaffed) {
      const elig = eligByDateAndBp.get(`${date}:${d.brandProcessId}`);
      for (const empId of elig?.eligibleEmployeeIds ?? []) {
        const entry = dayEntryMap.get(empId);
        if (!entry || entry.locked) continue;
        if (
          entry.status === 'OFF' &&
          (entry.offReason === 'WEEKLY_QUOTA_OFF' || entry.offReason === 'PREFERRED_WEEKLY_OFF')
        ) {
          if (wouldViolateConsecutiveWorkCap(empId, date, monthDates, entriesByDate, adjacentByEmployee, consecutiveWorkCap)) {
            continue;
          }
          recallableIds.add(empId);
        }
      }
    }

    if (recallableIds.size === 0) continue;

    // Re-run joint allocation on `date` keeping existing WORK entries plus recallable employees available
    const availableWithRecalls = new Set<string>(recallableIds);
    for (const [empId, entry] of dayEntryMap.entries()) {
      if (entry.status === 'WORK') availableWithRecalls.add(empId);
    }

    const dayEligMap = new Map<string, DemandEligibility>();
    for (const d of dayDemands) {
      dayEligMap.set(d.brandProcessId, eligByDateAndBp.get(`${date}:${d.brandProcessId}`)!);
    }

    const prevDate = addDays(date, -1);
    const nextDate = addDays(date, 1);
    const adjMap = new Map<string, EngineRosterEntry[]>();
    for (const emp of activeEmployees) {
      const list = [...(adjacentByEmployee.get(emp.id) ?? [])];
      const p = entriesByDate.get(prevDate)?.get(emp.id);
      const n = entriesByDate.get(nextDate)?.get(emp.id);
      if (p) list.push(p);
      if (n) list.push(n);
      if (list.length > 0) adjMap.set(emp.id, list);
    }

    const repaired = allocateDateJointly({
      date,
      demands: dayDemands,
      eligibilities: dayEligMap,
      employees: employeeMap,
      assignments: input.assignments,
      settings: input.settings,
      availableEmployeeIds: availableWithRecalls,
      initialEntriesOnDate: dayEntryMap,
      adjacentEntries: adjMap,
      workDaysCountByEmployee,
      source: 'repair',
    });

    for (const empId of recallableIds) {
      const newAllocs = repaired.allocationsByEmployee.get(empId) ?? [];
      if (newAllocs.length > 0) {
        const prev = dayEntryMap.get(empId)!;
        dayEntryMap.set(empId, {
          ...prev,
          status: 'WORK',
          offReason: null,
          allocations: newAllocs,
          source: 'repair',
        });
        repairedGaps++;
      }
    }
  }

  // Flatten entries in deterministic order
  const entries: EngineRosterEntry[] = [];
  for (const date of monthDates) {
    const dayMap = entriesByDate.get(date)!;
    for (const emp of activeEmployees) {
      const entry = dayMap.get(emp.id);
      if (entry) entries.push(entry);
    }
  }

  // 4. Always run independent validator at the end
  const validation = validateRoster(input, entries);

  const diagnostics: EngineDiagnostics = {
    engineVersion: input.engineVersion ?? ENGINE_VERSION,
    nodesVisited,
    searchBudgetNodes,
    truncated,
    weeklyOffQuotaWarnings: validation.conflicts.filter((c) => c.type === 'SOFT_QUOTA_WARNING').length,
    repairedGaps,
    totalDemands: demands.length,
    openDemands: demands.filter((d) => d.isOpen).length,
    metDemands: validation.coverage.filter((c) => c.status === 'met').length,
    understaffedDemands: validation.coverage.filter((c) => c.status === 'understaffed').length,
  };

  void brandMap;

  return {
    entries,
    demands,
    coverage: validation.coverage,
    conflicts: validation.conflicts,
    truncated,
    diagnostics,
    inputHash: validation.inputHash,
    contentHash: validation.contentHash,
  };
}

function isSoftOffSafe(
  empId: string,
  date: string,
  employeeDemandsByDate: Map<string, EngineDemand[]>,
  demandRemainingEligible: Map<string, number>,
): boolean {
  const demandsOnDay = employeeDemandsByDate.get(`${date}:${empId}`) ?? [];
  for (const d of demandsOnDay) {
    const rem = demandRemainingEligible.get(`${date}:${d.brandProcessId}`) ?? 0;
    if (rem - 1 < d.requiredMinStaff) {
      return false;
    }
  }
  return true;
}

function computeMinSlack(
  date: string,
  demandsOnDay: EngineDemand[],
  demandRemainingEligible: Map<string, number>,
): number {
  if (demandsOnDay.length === 0) return 9999;
  let minSlack = Infinity;
  for (const d of demandsOnDay) {
    const rem = demandRemainingEligible.get(`${date}:${d.brandProcessId}`) ?? 0;
    const slack = rem - d.requiredMinStaff;
    if (slack < minSlack) minSlack = slack;
  }
  return minSlack;
}

function wouldViolateConsecutiveWorkCap(
  empId: string,
  targetDate: string,
  monthDates: string[],
  entriesByDate: Map<string, Map<string, EngineRosterEntry>>,
  adjacentByEmployee: Map<string, EngineRosterEntry[]>,
  cap?: number | null,
): boolean {
  if (cap == null) return false;

  const isWork = (d: string): boolean => {
    if (d === targetDate) return true;
    const inMonth = entriesByDate.get(d)?.get(empId);
    if (inMonth) return inMonth.status === 'WORK';
    const adj = (adjacentByEmployee.get(empId) ?? []).find((e) => e.date === d);
    return adj?.status === 'WORK';
  };

  let streak = 1;
  for (let back = 1; back <= cap; back++) {
    if (isWork(addDays(targetDate, -back))) streak++;
    else break;
  }
  for (let fwd = 1; fwd <= cap; fwd++) {
    if (isWork(addDays(targetDate, fwd))) streak++;
    else break;
  }
  void monthDates;
  return streak > cap;
}
