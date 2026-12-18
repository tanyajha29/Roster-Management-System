import { ActionPreviewDto, AppError } from '@datastraw/contracts';
import { EngineRosterEntry, previewAction } from '@datastraw/scheduling-engine';
import { Types } from 'mongoose';
import { withTransaction } from '../config/db';
import { AuthUser, assertSameOrg } from '../middleware/auth';
import {
  AssignmentModel,
  BrandProcessModel,
  ConflictModel,
  LeaveModel,
  RosterEntryModel,
  RosterModel,
  WorkingRuleModel,
} from '../models';
import { recordAuditEvent } from './auditService';
import { handleMasterDataChangeImpact, loadEngineInputForMonth, persistValidationResultForRoster } from './impactService';
import { buildWorkingRuleScopeKey } from './rulesService';
import { bumpMasterDataRevision } from './settingsService';

async function loadRosterEntriesForEngine(
  rosterId: Types.ObjectId,
): Promise<EngineRosterEntry[]> {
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

export async function resolveConflict(
  conflictId: string,
  input: { status: 'resolved' | 'acknowledged'; resolutionNote?: string },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const conflict = await ConflictModel.findById(conflictId, null, { session });
    if (!conflict) throw new AppError('NOT_FOUND', 'Conflict not found');
    assertSameOrg(actor, conflict.organizationId ?? null);

    if (conflict.severity === 'blocking' && input.status === 'acknowledged') {
      throw new AppError(
        'BUSINESS_RULE',
        'Blocking conflicts cannot be merely acknowledged; resolve the underlying schedule or master data',
      );
    }

    conflict.status = input.status;
    conflict.resolutionNote = input.resolutionNote ?? null;
    conflict.resolvedBy = new Types.ObjectId(actor.id);
    conflict.resolvedAt = new Date();
    await conflict.save({ session });

    const roster = await RosterModel.findById(conflict.rosterId, null, { session });
    if (roster) {
      const [openBlocking, openWarnings] = await Promise.all([
        ConflictModel.countDocuments({ rosterId: roster._id, status: 'open', severity: 'blocking' }).session(session),
        ConflictModel.countDocuments({ rosterId: roster._id, status: 'open', severity: 'warning' }).session(session),
      ]);
      roster.blockingConflictCount = openBlocking;
      roster.warningCount = openWarnings;
      await roster.save({ session });
    }

    await recordAuditEvent(
      {
        actor,
        action: 'CONFLICT_RESOLVE',
        entityType: 'conflict',
        entityId: conflict._id.toString(),
        requestId,
        summary: `Marked conflict ${conflict._id.toString()} as ${input.status}`,
      },
      session,
    );

    return conflict.toObject();
  });
}

export async function previewSuggestedAction(
  rosterId: string,
  input: {
    expectedRevision: number;
    actionType:
      | 'RECALL_FROM_OFF'
      | 'ASSIGN_BACKUP'
      | 'ADD_ASSIGNMENT'
      | 'CANCEL_OR_SHIFT_LEAVE'
      | 'REDUCE_MIN_STAFF'
      | 'CLOSE_DAY';
    params: Record<string, unknown>;
  },
  actor?: AuthUser,
): Promise<ActionPreviewDto> {
  const roster = await RosterModel.findById(rosterId).lean();
  if (!roster) throw new AppError('NOT_FOUND', 'Roster not found');
  if (actor) assertSameOrg(actor, roster.organizationId ?? null);
  if (roster.revision !== input.expectedRevision) {
    throw new AppError('REVISION_MISMATCH', 'Roster revision mismatch');
  }

  const [{ engineInput }, entries] = await Promise.all([
    loadEngineInputForMonth(roster.month, undefined, { organizationId: roster.organizationId ?? null }),
    loadRosterEntriesForEngine(roster._id),
  ]);

  return previewAction(engineInput, entries, {
    actionType: input.actionType,
    params: { ...input.params, rosterId },
  });
}

export async function applySuggestedAction(
  rosterId: string,
  input: {
    expectedRevision: number;
    actionType:
      | 'RECALL_FROM_OFF'
      | 'ASSIGN_BACKUP'
      | 'ADD_ASSIGNMENT'
      | 'CANCEL_OR_SHIFT_LEAVE'
      | 'REDUCE_MIN_STAFF'
      | 'CLOSE_DAY';
    params: Record<string, unknown>;
    confirmed: true;
  },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const roster = await RosterModel.findById(rosterId, null, { session });
    if (!roster) throw new AppError('NOT_FOUND', 'Roster not found');
    assertSameOrg(actor, roster.organizationId ?? null);
    if (roster.status === 'published') {
      throw new AppError('ROSTER_PUBLISHED', 'Published rosters cannot be modified');
    }
    if (roster.revision !== input.expectedRevision) {
      throw new AppError('REVISION_MISMATCH', 'Roster revision mismatch');
    }

    const date = String(input.params.date ?? '');
    const brandProcessId = input.params.brandProcessId ? String(input.params.brandProcessId) : '';
    const employeeId = input.params.employeeId ? String(input.params.employeeId) : '';

    if (input.actionType === 'RECALL_FROM_OFF' || input.actionType === 'ASSIGN_BACKUP') {
      const asg = await AssignmentModel.findOne(
        {
          employeeId: new Types.ObjectId(employeeId),
          brandProcessId: new Types.ObjectId(brandProcessId),
          status: 'active',
        },
        null,
        { session },
      ).lean();
      if (!asg) {
        throw new AppError('BUSINESS_RULE', 'No active assignment exists for employee and brand-process');
      }

      const entry = await RosterEntryModel.findOne(
        { rosterId: roster._id, employeeId: new Types.ObjectId(employeeId), date },
        null,
        { session },
      );
      if (!entry) throw new AppError('NOT_FOUND', 'Roster entry not found');

      entry.status = 'WORK';
      entry.offReason = null;
      entry.source = 'manual';
      entry.locked = true;
      entry.editedBy = new Types.ObjectId(actor.id);
      entry.editedAt = new Date();
      if (!entry.allocations.some((a) => a.brandProcessId.toString() === brandProcessId)) {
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
      await entry.save({ session });

      roster.revision += 1;
      if (roster.status === 'validated') roster.status = 'draft';
      await roster.save({ session });

      const { engineInput, masterDataRevision } = await loadEngineInputForMonth(roster.month, session, {
        organizationId: roster.organizationId ?? null,
      });
      const entryDocs = await RosterEntryModel.find({ rosterId: roster._id }, null, { session }).lean();
      const engineEntries: EngineRosterEntry[] = entryDocs.map((e) => ({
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
        engineEntries,
        session,
      );
    } else if (input.actionType === 'ADD_ASSIGNMENT') {
      const bp = await BrandProcessModel.findById(brandProcessId, null, { session }).lean();
      if (!bp) throw new AppError('NOT_FOUND', 'Brand-process not found');
      assertSameOrg(actor, bp.organizationId ?? null);
      if (!employeeId) throw new AppError('VALIDATION_ERROR', 'employeeId is required for ADD_ASSIGNMENT');
      await AssignmentModel.create(
        [
          {
            organizationId: roster.organizationId ?? null,
            employeeId: new Types.ObjectId(employeeId),
            brandProcessId: bp._id,
            brandId: bp.brandId,
            processId: bp.processId,
            role: 'backup',
            priority: 50,
            exclusive: false,
            effectiveFrom: date || `${roster.month}-01`,
            status: 'active',
          },
        ],
        { session },
      );
      const rev = await bumpMasterDataRevision(session, roster.organizationId ?? null);
      await handleMasterDataChangeImpact({
        organizationId: roster.organizationId ?? null,
        affectedEmployeeIds: [employeeId],
        affectedBrandProcessIds: [brandProcessId],
        affectedDates: date ? [date] : [],
        reason: `ACTION_ADD_ASSIGNMENT:${brandProcessId}`,
        masterDataRevision: rev,
        session,
      });
    } else if (input.actionType === 'CANCEL_OR_SHIFT_LEAVE') {
      await LeaveModel.updateMany(
        {
          organizationId: roster.organizationId ?? null,
          employeeId: new Types.ObjectId(employeeId),
          startDate: { $lte: date },
          endDate: { $gte: date },
          status: 'approved',
        },
        { $set: { status: 'cancelled', decidedBy: new Types.ObjectId(actor.id), decidedAt: new Date() } },
        { session },
      );
      const rev = await bumpMasterDataRevision(session, roster.organizationId ?? null);
      await handleMasterDataChangeImpact({
        organizationId: roster.organizationId ?? null,
        affectedEmployeeIds: [employeeId],
        affectedDates: [date],
        reason: `ACTION_CANCEL_LEAVE:${employeeId}:${date}`,
        masterDataRevision: rev,
        session,
      });
    } else if (input.actionType === 'REDUCE_MIN_STAFF' || input.actionType === 'CLOSE_DAY') {
      const bp = await BrandProcessModel.findById(brandProcessId, null, { session }).lean();
      if (!bp) throw new AppError('NOT_FOUND', 'Brand-process not found');
      assertSameOrg(actor, bp.organizationId ?? null);
      const scopeKey = buildWorkingRuleScopeKey('brand_process', bp.brandId.toString(), brandProcessId);
      const existingRule = await WorkingRuleModel.findOne(
        { organizationId: roster.organizationId ?? null, scopeKey, status: 'active' },
        null,
        { session },
      ).sort({ effectiveFrom: -1, priority: -1 });

      const exception = {
        date,
        isOpen: input.actionType === 'REDUCE_MIN_STAFF',
        minStaff: input.actionType === 'REDUCE_MIN_STAFF' ? Number(input.params.minStaff ?? 1) : 0,
        reason: `Applied via conflict suggestion (${input.actionType})`,
      };

      if (existingRule) {
        existingRule.dateExceptions = existingRule.dateExceptions.filter((ex) => ex.date !== date);
        existingRule.dateExceptions.push(exception);
        await existingRule.save({ session });
      } else {
        await WorkingRuleModel.create(
          [
            {
              organizationId: roster.organizationId ?? null,
              scope: 'brand_process',
              scopeKey,
              brandId: bp.brandId,
              brandProcessId: bp._id,
              name: `Exception Rule ${bp.code}`,
              rulePreset: 'SUNDAY_HOLIDAY_OFF',
              operatingWeekdays: [1, 2, 3, 4, 5, 6],
              minStaff: bp.defaultMinStaff,
              dateExceptions: [exception],
              effectiveFrom: `${roster.month}-01`,
              priority: 200,
              status: 'active',
            },
          ],
          { session },
        );
      }

      const rev = await bumpMasterDataRevision(session, roster.organizationId ?? null);
      await handleMasterDataChangeImpact({
        organizationId: roster.organizationId ?? null,
        affectedBrandProcessIds: [brandProcessId],
        affectedDates: [date],
        reason: `ACTION_${input.actionType}:${brandProcessId}:${date}`,
        masterDataRevision: rev,
        session,
      });
    }

    await recordAuditEvent(
      {
        actor,
        action: 'ACTION_APPLY',
        entityType: 'roster',
        entityId: roster._id.toString(),
        requestId,
        summary: `Applied suggested action ${input.actionType}`,
        metadata: { params: input.params },
      },
      session,
    );

    return RosterModel.findById(roster._id, null, { session }).lean();
  });
}
