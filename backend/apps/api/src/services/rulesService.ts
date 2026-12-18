import { AppError } from '@datastraw/contracts';
import { Types } from 'mongoose';
import { withTransaction } from '../config/db';
import { AuthUser, assertSameOrg, orgObjectId } from '../middleware/auth';
import {
  AvailabilityModel,
  BrandModel,
  BrandProcessModel,
  EmployeeModel,
  HolidayModel,
  LeaveModel,
  WorkingRuleModel,
} from '../models';
import { recordAuditEvent } from './auditService';
import { handleMasterDataChangeImpact } from './impactService';
import { bumpMasterDataRevision } from './settingsService';

function enumerateDateRange(startDate: string, endDate: string): string[] {
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const start = Date.UTC(sy, sm - 1, sd);
  const end = Date.UTC(ey, em - 1, ed);
  const dates: string[] = [];
  for (let t = start; t <= end && dates.length < 366; t += 86_400_000) {
    const dt = new Date(t);
    dates.push(
      `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`,
    );
  }
  return dates;
}

export function buildWorkingRuleScopeKey(
  scope: 'company' | 'brand' | 'brand_process',
  brandId?: string | null,
  brandProcessId?: string | null,
): string {
  if (scope === 'company') return 'company';
  if (scope === 'brand') return `brand:${brandId}`;
  return `brand_process:${brandProcessId}`;
}

export function buildHolidayScopeKey(
  scope: 'company' | 'brand' | 'region',
  brandId?: string | null,
  region?: string | null,
): string {
  if (scope === 'company') return 'company';
  if (scope === 'brand') return `brand:${brandId}`;
  return `region:${region}`;
}

export async function createWorkingRule(
  input: {
    scope: 'company' | 'brand' | 'brand_process';
    brandId?: string | null;
    brandProcessId?: string | null;
    name: string;
    rulePreset: 'ALL_365' | 'HOLIDAY_OFF' | 'SUNDAY_HOLIDAY_OFF';
    operatingWeekdays: number[];
    minStaff: number;
    weekdayStaffing?: Record<string, number>;
    dateExceptions: Array<{ date: string; isOpen: boolean; minStaff?: number | null; reason?: string }>;
    effectiveFrom: string;
    effectiveTo?: string | null;
    priority: number;
    status: 'active' | 'inactive';
  },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    let resolvedBrandId = input.brandId ? new Types.ObjectId(input.brandId) : null;
    let resolvedBpId = input.brandProcessId ? new Types.ObjectId(input.brandProcessId) : null;

    if (input.scope === 'brand' && resolvedBrandId) {
      const brand = await BrandModel.findById(resolvedBrandId, null, { session }).lean();
      if (!brand) throw new AppError('NOT_FOUND', 'Referenced brand not found');
      assertSameOrg(actor, brand.organizationId);
    }
    if (input.scope === 'brand_process' && resolvedBpId) {
      const bp = await BrandProcessModel.findById(resolvedBpId, null, { session }).lean();
      if (!bp) throw new AppError('NOT_FOUND', 'Referenced brand-process not found');
      assertSameOrg(actor, bp.organizationId);
      resolvedBrandId = bp.brandId;
    }

    const scopeKey = buildWorkingRuleScopeKey(input.scope, input.brandId, input.brandProcessId);
    const orgId = orgObjectId(actor);

    const [rule] = await WorkingRuleModel.create(
      [
        {
          organizationId: orgId,
          scope: input.scope,
          scopeKey,
          brandId: resolvedBrandId,
          brandProcessId: resolvedBpId,
          name: input.name,
          rulePreset: input.rulePreset,
          operatingWeekdays: input.operatingWeekdays,
          minStaff: input.minStaff,
          weekdayStaffing: input.weekdayStaffing ?? {},
          dateExceptions: input.dateExceptions ?? [],
          effectiveFrom: input.effectiveFrom,
          effectiveTo: input.effectiveTo ?? null,
          priority: input.priority,
          status: input.status,
        },
      ],
      { session },
    );

    const rev = await bumpMasterDataRevision(session, orgId);
    const impact = await handleMasterDataChangeImpact({
      organizationId: orgId,
      affectedBrandProcessIds: resolvedBpId ? [resolvedBpId.toString()] : [],
      affectedDates: (input.dateExceptions ?? []).map((e) => e.date),
      reason: `WORKING_RULE_CREATED:${rule.name}`,
      masterDataRevision: rev,
      session,
    });

    await recordAuditEvent(
      {
        actor,
        action: 'CREATE',
        entityType: 'workingRule',
        entityId: rule._id.toString(),
        requestId,
        summary: `Created working rule ${rule.name} (${rule.scopeKey})`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );

    return { rule: rule.toObject(), impact };
  });
}

export async function updateWorkingRule(
  id: string,
  input: Record<string, unknown>,
  actor: AuthUser,
  requestId: string,
  isDeactivate = false,
) {
  return withTransaction(async (session) => {
    const rule = await WorkingRuleModel.findById(id, null, { session });
    if (!rule) throw new AppError('NOT_FOUND', 'Working rule not found');
    assertSameOrg(actor, rule.organizationId);

    const nextFrom = (input.effectiveFrom as string | undefined) ?? rule.effectiveFrom;
    const nextTo = input.effectiveTo !== undefined ? (input.effectiveTo as string | null) : rule.effectiveTo;
    if (nextTo && nextTo < nextFrom) {
      throw new AppError('VALIDATION_ERROR', 'effectiveTo must be on or after effectiveFrom');
    }

    Object.assign(rule, input);
    if (isDeactivate) rule.status = 'inactive';
    await rule.save({ session });

    const rev = await bumpMasterDataRevision(session, rule.organizationId ?? null);
    const impact = await handleMasterDataChangeImpact({
      organizationId: rule.organizationId ?? null,
      affectedBrandProcessIds: rule.brandProcessId ? [rule.brandProcessId.toString()] : [],
      reason: isDeactivate ? `WORKING_RULE_DEACTIVATED:${rule.name}` : `WORKING_RULE_UPDATED:${rule.name}`,
      masterDataRevision: rev,
      session,
    });

    await recordAuditEvent(
      {
        actor,
        action: isDeactivate ? 'DEACTIVATE' : 'UPDATE',
        entityType: 'workingRule',
        entityId: rule._id.toString(),
        requestId,
        summary: `${isDeactivate ? 'Deactivated' : 'Updated'} working rule ${rule.name}`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );

    return { rule: rule.toObject(), impact };
  });
}

export async function createAvailability(
  input: {
    employeeId: string;
    fixedWeeklyOffs: number[];
    preferredWeeklyOffs: number[];
    unavailableDates: string[];
    effectiveFrom: string;
    effectiveTo?: string | null;
    status: 'pending' | 'approved' | 'rejected' | 'cancelled';
    notes?: string;
  },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const emp = await EmployeeModel.findById(input.employeeId, null, { session }).lean();
    if (!emp) throw new AppError('NOT_FOUND', 'Employee not found');
    assertSameOrg(actor, emp.organizationId);

    const orgId = emp.organizationId ?? orgObjectId(actor);
    const [av] = await AvailabilityModel.create(
      [
        {
          organizationId: orgId,
          employeeId: emp._id,
          fixedWeeklyOffs: input.fixedWeeklyOffs,
          preferredWeeklyOffs: input.preferredWeeklyOffs,
          unavailableDates: input.unavailableDates,
          effectiveFrom: input.effectiveFrom,
          effectiveTo: input.effectiveTo ?? null,
          status: input.status,
          notes: input.notes ?? null,
          decidedBy: input.status !== 'pending' ? new Types.ObjectId(actor.id) : null,
          decidedAt: input.status !== 'pending' ? new Date() : null,
        },
      ],
      { session },
    );

    const rev = await bumpMasterDataRevision(session, orgId);
    const impact = await handleMasterDataChangeImpact({
      organizationId: orgId,
      affectedEmployeeIds: [emp._id.toString()],
      affectedDates: input.unavailableDates,
      reason: `AVAILABILITY_CREATED:${emp.employeeCode}`,
      masterDataRevision: rev,
      session,
    });

    await recordAuditEvent(
      {
        actor,
        action: 'CREATE',
        entityType: 'availability',
        entityId: av._id.toString(),
        requestId,
        summary: `Created availability (${av.status}) for ${emp.employeeCode}`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );

    return { availability: av.toObject(), impact };
  });
}

export async function updateAvailability(
  id: string,
  input: Record<string, unknown>,
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const av = await AvailabilityModel.findById(id, null, { session });
    if (!av) throw new AppError('NOT_FOUND', 'Availability record not found');
    assertSameOrg(actor, av.organizationId);

    Object.assign(av, input);
    if (input.status && input.status !== 'pending') {
      av.decidedBy = new Types.ObjectId(actor.id);
      av.decidedAt = new Date();
    }
    await av.save({ session });

    const rev = await bumpMasterDataRevision(session, av.organizationId ?? null);
    const impact = await handleMasterDataChangeImpact({
      organizationId: av.organizationId ?? null,
      affectedEmployeeIds: [av.employeeId.toString()],
      affectedDates: av.unavailableDates,
      reason: `AVAILABILITY_UPDATED:${av._id.toString()}`,
      masterDataRevision: rev,
      session,
    });

    await recordAuditEvent(
      {
        actor,
        action: 'UPDATE',
        entityType: 'availability',
        entityId: av._id.toString(),
        requestId,
        summary: `Updated availability ${av._id.toString()} (status=${av.status})`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );

    return { availability: av.toObject(), impact };
  });
}

export async function createLeave(
  input: {
    employeeId: string;
    leaveType: 'planned' | 'sick' | 'casual' | 'comp_off' | 'other';
    startDate: string;
    endDate: string;
    status: 'pending' | 'approved' | 'rejected' | 'cancelled';
    reason?: string;
  },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const emp = await EmployeeModel.findById(input.employeeId, null, { session }).lean();
    if (!emp) throw new AppError('NOT_FOUND', 'Employee not found');
    assertSameOrg(actor, emp.organizationId);

    const orgId = emp.organizationId ?? orgObjectId(actor);
    const [leave] = await LeaveModel.create(
      [
        {
          organizationId: orgId,
          employeeId: emp._id,
          leaveType: input.leaveType,
          startDate: input.startDate,
          endDate: input.endDate,
          status: input.status,
          reason: input.reason ?? null,
          decidedBy: input.status !== 'pending' ? new Types.ObjectId(actor.id) : null,
          decidedAt: input.status !== 'pending' ? new Date() : null,
        },
      ],
      { session },
    );

    const rev = await bumpMasterDataRevision(session, orgId);
    const impact = await handleMasterDataChangeImpact({
      organizationId: orgId,
      affectedEmployeeIds: [emp._id.toString()],
      affectedDates: enumerateDateRange(input.startDate, input.endDate),
      reason: `LEAVE_CREATED:${emp.employeeCode}:${leave.status}`,
      masterDataRevision: rev,
      session,
    });

    await recordAuditEvent(
      {
        actor,
        action: 'CREATE',
        entityType: 'leave',
        entityId: leave._id.toString(),
        requestId,
        summary: `Created ${leave.leaveType} leave (${leave.status}) for ${emp.employeeCode}`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );

    return { leave: leave.toObject(), impact };
  });
}

export async function updateLeave(
  id: string,
  input: Record<string, unknown>,
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const leave = await LeaveModel.findById(id, null, { session });
    if (!leave) throw new AppError('NOT_FOUND', 'Leave record not found');
    assertSameOrg(actor, leave.organizationId);

    const nextStart = (input.startDate as string | undefined) ?? leave.startDate;
    const nextEnd = (input.endDate as string | undefined) ?? leave.endDate;
    if (nextEnd < nextStart) {
      throw new AppError('VALIDATION_ERROR', 'endDate must be on or after startDate');
    }

    Object.assign(leave, input);
    if (input.status && input.status !== 'pending') {
      leave.decidedBy = new Types.ObjectId(actor.id);
      leave.decidedAt = new Date();
    }
    await leave.save({ session });

    const rev = await bumpMasterDataRevision(session, leave.organizationId ?? null);
    const impact = await handleMasterDataChangeImpact({
      organizationId: leave.organizationId ?? null,
      affectedEmployeeIds: [leave.employeeId.toString()],
      affectedDates: enumerateDateRange(leave.startDate, leave.endDate),
      reason: `LEAVE_UPDATED:${leave._id.toString()}:${leave.status}`,
      masterDataRevision: rev,
      session,
    });

    await recordAuditEvent(
      {
        actor,
        action: 'UPDATE',
        entityType: 'leave',
        entityId: leave._id.toString(),
        requestId,
        summary: `Updated leave ${leave._id.toString()} (status=${leave.status})`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );

    return { leave: leave.toObject(), impact };
  });
}

export async function createHoliday(
  input: {
    date: string;
    name: string;
    scope: 'company' | 'brand' | 'region';
    brandId?: string | null;
    region?: string | null;
    status: 'active' | 'inactive';
  },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    if (input.scope === 'brand' && input.brandId) {
      const b = await BrandModel.findById(input.brandId, null, { session }).lean();
      if (!b) throw new AppError('NOT_FOUND', 'Referenced brand not found');
      assertSameOrg(actor, b.organizationId);
    }
    const orgId = orgObjectId(actor);
    const scopeKey = buildHolidayScopeKey(input.scope, input.brandId, input.region);
    const [holiday] = await HolidayModel.create(
      [
        {
          organizationId: orgId,
          date: input.date,
          name: input.name,
          scope: input.scope,
          scopeKey,
          brandId: input.brandId ? new Types.ObjectId(input.brandId) : null,
          region: input.region ?? null,
          status: input.status,
        },
      ],
      { session },
    );

    const rev = await bumpMasterDataRevision(session, orgId);
    const impact = await handleMasterDataChangeImpact({
      organizationId: orgId,
      affectedDates: [holiday.date],
      reason: `HOLIDAY_CREATED:${holiday.date}:${holiday.name}`,
      masterDataRevision: rev,
      session,
    });

    await recordAuditEvent(
      {
        actor,
        action: 'CREATE',
        entityType: 'holiday',
        entityId: holiday._id.toString(),
        requestId,
        summary: `Created holiday ${holiday.name} on ${holiday.date}`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );

    return { holiday: holiday.toObject(), impact };
  });
}

export async function updateHoliday(
  id: string,
  input: { name?: string; status?: 'active' | 'inactive' },
  actor: AuthUser,
  requestId: string,
  isDeactivate = false,
) {
  return withTransaction(async (session) => {
    const holiday = await HolidayModel.findById(id, null, { session });
    if (!holiday) throw new AppError('NOT_FOUND', 'Holiday not found');
    assertSameOrg(actor, holiday.organizationId);

    if (input.name !== undefined) holiday.name = input.name;
    if (input.status !== undefined) holiday.status = input.status;
    if (isDeactivate) holiday.status = 'inactive';
    await holiday.save({ session });

    const rev = await bumpMasterDataRevision(session, holiday.organizationId ?? null);
    const impact = await handleMasterDataChangeImpact({
      organizationId: holiday.organizationId ?? null,
      affectedDates: [holiday.date],
      reason: `HOLIDAY_UPDATED:${holiday.date}`,
      masterDataRevision: rev,
      session,
    });

    await recordAuditEvent(
      {
        actor,
        action: isDeactivate ? 'DEACTIVATE' : 'UPDATE',
        entityType: 'holiday',
        entityId: holiday._id.toString(),
        requestId,
        summary: `${isDeactivate ? 'Deactivated' : 'Updated'} holiday ${holiday.name}`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );

    return { holiday: holiday.toObject(), impact };
  });
}
