import { ConflictRootCause, SuggestedActionDto } from '@datastraw/contracts';
import { sha256Hex } from '../hash';
import {
  BlockedEmployeeInfo,
  DemandCoverageMetric,
  EngineConflict,
  EngineInput,
  EngineRosterEntry,
} from '../types';

export function buildConflictFingerprint(parts: {
  type: string;
  date: string;
  brandProcessId?: string | null;
  employeeId?: string | null;
  code?: string;
}): string {
  return sha256Hex({
    type: parts.type,
    date: parts.date,
    brandProcessId: parts.brandProcessId ?? null,
    employeeId: parts.employeeId ?? null,
    code: parts.code ?? null,
  }).slice(0, 32);
}

export function classifyCoverageRootCause(params: {
  requiredMinStaff: number;
  assignedPool: number;
  eligiblePool: number;
  assignableCapacity: number;
  actualCoverage: number;
  blockedEmployees: BlockedEmployeeInfo[];
}): ConflictRootCause {
  const {
    requiredMinStaff,
    assignedPool,
    eligiblePool,
    assignableCapacity,
    blockedEmployees,
  } = params;

  const hasTemporaryBlock = blockedEmployees.some(
    (b) =>
      b.reason.includes('APPROVED_LEAVE') ||
      b.reason.includes('APPROVED_COMP_OFF') ||
      b.reason.includes('APPROVED_UNAVAILABLE_DATE'),
  );

  // Precedence 1: insufficient_eligible
  if (assignedPool < requiredMinStaff || (eligiblePool < requiredMinStaff && !hasTemporaryBlock)) {
    return 'insufficient_eligible';
  }

  // Precedence 2: schedule_caused_gap
  if (assignableCapacity >= requiredMinStaff) {
    return 'schedule_caused_gap';
  }

  // Precedence 3: temporary_unavailability
  if (eligiblePool < requiredMinStaff && hasTemporaryBlock) {
    return 'temporary_unavailability';
  }

  // Precedence 4: allocation_conflict
  return 'allocation_conflict';
}

export function buildCoverageSuggestions(
  metric: DemandCoverageMetric,
  rootCause: ConflictRootCause,
  input: EngineInput,
  entriesByDateAndEmployee: Map<string, EngineRosterEntry>,
): SuggestedActionDto[] {
  const suggestions: SuggestedActionDto[] = [];

  // 1. RECALL_FROM_OFF (Roster-level action)
  for (const empId of metric.eligibleEmployeeIds) {
    if (metric.scheduledEmployeeIds.includes(empId)) continue;
    const entry = entriesByDateAndEmployee.get(`${metric.date}:${empId}`);
    if (
      !entry ||
      (entry.status === 'OFF' &&
        entry.offReason !== 'FIXED_WEEKLY_OFF' &&
        entry.offReason !== 'APPROVED_LEAVE' &&
        entry.offReason !== 'COMP_OFF' &&
        entry.offReason !== 'UNAVAILABLE')
    ) {
      suggestions.push({
        actionType: 'RECALL_FROM_OFF',
        scope: 'roster',
        title: 'Recall eligible employee from soft off',
        description: `Schedule eligible employee ${empId} on ${metric.date} to cover ${metric.brandProcessId}.`,
        params: {
          date: metric.date,
          brandProcessId: metric.brandProcessId,
          employeeId: empId,
        },
      });
      break;
    }
  }

  // 2. ASSIGN_BACKUP (Roster-level action if an eligible backup exists or cross-trained employee exists)
  const backupAssignments = input.assignments.filter(
    (a) =>
      a.status === 'active' &&
      a.brandProcessId === metric.brandProcessId &&
      a.role === 'backup' &&
      metric.eligibleEmployeeIds.includes(a.employeeId) &&
      !metric.scheduledEmployeeIds.includes(a.employeeId),
  );
  if (backupAssignments.length > 0) {
    suggestions.push({
      actionType: 'ASSIGN_BACKUP',
      scope: 'roster',
      title: 'Assign backup employee',
      description: `Use backup assignment for employee ${backupAssignments[0].employeeId} on ${metric.date}.`,
      params: {
        date: metric.date,
        brandProcessId: metric.brandProcessId,
        employeeId: backupAssignments[0].employeeId,
      },
    });
  }

  // 3. CANCEL_OR_SHIFT_LEAVE (Master-data / leave action)
  if (rootCause === 'temporary_unavailability') {
    const leaveBlocked = metric.blockedEmployees.find(
      (b) => b.reason.includes('APPROVED_LEAVE') || b.reason.includes('APPROVED_COMP_OFF'),
    );
    if (leaveBlocked) {
      suggestions.push({
        actionType: 'CANCEL_OR_SHIFT_LEAVE',
        scope: 'master_data',
        title: 'Cancel or reschedule approved leave',
        description: `Adjust leave for employee ${leaveBlocked.employeeId} covering ${metric.date}.`,
        params: {
          date: metric.date,
          employeeId: leaveBlocked.employeeId,
          brandProcessId: metric.brandProcessId,
        },
      });
    }
  }

  // 4. ADD_ASSIGNMENT (Master-data action)
  if (rootCause === 'insufficient_eligible' || rootCause === 'temporary_unavailability' || rootCause === 'allocation_conflict') {
    suggestions.push({
      actionType: 'ADD_ASSIGNMENT',
      scope: 'master_data',
      title: 'Add backup/cross-trained employee assignment',
      description: `Assign an additional active employee to brand-process ${metric.brandProcessId}.`,
      params: {
        date: metric.date,
        brandProcessId: metric.brandProcessId,
        brandId: metric.brandId,
        processId: metric.processId,
      },
    });
  }

  // 5. REDUCE_MIN_STAFF (Master-data / working rule exception)
  if (metric.requiredMinStaff > 1) {
    suggestions.push({
      actionType: 'REDUCE_MIN_STAFF',
      scope: 'master_data',
      title: 'Add date exception reducing minimum staffing',
      description: `Temporarily reduce minimum staffing on ${metric.date} from ${metric.requiredMinStaff} to ${Math.max(1, metric.actualCoverage)}.`,
      params: {
        date: metric.date,
        brandProcessId: metric.brandProcessId,
        minStaff: Math.max(1, metric.actualCoverage),
      },
    });
  }

  // 6. CLOSE_DAY (Master-data / working rule exception)
  suggestions.push({
    actionType: 'CLOSE_DAY',
    scope: 'master_data',
    title: 'Close brand-process for this date',
    description: `Add a closed date exception on ${metric.date} for ${metric.brandProcessId}.`,
    params: {
      date: metric.date,
      brandProcessId: metric.brandProcessId,
    },
  });

  return suggestions;
}

export function mergeConflicts(
  existingConflicts: Array<EngineConflict & { id?: string; resolutionNote?: string | null; resolvedAt?: string | null }>,
  newlyDetectedConflicts: EngineConflict[],
): Array<EngineConflict & { id?: string; resolutionNote?: string | null; resolvedAt?: string | null }> {
  const existingByFingerprint = new Map(existingConflicts.map((c) => [c.fingerprint, c]));
  const detectedFingerprints = new Set(newlyDetectedConflicts.map((c) => c.fingerprint));

  const merged: Array<EngineConflict & { id?: string; resolutionNote?: string | null; resolvedAt?: string | null }> = [];

  for (const detected of newlyDetectedConflicts) {
    const prev = existingByFingerprint.get(detected.fingerprint);
    if (prev) {
      merged.push({
        ...detected,
        id: prev.id,
        // Warning conflicts that were explicitly acknowledged remain acknowledged; blocking conflicts reopen
        status: detected.severity === 'warning' && prev.status === 'acknowledged' ? 'acknowledged' : 'open',
        resolutionNote: detected.severity === 'warning' && prev.status === 'acknowledged' ? prev.resolutionNote : null,
        resolvedAt: detected.severity === 'warning' && prev.status === 'acknowledged' ? prev.resolvedAt : null,
      });
    } else {
      merged.push(detected);
    }
  }

  // Mark previously open/acknowledged conflicts that no longer occur as resolved without duplicating
  for (const prev of existingConflicts) {
    if (!detectedFingerprints.has(prev.fingerprint)) {
      if (prev.status !== 'resolved') {
        merged.push({
          ...prev,
          status: 'resolved',
          resolutionNote: prev.resolutionNote ?? 'Automatically resolved during validation',
        });
      } else {
        merged.push(prev);
      }
    }
  }

  return merged.sort(
    (a, b) => a.date.localeCompare(b.date) || a.fingerprint.localeCompare(b.fingerprint),
  );
}

export function suggestFixes(
  input: EngineInput,
  entries: EngineRosterEntry[],
  conflicts: EngineConflict[],
): EngineConflict[] {
  const entriesByKey = new Map(entries.map((e) => [`${e.date}:${e.employeeId}`, e]));
  return conflicts.map((c) => {
    if (c.type !== 'COVERAGE_GAP' || !c.brandProcessId || !c.rootCause) return c;
    const metric: DemandCoverageMetric = {
      date: c.date,
      brandProcessId: c.brandProcessId,
      brandId: c.brandId ?? '',
      processId: c.processId ?? '',
      isOpen: true,
      requiredMinStaff: c.requiredStaffing ?? 0,
      assignedPool: c.assignedPool ?? 0,
      eligiblePool: c.eligiblePool ?? 0,
      assignableCapacity: c.assignableCapacity ?? 0,
      actualCoverage: c.actualCoverage ?? 0,
      gap: Math.max(0, (c.requiredStaffing ?? 0) - (c.actualCoverage ?? 0)),
      status: 'understaffed',
      eligibleEmployeeIds: c.eligibleEmployeeIds,
      scheduledEmployeeIds: c.scheduledEmployeeIds,
      blockedEmployees: c.blockedEmployees,
    };
    return {
      ...c,
      suggestions: buildCoverageSuggestions(metric, c.rootCause, input, entriesByKey),
    };
  });
}
