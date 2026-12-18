import { AppError } from '@datastraw/contracts';
import {
  computeAffectedScope,
  EngineRosterEntry,
  generateRoster,
  getMonthDates,
  validateRoster,
} from '@datastraw/scheduling-engine';
import { Types } from 'mongoose';
import { withTransaction } from '../config/db';
import { AuthUser, assertSameOrg, orgFilter, orgObjectId } from '../middleware/auth';
import {
  BrandModel,
  BrandProcessModel,
  ConflictModel,
  EmployeeModel,
  PodModel,
  ProcessModel,
  RosterDoc,
  RosterEntryModel,
  RosterModel,
} from '../models';
import { recordAuditEvent } from './auditService';
import { loadEngineInputForMonth, persistValidationResultForRoster } from './impactService';
import { allocateMonthlyRosterVersion, getOrCreateSettings } from './settingsService';

async function loadEntries(rosterId: Types.ObjectId): Promise<EngineRosterEntry[]> {
  const docs = await RosterEntryModel.find({ rosterId }).lean();
  return docs.map((e) => ({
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

export async function generateMonthlyRoster(
  input: { month: string; replaceDraft: boolean; searchBudgetNodes?: number; notes?: string },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const orgId = orgObjectId(actor);
    const scope = orgFilter(actor);
    const existingActive = await RosterModel.findOne(
      { ...scope, month: input.month, status: { $in: ['draft', 'validated'] } },
      null,
      { session },
    );

    if (existingActive) {
      if (!input.replaceDraft) {
        throw new AppError(
          'ACTIVE_DRAFT_EXISTS',
          `An active ${existingActive.status} roster (v${existingActive.version}) already exists for ${input.month}`,
          [{ field: 'replaceDraft', message: 'Set replaceDraft=true to archive the existing draft and generate a new version' }],
        );
      }
      existingActive.status = 'archived';
      existingActive.archivedAt = new Date();
      await existingActive.save({ session });
    }

    const version = await allocateMonthlyRosterVersion(input.month, session, orgId);
    const { engineInput, masterDataRevision } = await loadEngineInputForMonth(input.month, session, {
      organizationId: orgId,
    });
    const generated = generateRoster(engineInput, {
      searchBudgetNodes: input.searchBudgetNodes,
    });

    const blockingConflictCount = generated.conflicts.filter((c) => c.severity === 'blocking').length;
    const warningCount = generated.conflicts.filter((c) => c.severity === 'warning').length;

    const [roster] = await RosterModel.create(
      [
        {
          organizationId: orgId,
          month: input.month,
          version,
          status: 'draft', // Never auto-validated without explicit validation
          revision: 1,
          masterDataRevision,
          inputHash: generated.inputHash,
          contentHash: generated.contentHash,
          stale: false,
          staleReasons: [],
          truncated: generated.truncated,
          diagnostics: generated.diagnostics as unknown as Record<string, unknown>,
          blockingConflictCount,
          warningCount,
          coverageSummary: {
            totalDemands: generated.coverage.length,
            metDemands: generated.coverage.filter((c) => c.status === 'met').length,
            understaffedDemands: generated.coverage.filter((c) => c.status === 'understaffed').length,
          },
          generatedBy: new Types.ObjectId(actor.id),
          notes: input.notes ?? null,
        },
      ],
      { session },
    );

    if (generated.entries.length > 0) {
      await RosterEntryModel.insertMany(
        generated.entries.map((e) => ({
          organizationId: orgId,
          rosterId: roster._id,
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
          note: e.note ?? null,
        })),
        { session },
      );
    }

    if (generated.conflicts.length > 0) {
      await ConflictModel.insertMany(
        generated.conflicts.map((c) => ({
          organizationId: orgId,
          rosterId: roster._id,
          fingerprint: c.fingerprint,
          type: c.type,
          severity: c.severity,
          rootCause: c.rootCause ?? null,
          status: 'open',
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
        })),
        { session },
      );
    }

    await recordAuditEvent(
      {
        actor,
        action: 'GENERATE',
        entityType: 'roster',
        entityId: roster._id.toString(),
        requestId,
        summary: `Generated draft roster for ${input.month} v${version} (blocking=${blockingConflictCount}, truncated=${generated.truncated})`,
        metadata: { month: input.month, version, blockingConflictCount, warningCount, truncated: generated.truncated },
      },
      session,
    );

    return {
      roster: roster.toObject(),
      diagnostics: generated.diagnostics,
      blockingConflictCount,
      warningCount,
    };
  });
}

export async function validateRosterById(
  rosterId: string,
  actor: AuthUser,
  requestId: string,
  isRevalidate = false,
) {
  return withTransaction(async (session) => {
    const roster = await RosterModel.findById(rosterId, null, { session }).lean();
    if (!roster) throw new AppError('NOT_FOUND', 'Roster not found');
    assertSameOrg(actor, roster.organizationId);

    const [{ engineInput, masterDataRevision }, entryDocs] = await Promise.all([
      loadEngineInputForMonth(roster.month, session, { organizationId: roster.organizationId ?? null }),
      RosterEntryModel.find({ rosterId: roster._id }, null, { session }).lean(),
    ]);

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

    const validation = await persistValidationResultForRoster(
      roster._id,
      engineInput,
      masterDataRevision,
      entries,
      session,
      {
        markValidatedIfClean: roster.status !== 'published',
        validatorUserId: actor.id,
      },
    );

    const updatedRoster = await RosterModel.findById(roster._id, null, { session }).lean();

    await recordAuditEvent(
      {
        actor,
        action: isRevalidate ? 'REVALIDATE' : 'VALIDATE',
        entityType: 'roster',
        entityId: roster._id.toString(),
        requestId,
        summary: `${isRevalidate ? 'Revalidated' : 'Validated'} roster ${roster.month} v${roster.version} (valid=${validation.valid})`,
        metadata: {
          blockingConflictCount: validation.blockingConflictCount,
          warningCount: validation.warningCount,
        },
      },
      session,
    );

    return {
      roster: updatedRoster,
      validation: {
        valid: validation.valid,
        blockingConflictCount: validation.blockingConflictCount,
        warningCount: validation.warningCount,
        checkedAt: new Date().toISOString(),
        inputHash: validation.inputHash,
        contentHash: validation.contentHash,
        masterDataRevision,
        hardViolations: validation.conflicts.filter((c) => c.severity === 'blocking'),
        warnings: validation.conflicts.filter((c) => c.severity === 'warning'),
        coverage: validation.coverage,
      },
    };
  });
}

export async function manualBatchEditRoster(
  rosterId: string,
  input: {
    expectedRevision: number;
    dryRun: boolean;
    edits: Array<{
      employeeId: string;
      date: string;
      status: EngineRosterEntry['status'];
      offReason?: EngineRosterEntry['offReason'];
      allocations: Array<{
        brandProcessId: string;
        brandId?: string;
        processId?: string;
        allocationType?: 'WORK';
        role?: 'primary' | 'backup';
        shiftStart?: string | null;
        shiftEnd?: string | null;
      }>;
      locked?: boolean;
      note?: string | null;
    }>;
    reason?: string;
  },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const roster = await RosterModel.findById(rosterId, null, { session });
    if (!roster) throw new AppError('NOT_FOUND', 'Roster not found');
    assertSameOrg(actor, roster.organizationId);
    if (roster.status === 'published') {
      throw new AppError('ROSTER_PUBLISHED', 'Published rosters are immutable and cannot be edited');
    }
    if (roster.status === 'archived' || roster.status === 'superseded') {
      throw new AppError('BUSINESS_RULE', `Cannot edit roster in status ${roster.status}`);
    }
    if (roster.revision !== input.expectedRevision) {
      throw new AppError('REVISION_MISMATCH', 'Roster revision mismatch', [
        { field: 'expectedRevision', message: `Expected ${input.expectedRevision}, current ${roster.revision}` },
      ]);
    }

    const rosterScope = orgFilter({ organizationId: roster.organizationId ? roster.organizationId.toString() : null });
    const [{ engineInput, masterDataRevision }, entryDocs, brandProcesses, employees] = await Promise.all([
      loadEngineInputForMonth(roster.month, session, { organizationId: roster.organizationId ?? null }),
      RosterEntryModel.find({ rosterId: roster._id }, null, { session }).lean(),
      BrandProcessModel.find(rosterScope, null, { session }).lean(),
      EmployeeModel.find(rosterScope, null, { session }).lean(),
    ]);

    const bpMap = new Map(brandProcesses.map((b) => [b._id.toString(), b]));
    const empMap = new Map(employees.map((e) => [e._id.toString(), e]));

    const candidateMap = new Map<string, EngineRosterEntry>();
    for (const e of entryDocs) {
      candidateMap.set(`${e.date}:${e.employeeId.toString()}`, {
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
      });
    }

    const editedEmpIds = new Set<string>();
    const editedDates = new Set<string>();
    const editedBpIds = new Set<string>();

    const resolvedEdits: EngineRosterEntry[] = [];
    for (const edit of input.edits) {
      if (!edit.date.startsWith(roster.month)) {
        throw new AppError('VALIDATION_ERROR', `Edit date ${edit.date} does not belong to roster month ${roster.month}`);
      }
      const emp = empMap.get(edit.employeeId);
      if (!emp) {
        throw new AppError('NOT_FOUND', `Employee ${edit.employeeId} not found`);
      }

      editedEmpIds.add(edit.employeeId);
      editedDates.add(edit.date);

      const resolvedAllocs = edit.allocations.map((a) => {
        const bp = bpMap.get(a.brandProcessId);
        if (!bp) {
          throw new AppError('NOT_FOUND', `Brand-process ${a.brandProcessId} not found`);
        }
        editedBpIds.add(a.brandProcessId);
        return {
          brandProcessId: bp._id.toString(),
          brandId: a.brandId ?? bp.brandId.toString(),
          processId: a.processId ?? bp.processId.toString(),
          allocationType: 'WORK' as const,
          role: a.role ?? ('primary' as const),
          shiftStart: a.shiftStart ?? null,
          shiftEnd: a.shiftEnd ?? null,
          source: 'manual' as const,
        };
      });

      const candidateEntry: EngineRosterEntry = {
        employeeId: edit.employeeId,
        podId: emp.podId.toString(),
        date: edit.date,
        status: edit.status,
        offReason: edit.status === 'WORK' ? null : (edit.offReason ?? 'MANUAL_OFF'),
        allocations: edit.status === 'WORK' ? resolvedAllocs : [],
        source: 'manual',
        locked: edit.locked ?? true, // Manual entries are locked by default
        note: edit.note ?? null,
      };
      candidateMap.set(`${edit.date}:${edit.employeeId}`, candidateEntry);
      resolvedEdits.push(candidateEntry);
    }

    const candidateEntries = [...candidateMap.values()];
    const affectedScope = computeAffectedScope(engineInput, {
      employeeIds: [...editedEmpIds],
      dates: [...editedDates],
      brandProcessIds: [...editedBpIds],
    });
    const validation = validateRoster(engineInput, candidateEntries);

    if (input.dryRun) {
      return {
        dryRun: true,
        rosterId: roster._id.toString(),
        revision: roster.revision,
        affectedScope,
        validation: {
          valid: validation.valid,
          blockingConflictCount: validation.blockingConflictCount,
          warningCount: validation.warningCount,
          hardViolations: validation.conflicts.filter((c) => c.severity === 'blocking'),
          warnings: validation.conflicts.filter((c) => c.severity === 'warning'),
          coverage: validation.coverage,
        },
      };
    }

    // Persist edits atomically in transaction
    for (const entry of resolvedEdits) {
      await RosterEntryModel.updateOne(
        { rosterId: roster._id, employeeId: new Types.ObjectId(entry.employeeId), date: entry.date },
        {
          $set: {
            organizationId: roster.organizationId ?? null,
            podId: new Types.ObjectId(entry.podId),
            status: entry.status,
            offReason: entry.offReason ?? null,
            allocations: entry.allocations.map((a) => ({
              brandProcessId: new Types.ObjectId(a.brandProcessId),
              brandId: new Types.ObjectId(a.brandId),
              processId: new Types.ObjectId(a.processId),
              allocationType: a.allocationType,
              role: a.role,
              shiftStart: a.shiftStart ?? null,
              shiftEnd: a.shiftEnd ?? null,
              source: 'manual',
            })),
            source: 'manual',
            locked: entry.locked,
            note: entry.note ?? null,
            editedBy: new Types.ObjectId(actor.id),
            editedAt: new Date(),
          },
        },
        { upsert: true, session },
      );
    }

    const bumped = await RosterModel.findOneAndUpdate(
      { _id: roster._id, revision: input.expectedRevision },
      {
        $inc: { revision: 1 },
        $set: { status: 'draft' }, // Must be explicitly re-validated or validated after edit
      },
      { new: true, session },
    );
    if (!bumped) {
      throw new AppError('REVISION_MISMATCH', 'Concurrent modification detected while saving manual edits');
    }

    await persistValidationResultForRoster(
      roster._id,
      engineInput,
      masterDataRevision,
      candidateEntries,
      session,
    );

    const updatedRoster = await RosterModel.findById(roster._id, null, { session }).lean();

    await recordAuditEvent(
      {
        actor,
        action: 'MANUAL_EDIT',
        entityType: 'roster',
        entityId: roster._id.toString(),
        requestId,
        summary: `Applied ${resolvedEdits.length} manual edit(s) to roster ${roster.month} v${roster.version}`,
        metadata: {
          editedCount: resolvedEdits.length,
          affectedScope,
          reason: input.reason ?? null,
          blockingConflictCount: validation.blockingConflictCount,
        },
      },
      session,
    );

    return {
      dryRun: false,
      roster: updatedRoster,
      affectedScope,
      validation: {
        valid: validation.valid,
        blockingConflictCount: validation.blockingConflictCount,
        warningCount: validation.warningCount,
        hardViolations: validation.conflicts.filter((c) => c.severity === 'blocking'),
        warnings: validation.conflicts.filter((c) => c.severity === 'warning'),
      },
    };
  });
}

export async function repairOrRebuildRoster(
  rosterId: string,
  input: {
    expectedRevision: number;
    dryRun?: boolean;
    respectLocked?: boolean;
    employeeIds?: string[];
    dates?: string[];
    brandProcessIds?: string[];
    mode: 'repair' | 'rebuild_scope';
  },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const roster = await RosterModel.findById(rosterId, null, { session });
    if (!roster) throw new AppError('NOT_FOUND', 'Roster not found');
    assertSameOrg(actor, roster.organizationId);
    if (roster.status === 'published') {
      throw new AppError('ROSTER_PUBLISHED', 'Published rosters cannot be modified');
    }
    if (roster.revision !== input.expectedRevision) {
      throw new AppError('REVISION_MISMATCH', 'Roster revision mismatch');
    }

    const [{ engineInput, masterDataRevision }, entryDocs] = await Promise.all([
      loadEngineInputForMonth(roster.month, session, { organizationId: roster.organizationId ?? null }),
      RosterEntryModel.find({ rosterId: roster._id }, null, { session }).lean(),
    ]);

    const currentEntries: EngineRosterEntry[] = entryDocs.map((e) => ({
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

    let lockedEntries: EngineRosterEntry[];
    if (input.mode === 'repair') {
      // Lock all existing locked entries AND existing WORK entries so repair only fills gaps/recalls soft offs
      lockedEntries = currentEntries.filter((e) => e.locked || e.status === 'WORK');
    } else {
      const scope = computeAffectedScope(engineInput, {
        employeeIds: input.employeeIds,
        dates: input.dates,
        brandProcessIds: input.brandProcessIds,
      });
      const empSet = new Set(scope.employeeIds);
      const dateSet = new Set(scope.dates);
      const respectLocked = input.respectLocked ?? true;
      lockedEntries = currentEntries.filter((e) => {
        if (respectLocked && e.locked) return true;
        return !(empSet.has(e.employeeId) && dateSet.has(e.date));
      });
    }

    const regenerated = generateRoster(engineInput, { lockedEntries });

    if (input.dryRun) {
      return {
        dryRun: true,
        rosterId: roster._id.toString(),
        diagnostics: regenerated.diagnostics,
        blockingConflictCount: regenerated.conflicts.filter((c) => c.severity === 'blocking').length,
        warningCount: regenerated.conflicts.filter((c) => c.severity === 'warning').length,
      };
    }

    for (const e of regenerated.entries) {
      await RosterEntryModel.updateOne(
        { rosterId: roster._id, employeeId: new Types.ObjectId(e.employeeId), date: e.date },
        {
          $set: {
            organizationId: roster.organizationId ?? null,
            podId: new Types.ObjectId(e.podId),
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
              source: e.locked ? a.source : input.mode === 'repair' ? 'repair' : 'engine',
            })),
            source: e.locked ? e.source : input.mode === 'repair' ? 'repair' : 'engine',
            locked: e.locked,
          },
        },
        { upsert: true, session },
      );
    }

    await RosterModel.updateOne(
      { _id: roster._id, revision: input.expectedRevision },
      { $inc: { revision: 1 }, $set: { status: 'draft', truncated: regenerated.truncated } },
      { session },
    );

    await persistValidationResultForRoster(
      roster._id,
      engineInput,
      masterDataRevision,
      regenerated.entries,
      session,
    );

    const updatedRoster = await RosterModel.findById(roster._id, null, { session }).lean();

    await recordAuditEvent(
      {
        actor,
        action: input.mode === 'repair' ? 'REPAIR' : 'REBUILD_SCOPE',
        entityType: 'roster',
        entityId: roster._id.toString(),
        requestId,
        summary: `Executed ${input.mode} on roster ${roster.month} v${roster.version}`,
        metadata: { diagnostics: regenerated.diagnostics },
      },
      session,
    );

    return { dryRun: false, roster: updatedRoster, diagnostics: regenerated.diagnostics };
  });
}

export async function cloneRoster(
  sourceRosterId: string,
  input: { notes?: string; replaceDraft: boolean },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const source = await RosterModel.findById(sourceRosterId, null, { session }).lean();
    if (!source) throw new AppError('NOT_FOUND', 'Source roster not found');
    assertSameOrg(actor, source.organizationId);

    const scope = orgFilter({ organizationId: source.organizationId ? source.organizationId.toString() : null });
    const existingActive = await RosterModel.findOne(
      { ...scope, month: source.month, status: { $in: ['draft', 'validated'] } },
      null,
      { session },
    );
    if (existingActive) {
      if (!input.replaceDraft) {
        throw new AppError(
          'ACTIVE_DRAFT_EXISTS',
          `An active ${existingActive.status} roster (v${existingActive.version}) already exists for ${source.month}`,
        );
      }
      existingActive.status = 'archived';
      existingActive.archivedAt = new Date();
      await existingActive.save({ session });
    }

    const version = await allocateMonthlyRosterVersion(source.month, session, source.organizationId ?? null);
    const sourceEntries = await RosterEntryModel.find({ rosterId: source._id }, null, { session }).lean();

    const [cloned] = await RosterModel.create(
      [
        {
          organizationId: source.organizationId ?? null,
          month: source.month,
          version,
          status: 'draft',
          revision: 1,
          masterDataRevision: source.masterDataRevision,
          inputHash: source.inputHash,
          contentHash: source.contentHash,
          stale: false,
          staleReasons: [],
          truncated: source.truncated,
          diagnostics: source.diagnostics,
          blockingConflictCount: source.blockingConflictCount,
          warningCount: source.warningCount,
          coverageSummary: source.coverageSummary,
          generatedBy: new Types.ObjectId(actor.id),
          clonedFromRosterId: source._id,
          notes: input.notes ?? `Cloned from v${source.version}`,
        },
      ],
      { session },
    );

    if (sourceEntries.length > 0) {
      await RosterEntryModel.insertMany(
        sourceEntries.map((e) => ({
          organizationId: source.organizationId ?? null,
          rosterId: cloned._id,
          employeeId: e.employeeId,
          podId: e.podId,
          date: e.date,
          status: e.status,
          offReason: e.offReason ?? null,
          allocations: e.allocations.map((a) => ({
            ...a,
            source: 'clone' as const,
          })),
          source: 'clone' as const,
          locked: e.locked,
          note: e.note ?? null,
        })),
        { session },
      );
    }

    const { engineInput, masterDataRevision } = await loadEngineInputForMonth(source.month, session, {
      organizationId: source.organizationId ?? null,
    });
    const engineEntries: EngineRosterEntry[] = sourceEntries.map((e) => ({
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
        source: 'clone',
      })),
      source: 'clone',
      locked: e.locked,
      note: e.note ?? null,
    }));

    await persistValidationResultForRoster(
      cloned._id,
      engineInput,
      masterDataRevision,
      engineEntries,
      session,
    );

    await recordAuditEvent(
      {
        actor,
        action: 'CLONE',
        entityType: 'roster',
        entityId: cloned._id.toString(),
        requestId,
        summary: `Cloned roster ${source.month} v${source.version} -> v${version}`,
        metadata: { sourceRosterId: source._id.toString(), newVersion: version },
      },
      session,
    );

    return RosterModel.findById(cloned._id, null, { session }).lean();
  });
}

export async function publishRoster(
  rosterId: string,
  input: { expectedRevision: number; notes?: string },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const roster = await RosterModel.findById(rosterId, null, { session });
    if (!roster) throw new AppError('NOT_FOUND', 'Roster not found');
    assertSameOrg(actor, roster.organizationId);
    if (roster.status === 'published') {
      throw new AppError('ROSTER_PUBLISHED', 'Roster is already published');
    }
    if (roster.revision !== input.expectedRevision) {
      throw new AppError('REVISION_MISMATCH', 'Roster revision mismatch');
    }
    if (roster.status !== 'validated') {
      throw new AppError(
        'STALE_VALIDATION',
        `Roster must be in validated status before publishing (current status: ${roster.status})`,
      );
    }

    const [settings, { engineInput }, entryDocs] = await Promise.all([
      getOrCreateSettings(session, roster.organizationId ?? null),
      loadEngineInputForMonth(roster.month, session, { organizationId: roster.organizationId ?? null }),
      RosterEntryModel.find({ rosterId: roster._id }, null, { session }).lean(),
    ]);

    if (roster.masterDataRevision !== settings.masterDataRevision || roster.stale) {
      throw new AppError(
        'STALE_VALIDATION',
        'Roster validation is stale relative to current master data; revalidate before publishing',
      );
    }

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

    const check = validateRoster(engineInput, entries);

    if (check.inputHash !== roster.inputHash || check.contentHash !== roster.contentHash) {
      throw new AppError(
        'STALE_VALIDATION',
        'Roster input or content hash mismatch; revalidate before publishing',
      );
    }

    const openBlocking = await ConflictModel.countDocuments({
      rosterId: roster._id,
      status: 'open',
      severity: 'blocking',
    }).session(session);

    if (!check.valid || check.blockingConflictCount > 0 || openBlocking > 0) {
      throw new AppError(
        'BLOCKING_CONFLICTS',
        'Cannot publish roster while blocking conflicts or hard constraint violations remain',
        check.conflicts
          .filter((c) => c.severity === 'blocking')
          .slice(0, 10)
          .map((c) => ({ field: c.date, message: c.explanation, code: c.type })),
      );
    }

    // Supersede any previously published roster for this month in the same organization
    const rosterScope = orgFilter({ organizationId: roster.organizationId ? roster.organizationId.toString() : null });
    await RosterModel.updateMany(
      { ...rosterScope, month: roster.month, status: 'published', _id: { $ne: roster._id } },
      { $set: { status: 'superseded' } },
      { session },
    );

    const published = await RosterModel.findOneAndUpdate(
      { _id: roster._id, revision: input.expectedRevision, status: 'validated' },
      {
        $set: {
          status: 'published',
          publishedBy: new Types.ObjectId(actor.id),
          publishedAt: new Date(),
          ...(input.notes ? { notes: input.notes } : {}),
        },
        $inc: { revision: 1 },
      },
      { new: true, session },
    ).lean();

    if (!published) {
      throw new AppError('REVISION_MISMATCH', 'Concurrent modification prevented publish');
    }

    await recordAuditEvent(
      {
        actor,
        action: 'PUBLISH',
        entityType: 'roster',
        entityId: roster._id.toString(),
        requestId,
        summary: `Published roster ${roster.month} v${roster.version}`,
        metadata: { month: roster.month, version: roster.version, contentHash: roster.contentHash },
      },
      session,
    );

    return published;
  });
}

export async function archiveRoster(
  rosterId: string,
  input: { expectedRevision: number; reason?: string },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const roster = await RosterModel.findById(rosterId, null, { session });
    if (!roster) throw new AppError('NOT_FOUND', 'Roster not found');
    assertSameOrg(actor, roster.organizationId);
    if (roster.status === 'published') {
      throw new AppError('ROSTER_PUBLISHED', 'Active published roster cannot be archived directly; publish a replacement or clone it');
    }
    if (roster.revision !== input.expectedRevision) {
      throw new AppError('REVISION_MISMATCH', 'Roster revision mismatch');
    }

    roster.status = 'archived';
    roster.archivedAt = new Date();
    roster.revision += 1;
    if (input.reason) roster.notes = input.reason;
    await roster.save({ session });

    await recordAuditEvent(
      {
        actor,
        action: 'ARCHIVE',
        entityType: 'roster',
        entityId: roster._id.toString(),
        requestId,
        summary: `Archived roster ${roster.month} v${roster.version}`,
      },
      session,
    );

    return roster.toObject();
  });
}

export async function deleteDraftRoster(
  rosterId: string,
  expectedRevision: number,
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const roster = await RosterModel.findById(rosterId, null, { session });
    if (!roster) throw new AppError('NOT_FOUND', 'Roster not found');
    assertSameOrg(actor, roster.organizationId);
    if (roster.status !== 'draft') {
      throw new AppError('BUSINESS_RULE', 'Only draft rosters can be deleted');
    }
    if (roster.revision !== expectedRevision) {
      throw new AppError('REVISION_MISMATCH', 'Roster revision mismatch');
    }

    await RosterEntryModel.deleteMany({ rosterId: roster._id }, { session });
    await ConflictModel.deleteMany({ rosterId: roster._id }, { session });
    await RosterModel.deleteOne({ _id: roster._id }, { session });

    await recordAuditEvent(
      {
        actor,
        action: 'DELETE_DRAFT',
        entityType: 'roster',
        entityId: roster._id.toString(),
        requestId,
        summary: `Deleted draft roster ${roster.month} v${roster.version}`,
      },
      session,
    );

    return { deleted: true, id: rosterId };
  });
}

// --- Five Roster Views & Coverage / Diff ---

export async function getRosterViewsData(
  rosterId: string,
  filters: {
    dateFrom?: string;
    dateTo?: string;
    podId?: string;
    brandId?: string;
    processId?: string;
    brandProcessId?: string;
    employeeId?: string;
  },
  actor: AuthUser,
) {
  const roster = await RosterModel.findById(rosterId).lean();
  if (!roster) throw new AppError('NOT_FOUND', 'Roster not found');
  assertSameOrg(actor, roster.organizationId);

  // RBAC scoping for pod_lead and employee
  const effectiveFilters = { ...filters };
  if (actor.role === 'pod_lead') {
    effectiveFilters.podId = actor.podId ?? new Types.ObjectId().toString();
  } else if (actor.role === 'employee') {
    effectiveFilters.employeeId = actor.employeeId ?? new Types.ObjectId().toString();
  }

  const entryQuery: Record<string, unknown> = { rosterId: roster._id };
  if (effectiveFilters.podId) entryQuery.podId = new Types.ObjectId(effectiveFilters.podId);
  if (effectiveFilters.employeeId) entryQuery.employeeId = new Types.ObjectId(effectiveFilters.employeeId);
  if (effectiveFilters.dateFrom || effectiveFilters.dateTo) {
    entryQuery.date = {
      ...(effectiveFilters.dateFrom ? { $gte: effectiveFilters.dateFrom } : {}),
      ...(effectiveFilters.dateTo ? { $lte: effectiveFilters.dateTo } : {}),
    };
  }

  const scope = orgFilter({ organizationId: roster.organizationId ? roster.organizationId.toString() : null });
  const [{ engineInput }, entryDocs, pods, employees, brands, processes, brandProcesses] = await Promise.all([
    loadEngineInputForMonth(roster.month, undefined, { organizationId: roster.organizationId ?? null }),
    RosterEntryModel.find(entryQuery).sort({ date: 1, employeeId: 1 }).lean(),
    PodModel.find(scope).lean(),
    EmployeeModel.find(scope).lean(),
    BrandModel.find(scope).lean(),
    ProcessModel.find(scope).lean(),
    BrandProcessModel.find(scope).lean(),
  ]);

  const allEntries = await loadEntries(roster._id);
  const validation = validateRoster(engineInput, allEntries);

  return {
    roster: roster as RosterDoc,
    dates: getMonthDates(roster.month).filter(
      (d) =>
        (!effectiveFilters.dateFrom || d >= effectiveFilters.dateFrom) &&
        (!effectiveFilters.dateTo || d <= effectiveFilters.dateTo),
    ),
    entries: entryDocs,
    coverage: validation.coverage,
    pods,
    employees,
    brands,
    processes,
    brandProcesses,
    effectiveFilters,
  };
}

export async function diffRosters(rosterIdA: string, rosterIdB: string, actor?: AuthUser) {
  const [rosterA, rosterB] = await Promise.all([
    RosterModel.findById(rosterIdA).lean(),
    RosterModel.findById(rosterIdB).lean(),
  ]);
  if (!rosterA || !rosterB) throw new AppError('NOT_FOUND', 'One or both rosters not found');
  if (actor) {
    assertSameOrg(actor, rosterA.organizationId);
    assertSameOrg(actor, rosterB.organizationId);
  }

  const [entriesA, entriesB] = await Promise.all([
    RosterEntryModel.find({ rosterId: rosterA._id }).lean(),
    RosterEntryModel.find({ rosterId: rosterB._id }).lean(),
  ]);

  const mapA = new Map(entriesA.map((e) => [`${e.date}:${e.employeeId.toString()}`, e]));
  const mapB = new Map(entriesB.map((e) => [`${e.date}:${e.employeeId.toString()}`, e]));
  const allKeys = new Set([...mapA.keys(), ...mapB.keys()]);

  const changes: Array<{
    date: string;
    employeeId: string;
    before: unknown;
    after: unknown;
  }> = [];

  for (const key of [...allKeys].sort()) {
    const a = mapA.get(key);
    const b = mapB.get(key);
    const sigA = a
      ? JSON.stringify({
          status: a.status,
          offReason: a.offReason ?? null,
          allocations: a.allocations.map((x) => x.brandProcessId.toString()).sort(),
        })
      : null;
    const sigB = b
      ? JSON.stringify({
          status: b.status,
          offReason: b.offReason ?? null,
          allocations: b.allocations.map((x) => x.brandProcessId.toString()).sort(),
        })
      : null;

    if (sigA !== sigB) {
      const [date, employeeId] = key.split(':');
      changes.push({
        date,
        employeeId,
        before: a ? { status: a.status, offReason: a.offReason, allocations: a.allocations } : null,
        after: b ? { status: b.status, offReason: b.offReason, allocations: b.allocations } : null,
      });
    }
  }

  return {
    baseRoster: { id: rosterA._id.toString(), month: rosterA.month, version: rosterA.version, status: rosterA.status },
    targetRoster: { id: rosterB._id.toString(), month: rosterB.month, version: rosterB.version, status: rosterB.status },
    totalChangedEntries: changes.length,
    changes,
  };
}
