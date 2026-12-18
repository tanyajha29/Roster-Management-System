import { getWeekday, isDateInRange, isValidShiftWindow } from '../calendar';
import {
  BlockedEmployeeInfo,
  DemandEligibility,
  EngineAssignment,
  EngineAvailability,
  EngineDemand,
  EngineEmployee,
  EngineInput,
  EngineLeave,
} from '../types';

export interface EmployeeDailyEligibility {
  eligible: boolean;
  reasons: string[];
  fixedWeeklyOff: boolean;
  preferredWeeklyOff: boolean;
  approvedLeaveType: string | null;
  approvedUnavailable: boolean;
}

export function getEffectiveAvailabilityForEmployee(
  availabilityList: EngineAvailability[],
  employeeId: string,
  date: string,
): EngineAvailability[] {
  return availabilityList
    .filter(
      (a) =>
        a.employeeId === employeeId &&
        a.status === 'approved' &&
        isDateInRange(date, a.effectiveFrom, a.effectiveTo),
    )
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || a.id.localeCompare(b.id));
}

export function getApprovedLeaveOnDate(
  leaves: EngineLeave[],
  employeeId: string,
  date: string,
): EngineLeave | null {
  const found = leaves.find(
    (l) =>
      l.employeeId === employeeId &&
      l.status === 'approved' &&
      isDateInRange(date, l.startDate, l.endDate),
  );
  return found ?? null;
}

export function checkEmployeeDailyEligibility(
  employee: EngineEmployee,
  date: string,
  availabilityList: EngineAvailability[],
  leaves: EngineLeave[],
): EmployeeDailyEligibility {
  const reasons: string[] = [];
  if (employee.status !== 'active') {
    reasons.push('EMPLOYEE_INACTIVE');
  }
  if (!isDateInRange(date, employee.startDate, employee.endDate)) {
    reasons.push('OUTSIDE_EMPLOYMENT_DATES');
  }

  const leave = getApprovedLeaveOnDate(leaves, employee.id, date);
  let approvedLeaveType: string | null = null;
  if (leave) {
    approvedLeaveType = leave.leaveType;
    reasons.push(leave.leaveType === 'comp_off' ? 'APPROVED_COMP_OFF' : 'APPROVED_LEAVE');
  }

  const availRecords = getEffectiveAvailabilityForEmployee(availabilityList, employee.id, date);
  const weekday = getWeekday(date);

  let fixedWeeklyOff = false;
  let preferredWeeklyOff = false;
  let approvedUnavailable = false;

  for (const av of availRecords) {
    if (av.fixedWeeklyOffs.includes(weekday)) {
      fixedWeeklyOff = true;
    }
    if (av.preferredWeeklyOffs.includes(weekday)) {
      preferredWeeklyOff = true;
    }
    if (av.unavailableDates.includes(date)) {
      approvedUnavailable = true;
    }
  }

  if (approvedUnavailable) {
    reasons.push('APPROVED_UNAVAILABLE_DATE');
  }
  if (fixedWeeklyOff) {
    reasons.push('FIXED_WEEKLY_OFF');
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    fixedWeeklyOff,
    preferredWeeklyOff,
    approvedLeaveType,
    approvedUnavailable,
  };
}

export function getEffectiveAssignmentsForEmployeeAndDemand(
  assignments: EngineAssignment[],
  employeeId: string,
  brandProcessId: string,
  date: string,
): EngineAssignment[] {
  return assignments
    .filter(
      (a) =>
        a.status === 'active' &&
        a.employeeId === employeeId &&
        a.brandProcessId === brandProcessId &&
        isDateInRange(date, a.effectiveFrom, a.effectiveTo) &&
        isValidShiftWindow(a.shiftStart, a.shiftEnd),
    )
    .sort((a, b) => {
      if (a.role !== b.role) return a.role === 'primary' ? -1 : 1;
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.id.localeCompare(b.id);
    });
}

export function evaluateDemandEligibility(
  demand: EngineDemand,
  input: EngineInput,
): DemandEligibility {
  const employeeMap = new Map(input.employees.map((e) => [e.id, e]));

  const matchingAssignments = input.assignments.filter(
    (a) =>
      a.status === 'active' &&
      a.brandProcessId === demand.brandProcessId &&
      isDateInRange(demand.date, a.effectiveFrom, a.effectiveTo) &&
      isValidShiftWindow(a.shiftStart, a.shiftEnd),
  );

  const assignedSet = new Set<string>();
  const assignmentsByEmp = new Map<string, EngineAssignment[]>();

  for (const a of matchingAssignments) {
    const emp = employeeMap.get(a.employeeId);
    if (!emp || emp.status !== 'active' || !isDateInRange(demand.date, emp.startDate, emp.endDate)) {
      continue;
    }
    assignedSet.add(a.employeeId);
    const list = assignmentsByEmp.get(a.employeeId) ?? [];
    list.push(a);
    assignmentsByEmp.set(a.employeeId, list);
  }

  const assignedEmployeeIds = [...assignedSet].sort((a, b) => a.localeCompare(b));
  const eligibleEmployeeIds: string[] = [];
  const blockedEmployees: BlockedEmployeeInfo[] = [];
  const eligibleAssignmentsByEmployee: Record<string, EngineAssignment[]> = {};

  for (const empId of assignedEmployeeIds) {
    const emp = employeeMap.get(empId)!;
    const daily = checkEmployeeDailyEligibility(emp, demand.date, input.availability, input.leaves);
    if (daily.eligible) {
      eligibleEmployeeIds.push(empId);
      const sortedAssignments = (assignmentsByEmp.get(empId) ?? []).sort((a, b) => {
        if (a.role !== b.role) return a.role === 'primary' ? -1 : 1;
        if (b.priority !== a.priority) return b.priority - a.priority;
        return a.id.localeCompare(b.id);
      });
      eligibleAssignmentsByEmployee[empId] = sortedAssignments;
    } else {
      blockedEmployees.push({
        employeeId: empId,
        reason: daily.reasons.join(', '),
      });
    }
  }

  return {
    demand,
    assignedEmployeeIds,
    eligibleEmployeeIds,
    blockedEmployees,
    eligibleAssignmentsByEmployee,
  };
}
