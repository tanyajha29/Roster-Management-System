import { ImpactAnalysisDto } from '@datastraw/contracts';
import {
  addDays,
  computeAffectedScope,
  EngineInput,
  EngineRosterEntry,
  getMonthDates,
  mergeConflicts,
  validateRoster,
} from '@datastraw/scheduling-engine';
import mongoose, { Types } from 'mongoose';
import { orgFilter } from '../middleware/auth';
import {
  AssignmentModel,
  AvailabilityModel,
  BrandModel,
  BrandProcessModel,
  ConflictModel,
  EmployeeModel,
  HolidayModel,
  LeaveModel,
  ProcessModel,
  RosterEntryModel,
  RosterModel,
  WorkingRuleModel,
} from '../models';
import { getOrCreateSettings } from './settingsService';

function prevMonthString(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

function nextMonthString(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (m === 12) return `${y + 1}-01`;
  return `${y}-${String(m + 1).padStart(2, '0')}`;
}

export async function loadEngineInputForMonth(
  month: string,
  session?: mongoose.ClientSession,
  opts?: { includeAdjacent?: boolean; organizationId?: string | Types.ObjectId | null },
): Promise<{ engineInput: EngineInput; masterDataRevision: number }> {
  const opt = session ? { session } : undefined;
  const orgIdStr = opts?.organizationId ? opts.organizationId.toString() : null;
  const scope = orgFilter({ organizationId: orgIdStr });
  const [
    settings,
    employees,
    brands,
    processes,
    brandProcesses,
    assignments,
    workingRules,
    availability,
    leaves,
    holidays,
  ] = await Promise.all([
    getOrCreateSettings(session, opts?.organizationId),
    EmployeeModel.find(scope, null, opt).lean(),
    BrandModel.find(scope, null, opt).lean(),
    ProcessModel.find(scope, null, opt).lean(),
    BrandProcessModel.find(scope, null, opt).lean(),
    AssignmentModel.find(scope, null, opt).lean(),
    WorkingRuleModel.find(scope, null, opt).lean(),
    AvailabilityModel.find(scope, null, opt).lean(),
    LeaveModel.find(scope, null, opt).lean(),
    HolidayModel.find(scope, null, opt).lean(),
  ]);

  let adjacentEntries: EngineRosterEntry[] = [];
  if (opts?.includeAdjacent !== false) {
    const monthDates = getMonthDates(month);
    const firstDate = monthDates[0];
    const lastDate = monthDates[monthDates.length - 1];
    const prevM = prevMonthString(month);
    const nextM = nextMonthString(month);

    const adjRosters = await RosterModel.find(
      { ...scope, month: { $in: [prevM, nextM] }, status: { $in: ['published', 'validated', 'draft'] } },
      null,
      opt,
    )
      .sort({ status: 1, version: -1 })
      .lean();

    const targetDates: string[] = [];
    if (firstDate) targetDates.push(addDays(firstDate, -1));
    if (lastDate) targetDates.push(addDays(lastDate, 1));

    const prevRoster = adjRosters.find((r) => r.month === prevM && r.status === 'published') ??
      adjRosters.find((r) => r.month === prevM);
    const nextRoster = adjRosters.find((r) => r.month === nextM && r.status === 'published') ??
      adjRosters.find((r) => r.month === nextM);

    const rosterIds = [prevRoster?._id, nextRoster?._id].filter(Boolean) as Types.ObjectId[];
    if (rosterIds.length > 0 && targetDates.length > 0) {
      const adjDocs = await RosterEntryModel.find(
        { rosterId: { $in: rosterIds }, date: { $in: targetDates } },
        null,
        opt,
      ).lean();
      adjacentEntries = adjDocs.map((e) => ({
        employeeId: e.employeeId.toString(),
        podId: e.podId.toString(),
        date: e.date,
        status: e.status,
        offReason: e.offReason ?? null,
        allocations: e.allocations.map((a) => ({
          brandProcessId: a.brandProcessId.toString(),
          brandId: a.brandId.toString(),
          processId: a.processId.toString(),
          allocationType: a.allocationType,
          role: a.role,
          shiftStart: a.shiftStart ?? null,
          shiftEnd: a.shiftEnd ?? null,
          source: a.source,
        })),
        source: e.source,
        locked: e.locked,
        note: e.note ?? null,
      }));
    }
  }

  const engineInput: EngineInput = {
    month,
    settings: {
      timezone: settings.timezone,
      weekStartsOn: settings.weekStartsOn,
      offsPerWeek: settings.offsPerWeek,
      quotaCountsHoliday: settings.quotaCountsHoliday,
      maxConsecutiveWorkDays: settings.maxConsecutiveWorkDays ?? null,
      maxAssignmentsPerEmployeePerDay: settings.maxAssignmentsPerEmployeePerDay,
      searchBudgetNodes: settings.searchBudgetNodes,
      defaultMinStaff: settings.defaultMinStaff,
    },
    employees: employees.map((e) => ({
      id: e._id.toString(),
      employeeCode: e.employeeCode,
      name: e.name,
      podId: e.podId.toString(),
      region: e.region,
      startDate: e.startDate,
      endDate: e.endDate ?? null,
      maxAssignmentsPerDay: e.maxAssignmentsPerDay ?? null,
      status: e.status,
    })),
    brands: brands.map((b) => ({
      id: b._id.toString(),
      code: b.code,
      name: b.name,
      region: b.region,
      status: b.status,
    })),
    processes: processes.map((p) => ({
      id: p._id.toString(),
      code: p.code,
      name: p.name,
      status: p.status,
    })),
    brandProcesses: brandProcesses.map((bp) => ({
      id: bp._id.toString(),
      brandId: bp.brandId.toString(),
      processId: bp.processId.toString(),
      code: bp.code,
      defaultMinStaff: bp.defaultMinStaff,
      priority: bp.priority,
      status: bp.status,
    })),
    assignments: assignments.map((a) => ({
      id: a._id.toString(),
      employeeId: a.employeeId.toString(),
      brandProcessId: a.brandProcessId.toString(),
      brandId: a.brandId.toString(),
      processId: a.processId.toString(),
      role: a.role,
      priority: a.priority,
      exclusive: a.exclusive,
      shiftStart: a.shiftStart ?? null,
      shiftEnd: a.shiftEnd ?? null,
      effectiveFrom: a.effectiveFrom,
      effectiveTo: a.effectiveTo ?? null,
      status: a.status,
    })),
    workingRules: workingRules.map((w) => ({
      id: w._id.toString(),
      scope: w.scope,
      brandId: w.brandId ? w.brandId.toString() : null,
      brandProcessId: w.brandProcessId ? w.brandProcessId.toString() : null,
      name: w.name,
      rulePreset: w.rulePreset,
      operatingWeekdays: w.operatingWeekdays,
      minStaff: w.minStaff,
      weekdayStaffing:
        w.weekdayStaffing instanceof Map
          ? Object.fromEntries(w.weekdayStaffing.entries())
          : (w.weekdayStaffing as Record<string, number> | undefined),
      dateExceptions: w.dateExceptions ?? [],
      effectiveFrom: w.effectiveFrom,
      effectiveTo: w.effectiveTo ?? null,
      priority: w.priority,
      status: w.status,
    })),
    availability: availability.map((av) => ({
      id: av._id.toString(),
      employeeId: av.employeeId.toString(),
      fixedWeeklyOffs: av.fixedWeeklyOffs,
      preferredWeeklyOffs: av.preferredWeeklyOffs,
      unavailableDates: av.unavailableDates,
      effectiveFrom: av.effectiveFrom,
      effectiveTo: av.effectiveTo ?? null,
      status: av.status,
    })),
    leaves: leaves.map((l) => ({
      id: l._id.toString(),
      employeeId: l.employeeId.toString(),
      leaveType: l.leaveType,
      startDate: l.startDate,
      endDate: l.endDate,
      status: l.status,
    })),
    holidays: holidays.map((h) => ({
      id: h._id.toString(),
      date: h.date,
      name: h.name,
      scope: h.scope,
      brandId: h.brandId ? h.brandId.toString() : null,
      region: h.region ?? null,
      status: h.status,
    })),
    adjacentEntries,
  };

  return { engineInput, masterDataRevision: settings.masterDataRevision };
}

export async function persistValidationResultForRoster(
  rosterId: Types.ObjectId,
  engineInput: EngineInput,
  masterDataRevision: number,
  entries: EngineRosterEntry[],
  session: mongoose.ClientSession,
  opts?: { markValidatedIfClean?: boolean; validatorUserId?: string; reason?: string },
) {
  const validation = validateRoster(engineInput, entries);
  const roster = await RosterModel.findById(rosterId, null, { session }).lean();
  const rosterOrgId = roster?.organizationId ?? null;
  const existingConflicts = await ConflictModel.find({ rosterId }, null, { session }).lean();

  const merged = mergeConflicts(
    existingConflicts.map((c) => ({
      id: c._id.toString(),
      fingerprint: c.fingerprint,
      type: c.type,
      severity: c.severity,
      rootCause: c.rootCause ?? null,
      status: c.status,
      date: c.date,
      brandProcessId: c.brandProcessId ? c.brandProcessId.toString() : null,
      brandId: c.brandId ? c.brandId.toString() : null,
      processId: c.processId ? c.processId.toString() : null,
      employeeId: c.employeeId ? c.employeeId.toString() : null,
      requiredStaffing: c.requiredStaffing,
      assignedPool: c.assignedPool,
      eligiblePool: c.eligiblePool,
      assignableCapacity: c.assignableCapacity,
      actualCoverage: c.actualCoverage,
      eligibleEmployeeIds: c.eligibleEmployeeIds,
      scheduledEmployeeIds: c.scheduledEmployeeIds,
      blockedEmployees: c.blockedEmployees,
      explanation: c.explanation,
      suggestions: c.suggestions,
      resolutionNote: c.resolutionNote ?? null,
      resolvedAt: c.resolvedAt ? c.resolvedAt.toISOString() : null,
    })),
    validation.conflicts,
  );

  for (const c of merged) {
    await ConflictModel.updateOne(
      { rosterId, fingerprint: c.fingerprint },
      {
        $set: {
          organizationId: rosterOrgId,
          type: c.type,
          severity: c.severity,
          rootCause: c.rootCause ?? null,
          status: c.status,
          date: c.date,
          brandProcessId: c.brandProcessId ? new Types.ObjectId(c.brandProcessId) : null,
          brandId: c.brandId ? new Types.ObjectId(c.brandId) : null,
          processId: c.processId ? new Types.ObjectId(c.processId) : null,
          employeeId: c.employeeId ? new Types.ObjectId(c.employeeId) : null,
          requiredStaffing: c.requiredStaffing,
          assignedPool: c.assignedPool,
          eligiblePool: c.eligiblePool,
          assignableCapacity: c.assignableCapacity,
          actualCoverage: c.actualCoverage,
          eligibleEmployeeIds: c.eligibleEmployeeIds,
          scheduledEmployeeIds: c.scheduledEmployeeIds,
          blockedEmployees: c.blockedEmployees,
          explanation: c.explanation,
          suggestions: c.suggestions,
          resolutionNote: c.resolutionNote ?? null,
          resolvedAt: c.status === 'resolved' ? new Date() : null,
        },
      },
      { upsert: true, session },
    );
  }

  const openBlocking = merged.filter((c) => c.status === 'open' && c.severity === 'blocking').length;
  const openWarnings = merged.filter((c) => c.status === 'open' && c.severity === 'warning').length;

  if (!roster) return validation;

  const nextStatus =
    roster.status === 'published'
      ? 'published'
      : opts?.markValidatedIfClean && openBlocking === 0
        ? 'validated'
        : openBlocking > 0 && roster.status === 'validated'
          ? 'draft'
          : roster.status;

  const coverageSummary = {
    totalDemands: validation.coverage.length,
    metDemands: validation.coverage.filter((c) => c.status === 'met').length,
    understaffedDemands: validation.coverage.filter((c) => c.status === 'understaffed').length,
  };

  await RosterModel.updateOne(
    { _id: rosterId },
    {
      $set: {
        status: nextStatus,
        masterDataRevision,
        inputHash: validation.inputHash,
        contentHash: validation.contentHash,
        stale: false,
        staleReasons: [],
        blockingConflictCount: openBlocking,
        warningCount: openWarnings,
        coverageSummary,
        ...(nextStatus === 'validated'
          ? {
              validatedAt: new Date(),
              validatedBy: opts?.validatorUserId ? new Types.ObjectId(opts.validatorUserId) : roster.validatedBy,
            }
          : {}),
      },
    },
    { session },
  );

  return validation;
}

export async function handleMasterDataChangeImpact(params: {
  organizationId?: string | Types.ObjectId | null;
  affectedEmployeeIds?: string[];
  affectedDates?: string[];
  affectedBrandProcessIds?: string[];
  reason: string;
  masterDataRevision: number;
  session: mongoose.ClientSession;
}): Promise<ImpactAnalysisDto> {
  const {
    organizationId = null,
    affectedEmployeeIds = [],
    affectedDates = [],
    affectedBrandProcessIds = [],
    reason,
    masterDataRevision,
    session,
  } = params;

  const scope = orgFilter({ organizationId: organizationId ? organizationId.toString() : null });
  const activeRosters = await RosterModel.find(
    { ...scope, status: { $in: ['draft', 'validated', 'published'] } },
    null,
    { session },
  ).lean();

  const affectedMonths = new Set(affectedDates.map((d) => d.slice(0, 7)));
  const affectedRosters: ImpactAnalysisDto['affectedRosters'] = [];

  let expandedEmployeeIds = new Set(affectedEmployeeIds);
  let expandedBrandProcessIds = new Set(affectedBrandProcessIds);

  for (const roster of activeRosters) {
    if (affectedMonths.size > 0 && !affectedMonths.has(roster.month)) {
      continue;
    }

    const { engineInput } = await loadEngineInputForMonth(roster.month, session, {
      organizationId: roster.organizationId ?? organizationId,
    });
    const scope = computeAffectedScope(engineInput, {
      employeeIds: affectedEmployeeIds,
      dates: affectedDates.filter((d) => d.startsWith(roster.month)),
      brandProcessIds: affectedBrandProcessIds,
    });
    for (const id of scope.employeeIds) expandedEmployeeIds.add(id);
    for (const id of scope.brandProcessIds) expandedBrandProcessIds.add(id);

    if (roster.status === 'published') {
      // Published roster content is NEVER modified; mark stale metadata only
      await RosterModel.updateOne(
        { _id: roster._id },
        {
          $set: { stale: true },
          $addToSet: { staleReasons: reason },
        },
        { session },
      );
      affectedRosters.push({
        rosterId: roster._id.toString(),
        month: roster.month,
        version: roster.version,
        status: roster.status,
        actionTaken: 'marked_stale',
      });
    } else {
      const entryDocs = await RosterEntryModel.find({ rosterId: roster._id }, null, { session }).lean();
      const entries: EngineRosterEntry[] = entryDocs.map((e) => ({
        employeeId: e.employeeId.toString(),
        podId: e.podId.toString(),
        date: e.date,
        status: e.status,
        offReason: e.offReason ?? null,
        allocations: e.allocations.map((a) => ({
          brandProcessId: a.brandProcessId.toString(),
          brandId: a.brandId.toString(),
          processId: a.processId.toString(),
          allocationType: a.allocationType,
          role: a.role,
          shiftStart: a.shiftStart ?? null,
          shiftEnd: a.shiftEnd ?? null,
          source: a.source,
        })),
        source: e.source,
        locked: e.locked,
        note: e.note ?? null,
      }));

      await persistValidationResultForRoster(
        roster._id,
        engineInput,
        masterDataRevision,
        entries,
        session,
        { reason },
      );

      affectedRosters.push({
        rosterId: roster._id.toString(),
        month: roster.month,
        version: roster.version,
        status: roster.status,
        actionTaken: 'revalidated',
      });
    }
  }

  return {
    masterDataRevision,
    affectedEmployeeIds: [...expandedEmployeeIds],
    affectedDates,
    affectedBrandProcessIds: [...expandedBrandProcessIds],
    affectedRosters,
  };
}
