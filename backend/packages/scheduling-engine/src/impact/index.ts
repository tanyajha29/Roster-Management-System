import { ActionPreviewDto } from '@datastraw/contracts';
import { getMonthDates } from '../calendar';
import { buildDemands } from '../demand';
import {
  AffectedScopeRequest,
  AffectedScopeResult,
  EngineActionInput,
  EngineInput,
  EngineRosterEntry,
} from '../types';
import { validateRoster } from '../validate';

export function computeAffectedScope(
  input: EngineInput,
  request: AffectedScopeRequest,
): AffectedScopeResult {
  const employeeSet = new Set(request.employeeIds ?? []);
  const dateSet = new Set(request.dates ?? []);
  const brandProcessSet = new Set(request.brandProcessIds ?? []);

  // Expand across every brand-process served by affected employees
  if (employeeSet.size > 0) {
    for (const a of input.assignments) {
      if (employeeSet.has(a.employeeId)) {
        brandProcessSet.add(a.brandProcessId);
      }
    }
  }

  // Expand across every employee serving affected brand-processes
  if (brandProcessSet.size > 0) {
    for (const a of input.assignments) {
      if (brandProcessSet.has(a.brandProcessId)) {
        employeeSet.add(a.employeeId);
      }
    }
  }

  // If no dates provided, scope includes all month dates
  if (dateSet.size === 0) {
    for (const d of getMonthDates(input.month)) {
      dateSet.add(d);
    }
  }

  // Ensure all open demands on affected dates for affected brandProcesses are tracked
  const demands = buildDemands(input);
  for (const d of demands) {
    if (dateSet.has(d.date) && brandProcessSet.has(d.brandProcessId)) {
      brandProcessSet.add(d.brandProcessId);
    }
  }

  return {
    employeeIds: [...employeeSet].sort(),
    dates: [...dateSet].sort(),
    brandProcessIds: [...brandProcessSet].sort(),
  };
}

export function previewAction(
  input: EngineInput,
  currentEntries: EngineRosterEntry[],
  action: EngineActionInput,
): ActionPreviewDto {
  const before = validateRoster(input, currentEntries);
  const candidateEntries = currentEntries.map((e) => ({
    ...e,
    allocations: [...e.allocations],
  }));
  let candidateInput: EngineInput = {
    ...input,
    assignments: [...input.assignments],
    workingRules: [...input.workingRules],
    leaves: [...input.leaves],
  };

  const warnings: string[] = [];
  const date = String(action.params.date ?? '');
  const brandProcessId = action.params.brandProcessId ? String(action.params.brandProcessId) : '';
  const employeeId = action.params.employeeId ? String(action.params.employeeId) : '';

  let scope: 'roster' | 'master_data' = 'roster';

  if (action.actionType === 'RECALL_FROM_OFF' || action.actionType === 'ASSIGN_BACKUP') {
    scope = 'roster';
    const asg = input.assignments.find(
      (a) => a.status === 'active' && a.employeeId === employeeId && a.brandProcessId === brandProcessId,
    );
    const entry = candidateEntries.find((e) => e.date === date && e.employeeId === employeeId);
    if (!asg) {
      warnings.push(`No active assignment found for employee ${employeeId} on ${brandProcessId}.`);
    } else if (entry) {
      entry.status = 'WORK';
      entry.offReason = null;
      entry.source = 'manual';
      entry.locked = true;
      if (!entry.allocations.some((a) => a.brandProcessId === brandProcessId)) {
        entry.allocations.push({
          brandProcessId: asg.brandProcessId,
          brandId: asg.brandId,
          processId: asg.processId,
          allocationType: 'WORK',
          role: asg.role,
          shiftStart: asg.shiftStart ?? null,
          shiftEnd: asg.shiftEnd ?? null,
          source: 'manual',
        });
      }
    }
  } else if (action.actionType === 'ADD_ASSIGNMENT') {
    scope = 'master_data';
    const bp = input.brandProcesses.find((b) => b.id === brandProcessId);
    if (bp && employeeId) {
      candidateInput.assignments.push({
        id: 'preview-assignment',
        employeeId,
        brandProcessId,
        brandId: bp.brandId,
        processId: bp.processId,
        role: 'backup',
        priority: 50,
        exclusive: false,
        shiftStart: (action.params.shiftStart as string | null) ?? null,
        shiftEnd: (action.params.shiftEnd as string | null) ?? null,
        effectiveFrom: date || `${input.month}-01`,
        effectiveTo: null,
        status: 'active',
      });
      const entry = candidateEntries.find((e) => e.date === date && e.employeeId === employeeId);
      if (entry && entry.status !== 'WORK') {
        entry.status = 'WORK';
        entry.offReason = null;
        entry.allocations.push({
          brandProcessId,
          brandId: bp.brandId,
          processId: bp.processId,
          allocationType: 'WORK',
          role: 'backup',
          shiftStart: (action.params.shiftStart as string | null) ?? null,
          shiftEnd: (action.params.shiftEnd as string | null) ?? null,
          source: 'manual',
        });
      }
    } else {
      warnings.push('Preview requires both employeeId and brandProcessId to simulate ADD_ASSIGNMENT.');
    }
  } else if (action.actionType === 'CANCEL_OR_SHIFT_LEAVE') {
    scope = 'master_data';
    candidateInput.leaves = candidateInput.leaves.map((l) =>
      l.employeeId === employeeId && l.startDate <= date && l.endDate >= date && l.status === 'approved'
        ? { ...l, status: 'cancelled' as const }
        : l,
    );
  } else if (action.actionType === 'REDUCE_MIN_STAFF' || action.actionType === 'CLOSE_DAY') {
    scope = 'master_data';
    const bp = input.brandProcesses.find((b) => b.id === brandProcessId);
    if (bp && date) {
      candidateInput.workingRules.push({
        id: 'preview-rule-exception',
        scope: 'brand_process',
        brandProcessId,
        brandId: bp.brandId,
        name: 'Preview exception',
        rulePreset: 'SUNDAY_HOLIDAY_OFF',
        operatingWeekdays: [1, 2, 3, 4, 5, 6],
        minStaff: bp.defaultMinStaff,
        dateExceptions: [
          {
            date,
            isOpen: action.actionType === 'REDUCE_MIN_STAFF',
            minStaff:
              action.actionType === 'REDUCE_MIN_STAFF'
                ? Number(action.params.minStaff ?? 1)
                : 0,
            reason: 'Action preview',
          },
        ],
        effectiveFrom: `${input.month}-01`,
        effectiveTo: null,
        priority: 999,
        status: 'active',
      });
    }
  }

  const after = validateRoster(candidateInput, candidateEntries);

  const beforeCovMap = new Map(before.coverage.map((c) => [`${c.date}:${c.brandProcessId}`, c]));
  const afterCovMap = new Map(after.coverage.map((c) => [`${c.date}:${c.brandProcessId}`, c]));

  const affectedDemands: ActionPreviewDto['affectedDemands'] = [];
  for (const [key, bCov] of beforeCovMap.entries()) {
    const aCov = afterCovMap.get(key);
    const afterVal = aCov ? aCov.actualCoverage : 0;
    const reqVal = aCov ? aCov.requiredMinStaff : 0;
    if (bCov.actualCoverage !== afterVal || bCov.requiredMinStaff !== reqVal || key === `${date}:${brandProcessId}`) {
      affectedDemands.push({
        date: bCov.date,
        brandProcessId: bCov.brandProcessId,
        beforeCoverage: bCov.actualCoverage,
        afterCoverage: afterVal,
        requiredMinStaff: reqVal,
      });
    }
  }

  const beforeFingerprints = new Set(before.conflicts.map((c) => c.fingerprint));
  const potentialNewGaps = after.conflicts
    .filter((c) => !beforeFingerprints.has(c.fingerprint) && c.severity === 'blocking')
    .map((c) => ({ ...c, id: c.fingerprint, rosterId: String(action.params.rosterId ?? '') }));

  const resolvedConflicts = before.conflicts.filter(
    (c) => c.severity === 'blocking' && !after.conflicts.some((a) => a.fingerprint === c.fingerprint),
  ).length;

  const coverageDelta = after.coverage.reduce((s, c) => s + c.actualCoverage, 0) -
    before.coverage.reduce((s, c) => s + c.actualCoverage, 0);

  return {
    actionType: action.actionType,
    scope,
    feasible: potentialNewGaps.length === 0 && warnings.length === 0,
    expectedImprovement: {
      resolvedConflicts,
      coverageDelta,
    },
    affectedDemands,
    potentialNewGaps,
    validationDelta: {
      beforeBlocking: before.blockingConflictCount,
      afterBlocking: after.blockingConflictCount,
      beforeWarnings: before.warningCount,
      afterWarnings: after.warningCount,
    },
    warnings,
  };
}
