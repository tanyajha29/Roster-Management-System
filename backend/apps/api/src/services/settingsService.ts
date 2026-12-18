import { AppError, UpdateSettingsRequest } from '@datastraw/contracts';
import mongoose, { Types } from 'mongoose';
import { withTransaction } from '../config/db';
import { getEnv } from '../config/env';
import { AuthUser, orgFilter, orgObjectId } from '../middleware/auth';
import { SettingsDoc, SettingsModel } from '../models';
import { recordAuditEvent } from './auditService';

function settingsFilter(organizationId?: string | Types.ObjectId | null): Record<string, unknown> {
  return {
    key: 'company',
    ...orgFilter({ organizationId: organizationId ? organizationId.toString() : null }),
  };
}

export async function getOrCreateSettings(
  session?: mongoose.ClientSession,
  organizationId?: string | Types.ObjectId | null,
): Promise<SettingsDoc> {
  const env = getEnv();
  const orgIdObj = organizationId ? new Types.ObjectId(organizationId.toString()) : null;
  const doc = await SettingsModel.findOneAndUpdate(
    settingsFilter(organizationId),
    {
      $setOnInsert: {
        organizationId: orgIdObj,
        key: 'company',
        timezone: env.COMPANY_TIMEZONE,
        weekStartsOn: 0,
        offsPerWeek: 1,
        quotaCountsHoliday: false,
        maxConsecutiveWorkDays: 6,
        maxAssignmentsPerEmployeePerDay: 3,
        searchBudgetNodes: 20000,
        defaultMinStaff: 1,
        masterDataRevision: 1,
        revision: 1,
      },
    },
    { upsert: true, new: true, session },
  ).lean();

  if (!doc) {
    throw new AppError('INTERNAL', 'Failed to initialize company settings');
  }
  return doc as unknown as SettingsDoc;
}

export async function bumpMasterDataRevision(
  session: mongoose.ClientSession,
  organizationId?: string | Types.ObjectId | null,
): Promise<number> {
  const updated = await SettingsModel.findOneAndUpdate(
    settingsFilter(organizationId),
    { $inc: { masterDataRevision: 1 } },
    { new: true, session },
  ).lean();
  if (!updated) {
    const created = await getOrCreateSettings(session, organizationId);
    return created.masterDataRevision;
  }
  return updated.masterDataRevision;
}

export async function allocateMonthlyRosterVersion(
  month: string,
  session: mongoose.ClientSession,
  organizationId?: string | Types.ObjectId | null,
): Promise<number> {
  await getOrCreateSettings(session, organizationId);
  const counterPath = `monthlyVersionCounters.${month}`;
  const updated = await SettingsModel.findOneAndUpdate(
    settingsFilter(organizationId),
    { $inc: { [counterPath]: 1 } },
    { new: true, session },
  ).lean();
  if (!updated) {
    throw new AppError('INTERNAL', 'Failed to allocate monthly roster version');
  }
  const counters = updated.monthlyVersionCounters as unknown as Record<string, number> | Map<string, number>;
  if (counters instanceof Map) {
    return counters.get(month) ?? 1;
  }
  return counters[month] ?? 1;
}

export async function updateSettings(
  input: UpdateSettingsRequest,
  actor: AuthUser,
  requestId: string,
): Promise<SettingsDoc> {
  return withTransaction(async (session) => {
    const orgId = orgObjectId(actor);
    const current = await getOrCreateSettings(session, orgId);
    if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) {
      throw new AppError('REVISION_MISMATCH', 'Settings revision mismatch', [
        { field: 'expectedRevision', message: `Expected ${input.expectedRevision}, current ${current.revision}` },
      ]);
    }

    const { expectedRevision: _exp, ...fields } = input;
    const updated = await SettingsModel.findOneAndUpdate(
      { _id: current._id, revision: current.revision },
      {
        $set: fields,
        $inc: { revision: 1, masterDataRevision: 1 },
      },
      { new: true, session },
    ).lean();

    if (!updated) {
      throw new AppError('REVISION_MISMATCH', 'Concurrent settings update detected');
    }

    await recordAuditEvent(
      {
        organizationId: orgId,
        actor,
        action: 'UPDATE',
        entityType: 'settings',
        entityId: updated._id.toString(),
        requestId,
        summary: 'Updated company scheduling settings',
        metadata: { updatedFields: Object.keys(fields), masterDataRevision: updated.masterDataRevision },
      },
      session,
    );

    return updated as unknown as SettingsDoc;
  });
}
