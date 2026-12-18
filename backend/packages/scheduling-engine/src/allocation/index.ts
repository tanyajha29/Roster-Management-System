import { addDays, intervalsOverlap, TimelineInterval, toTimelineInterval } from '../calendar';
import {
  DemandEligibility,
  EngineAllocation,
  EngineAssignment,
  EngineDemand,
  EngineEmployee,
  EngineRosterEntry,
  EngineSettings,
} from '../types';

// Internal allocation record tracks exclusivity and interval alongside EngineAllocation
export interface InternalAllocationRecord {
  allocation: EngineAllocation;
  exclusive: boolean;
  interval: TimelineInterval;
}

export interface MutableEmployeeDay {
  employee: EngineEmployee;
  maxAssignments: number;
  records: InternalAllocationRecord[];
  adjacentIntervals: TimelineInterval[];
  locked: boolean;
}

export function canPlaceAssignment(
  dayState: MutableEmployeeDay,
  date: string,
  assignment: EngineAssignment,
): boolean {
  if (dayState.records.some((r) => r.allocation.brandProcessId === assignment.brandProcessId)) {
    return false;
  }
  if (dayState.records.length >= dayState.maxAssignments) {
    return false;
  }
  if (dayState.records.length > 0 && assignment.exclusive) {
    return false;
  }
  if (dayState.records.some((r) => r.exclusive)) {
    return false;
  }

  const interval = toTimelineInterval(date, assignment.shiftStart, assignment.shiftEnd);
  for (const r of dayState.records) {
    if (intervalsOverlap(interval, r.interval)) {
      return false;
    }
  }
  for (const adj of dayState.adjacentIntervals) {
    if (intervalsOverlap(interval, adj)) {
      return false;
    }
  }
  return true;
}

export interface DateAllocationInput {
  date: string;
  demands: EngineDemand[];
  eligibilities: Map<string, DemandEligibility>;
  employees: Map<string, EngineEmployee>;
  assignments: EngineAssignment[];
  settings: EngineSettings;
  availableEmployeeIds: Set<string>;
  initialEntriesOnDate?: Map<string, EngineRosterEntry>;
  adjacentEntries?: Map<string, EngineRosterEntry[]>; // employeeId -> entries on d-1 or d+1
  workDaysCountByEmployee?: Map<string, number>;
  source?: 'engine' | 'repair';
}

export interface DateAllocationOutput {
  allocationsByDemand: Map<string, Array<{ employeeId: string; allocation: EngineAllocation }>>;
  allocationsByEmployee: Map<string, EngineAllocation[]>;
}

function getAdjacentIntervalsForEmployee(
  date: string,
  employeeId: string,
  adjacentEntries?: Map<string, EngineRosterEntry[]>,
): TimelineInterval[] {
  if (!adjacentEntries) return [];
  const list = adjacentEntries.get(employeeId) ?? [];
  const prevDate = addDays(date, -1);
  const nextDate = addDays(date, 1);
  const result: TimelineInterval[] = [];

  for (const entry of list) {
    if (entry.date !== prevDate && entry.date !== nextDate) continue;
    for (const alloc of entry.allocations) {
      try {
        result.push(toTimelineInterval(entry.date, alloc.shiftStart, alloc.shiftEnd));
      } catch {
        // Ignore invalid legacy shift windows during adjacency check
      }
    }
  }
  return result;
}

function pickBestCompatibleAssignment(
  dayState: MutableEmployeeDay,
  date: string,
  candidates: EngineAssignment[],
): EngineAssignment | null {
  for (const a of candidates) {
    if (canPlaceAssignment(dayState, date, a)) {
      return a;
    }
  }
  return null;
}

export function allocateDateJointly(input: DateAllocationInput): DateAllocationOutput {
  const {
    date,
    demands,
    eligibilities,
    employees,
    assignments,
    settings,
    availableEmployeeIds,
    initialEntriesOnDate,
    adjacentEntries,
    workDaysCountByEmployee,
    source = 'engine',
  } = input;

  const assignmentLookup = new Map<string, EngineAssignment>();
  for (const a of assignments) {
    assignmentLookup.set(`${a.employeeId}:${a.brandProcessId}:${a.shiftStart ?? ''}:${a.shiftEnd ?? ''}`, a);
  }

  const empStates = new Map<string, MutableEmployeeDay>();
  for (const empId of availableEmployeeIds) {
    const emp = employees.get(empId);
    if (!emp) continue;
    const maxAssignments = emp.maxAssignmentsPerDay ?? settings.maxAssignmentsPerEmployeePerDay;
    const initialEntry = initialEntriesOnDate?.get(empId);
    const records: InternalAllocationRecord[] = [];

    if (initialEntry && initialEntry.status === 'WORK') {
      for (const alloc of initialEntry.allocations) {
        const key = `${empId}:${alloc.brandProcessId}:${alloc.shiftStart ?? ''}:${alloc.shiftEnd ?? ''}`;
        const matchedAsg = assignmentLookup.get(key);
        records.push({
          allocation: alloc,
          exclusive: matchedAsg?.exclusive ?? false,
          interval: toTimelineInterval(date, alloc.shiftStart, alloc.shiftEnd),
        });
      }
    }

    empStates.set(empId, {
      employee: emp,
      maxAssignments,
      records,
      adjacentIntervals: getAdjacentIntervalsForEmployee(date, empId, adjacentEntries),
      locked: initialEntry?.locked ?? false,
    });
  }

  const allocationsByDemand = new Map<
    string,
    Array<{ employeeId: string; allocation: EngineAllocation }>
  >();
  for (const d of demands) {
    allocationsByDemand.set(d.brandProcessId, []);
  }

  // Account for any already-locked initial allocations on this date
  for (const [empId, state] of empStates.entries()) {
    for (const rec of state.records) {
      const list = allocationsByDemand.get(rec.allocation.brandProcessId);
      if (list) {
        list.push({ employeeId: empId, allocation: rec.allocation });
      }
    }
  }

  // Sort demands deterministically: MRV (fewest available eligible employees) -> priority DESC -> brandProcessId ASC
  const sortedDemands = [...demands]
    .filter((d) => d.isOpen && d.requiredMinStaff > 0)
    .sort((a, b) => {
      const eligA = eligibilities.get(a.brandProcessId);
      const eligB = eligibilities.get(b.brandProcessId);
      const availA = (eligA?.eligibleEmployeeIds ?? []).filter((id) => availableEmployeeIds.has(id)).length;
      const availB = (eligB?.eligibleEmployeeIds ?? []).filter((id) => availableEmployeeIds.has(id)).length;
      const slackA = availA - a.requiredMinStaff;
      const slackB = availB - b.requiredMinStaff;
      if (slackA !== slackB) return slackA - slackB;
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.brandProcessId.localeCompare(b.brandProcessId);
    });

  const demandById = new Map(demands.map((d) => [d.brandProcessId, d]));

  function rankEmployeesForDemand(bpId: string, candidateIds: string[]): string[] {
    const elig = eligibilities.get(bpId);
    return [...candidateIds].sort((idA, idB) => {
      const asgA = elig?.eligibleAssignmentsByEmployee[idA]?.[0];
      const asgB = elig?.eligibleAssignmentsByEmployee[idB]?.[0];
      if (asgA && asgB && asgA.role !== asgB.role) {
        return asgA.role === 'primary' ? -1 : 1;
      }
      if (asgA && asgB && asgB.priority !== asgA.priority) {
        return asgB.priority - asgA.priority;
      }
      const stateA = empStates.get(idA);
      const stateB = empStates.get(idB);
      const loadA = stateA?.records.length ?? 0;
      const loadB = stateB?.records.length ?? 0;
      if (loadA !== loadB) return loadA - loadB;
      const totalA = workDaysCountByEmployee?.get(idA) ?? 0;
      const totalB = workDaysCountByEmployee?.get(idB) ?? 0;
      if (totalA !== totalB) return totalA - totalB;
      return idA.localeCompare(idB);
    });
  }

  // Augmenting path helper (depth-limited deterministic reassignment when direct placement fails)
  function tryAssignWithAugmentation(
    targetBpId: string,
    visitedDemands: Set<string>,
    visitedEmployees: Set<string>,
    depth: number,
  ): boolean {
    if (depth > 4) return false;
    visitedDemands.add(targetBpId);
    const elig = eligibilities.get(targetBpId);
    if (!elig) return false;

    const candidates = rankEmployeesForDemand(
      targetBpId,
      elig.eligibleEmployeeIds.filter((id) => availableEmployeeIds.has(id)),
    );

    // First pass: direct compatible placement
    for (const empId of candidates) {
      const state = empStates.get(empId);
      if (!state || state.locked) continue;
      const empAssignments = elig.eligibleAssignmentsByEmployee[empId] ?? [];
      const chosen = pickBestCompatibleAssignment(state, date, empAssignments);
      if (chosen) {
        const alloc: EngineAllocation = {
          brandProcessId: chosen.brandProcessId,
          brandId: chosen.brandId,
          processId: chosen.processId,
          allocationType: 'WORK',
          role: chosen.role,
          shiftStart: chosen.shiftStart ?? null,
          shiftEnd: chosen.shiftEnd ?? null,
          source,
        };
        state.records.push({
          allocation: alloc,
          exclusive: chosen.exclusive,
          interval: toTimelineInterval(date, chosen.shiftStart, chosen.shiftEnd),
        });
        allocationsByDemand.get(targetBpId)!.push({ employeeId: empId, allocation: alloc });
        return true;
      }
    }

    // Second pass: augment by displacing an unlocked employee from another demand that can be re-covered
    for (const empId of candidates) {
      if (visitedEmployees.has(empId)) continue;
      visitedEmployees.add(empId);
      const state = empStates.get(empId);
      if (!state || state.locked) continue;
      if (state.records.some((r) => r.allocation.brandProcessId === targetBpId)) continue;

      const empAssignments = elig.eligibleAssignmentsByEmployee[empId] ?? [];
      for (let idx = 0; idx < state.records.length; idx++) {
        const displacedRec = state.records[idx];
        const displacedBpId = displacedRec.allocation.brandProcessId;
        if (visitedDemands.has(displacedBpId)) continue;
        if (displacedRec.allocation.source === 'manual') continue;

        // Temporarily remove displacedRec
        state.records.splice(idx, 1);
        const chosen = pickBestCompatibleAssignment(state, date, empAssignments);
        if (chosen) {
          const newAlloc: EngineAllocation = {
            brandProcessId: chosen.brandProcessId,
            brandId: chosen.brandId,
            processId: chosen.processId,
            allocationType: 'WORK',
            role: chosen.role,
            shiftStart: chosen.shiftStart ?? null,
            shiftEnd: chosen.shiftEnd ?? null,
            source,
          };
          const newRec: InternalAllocationRecord = {
            allocation: newAlloc,
            exclusive: chosen.exclusive,
            interval: toTimelineInterval(date, chosen.shiftStart, chosen.shiftEnd),
          };
          state.records.push(newRec);

          const displacedList = allocationsByDemand.get(displacedBpId)!;
          const dIdx = displacedList.findIndex((item) => item.employeeId === empId);
          if (dIdx >= 0) displacedList.splice(dIdx, 1);

          allocationsByDemand.get(targetBpId)!.push({ employeeId: empId, allocation: newAlloc });

          // Check if displacedBpId still meets requirement or can be recovered via augmenting path
          const displacedDemand = demandById.get(displacedBpId);
          if (
            !displacedDemand ||
            displacedList.length >= displacedDemand.requiredMinStaff ||
            tryAssignWithAugmentation(displacedBpId, visitedDemands, visitedEmployees, depth + 1)
          ) {
            return true;
          }

          // Rollback
          const tList = allocationsByDemand.get(targetBpId)!;
          const tIdx = tList.findIndex((item) => item.employeeId === empId);
          if (tIdx >= 0) tList.splice(tIdx, 1);
          state.records.pop();
          displacedList.push({ employeeId: empId, allocation: displacedRec.allocation });
        }

        // Restore displacedRec at original index
        state.records.splice(idx, 0, displacedRec);
      }
    }

    return false;
  }

  for (const demand of sortedDemands) {
    const currentList = allocationsByDemand.get(demand.brandProcessId)!;
    while (currentList.length < demand.requiredMinStaff) {
      const assigned = tryAssignWithAugmentation(
        demand.brandProcessId,
        new Set<string>(),
        new Set<string>(),
        0,
      );
      if (!assigned) break;
    }
  }

  const allocationsByEmployee = new Map<string, EngineAllocation[]>();
  for (const [empId, state] of empStates.entries()) {
    if (state.records.length > 0) {
      allocationsByEmployee.set(
        empId,
        state.records.map((r) => r.allocation),
      );
    }
  }

  return {
    allocationsByDemand,
    allocationsByEmployee,
  };
}
