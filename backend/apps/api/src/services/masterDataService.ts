import { AppError } from '@datastraw/contracts';
import mongoose, { Types } from 'mongoose';
import { withTransaction } from '../config/db';
import { AuthUser, assertSameOrg, orgFilter, orgObjectId } from '../middleware/auth';
import {
  AssignmentModel,
  BrandModel,
  BrandProcessModel,
  EmployeeModel,
  PodModel,
  ProcessModel,
} from '../models';
import { recordAuditEvent } from './auditService';
import { handleMasterDataChangeImpact } from './impactService';
import { bumpMasterDataRevision } from './settingsService';

export function rangesOverlap(
  aFrom: string,
  aTo: string | null | undefined,
  bFrom: string,
  bTo: string | null | undefined,
): boolean {
  const endA = aTo ?? '9999-12-31';
  const endB = bTo ?? '9999-12-31';
  return aFrom <= endB && bFrom <= endA;
}

export async function createPod(
  input: { code: string; name: string; description?: string; podLeadEmployeeId?: string | null },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const orgId = orgObjectId(actor);
    const [pod] = await PodModel.create(
      [
        {
          organizationId: orgId,
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          podLeadEmployeeId: null,
          status: 'active',
        },
      ],
      { session },
    );

    if (input.podLeadEmployeeId) {
      const lead = await EmployeeModel.findById(input.podLeadEmployeeId, null, { session }).lean();
      if (!lead || lead.status !== 'active' || lead.podId.toString() !== pod._id.toString()) {
        throw new AppError(
          'BUSINESS_RULE',
          'Pod lead must be an active employee belonging to the pod',
        );
      }
      assertSameOrg(actor, lead.organizationId);
      pod.podLeadEmployeeId = lead._id;
      await pod.save({ session });
    }

    const rev = await bumpMasterDataRevision(session, orgId);
    await recordAuditEvent(
      {
        actor,
        action: 'CREATE',
        entityType: 'pod',
        entityId: pod._id.toString(),
        requestId,
        summary: `Created pod ${pod.code}`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );
    return pod.toObject();
  });
}

export async function updatePod(
  podId: string,
  input: {
    name?: string;
    description?: string | null;
    podLeadEmployeeId?: string | null;
    status?: 'active' | 'inactive';
  },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const pod = await PodModel.findById(podId, null, { session });
    if (!pod) throw new AppError('NOT_FOUND', 'Pod not found');
    assertSameOrg(actor, pod.organizationId);

    if (input.podLeadEmployeeId !== undefined && input.podLeadEmployeeId !== null) {
      const lead = await EmployeeModel.findById(input.podLeadEmployeeId, null, { session }).lean();
      if (!lead || lead.status !== 'active' || lead.podId.toString() !== pod._id.toString()) {
        throw new AppError(
          'BUSINESS_RULE',
          'Pod lead must be an active employee belonging to this pod',
        );
      }
      assertSameOrg(actor, lead.organizationId);
      pod.podLeadEmployeeId = lead._id;
    } else if (input.podLeadEmployeeId === null) {
      pod.podLeadEmployeeId = null;
    }

    if (input.name !== undefined) pod.name = input.name;
    if (input.description !== undefined) pod.description = input.description;
    if (input.status !== undefined) pod.status = input.status;

    await pod.save({ session });
    const rev = await bumpMasterDataRevision(session, pod.organizationId ?? null);
    await recordAuditEvent(
      {
        actor,
        action: input.status === 'inactive' ? 'DEACTIVATE' : 'UPDATE',
        entityType: 'pod',
        entityId: pod._id.toString(),
        requestId,
        summary: `Updated pod ${pod.code}`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );
    return pod.toObject();
  });
}

export async function assignEmployeesToPod(
  podId: string,
  employeeIds: string[],
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const pod = await PodModel.findById(podId, null, { session }).lean();
    if (!pod || pod.status !== 'active') {
      throw new AppError('NOT_FOUND', 'Active pod not found');
    }
    assertSameOrg(actor, pod.organizationId);

    const objIds = employeeIds.map((id) => new Types.ObjectId(id));
    const foundCount = await EmployeeModel.countDocuments({ _id: { $in: objIds }, ...orgFilter(actor) }).session(session);
    if (foundCount !== employeeIds.length) {
      throw new AppError('NOT_FOUND', 'One or more employees were not found in your organization');
    }

    await EmployeeModel.updateMany(
      { _id: { $in: objIds }, ...orgFilter(actor) },
      { $set: { podId: pod._id } },
      { session },
    );

    const rev = await bumpMasterDataRevision(session, pod.organizationId ?? null);
    await recordAuditEvent(
      {
        actor,
        action: 'UPDATE',
        entityType: 'pod',
        entityId: pod._id.toString(),
        requestId,
        summary: `Assigned ${employeeIds.length} employee(s) to pod ${pod.code}`,
        metadata: { employeeIds, masterDataRevision: rev },
      },
      session,
    );
    return { podId: pod._id.toString(), assignedCount: employeeIds.length };
  });
}

export async function createEmployee(
  input: {
    employeeCode: string;
    name: string;
    email: string;
    podId: string;
    region?: string;
    startDate: string;
    endDate?: string | null;
    skills?: string[];
    maxAssignmentsPerDay?: number | null;
    status?: 'active' | 'inactive';
  },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const pod = await PodModel.findById(input.podId, null, { session }).lean();
    if (!pod || pod.status !== 'active') {
      throw new AppError('BUSINESS_RULE', 'Referenced pod does not exist or is inactive');
    }
    assertSameOrg(actor, pod.organizationId);

    const orgId = orgObjectId(actor);
    const [employee] = await EmployeeModel.create(
      [
        {
          ...input,
          organizationId: orgId,
          podId: pod._id,
        },
      ],
      { session },
    );

    const rev = await bumpMasterDataRevision(session, orgId);
    const impact = await handleMasterDataChangeImpact({
      organizationId: orgId,
      affectedEmployeeIds: [employee._id.toString()],
      reason: `EMPLOYEE_CREATED:${employee.employeeCode}`,
      masterDataRevision: rev,
      session,
    });

    await recordAuditEvent(
      {
        actor,
        action: 'CREATE',
        entityType: 'employee',
        entityId: employee._id.toString(),
        requestId,
        summary: `Created employee ${employee.employeeCode}`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );
    return { employee: employee.toObject(), impact };
  });
}

export async function updateEmployee(
  id: string,
  input: Record<string, unknown>,
  actor: AuthUser,
  requestId: string,
  isDeactivate = false,
) {
  return withTransaction(async (session) => {
    const emp = await EmployeeModel.findById(id, null, { session });
    if (!emp) throw new AppError('NOT_FOUND', 'Employee not found');
    assertSameOrg(actor, emp.organizationId);

    if (input.podId) {
      const pod = await PodModel.findById(input.podId, null, { session }).lean();
      if (!pod || pod.status !== 'active') {
        throw new AppError('BUSINESS_RULE', 'Target pod does not exist or is inactive');
      }
      assertSameOrg(actor, pod.organizationId);
    }

    const nextStart = (input.startDate as string | undefined) ?? emp.startDate;
    const nextEnd = input.endDate !== undefined ? (input.endDate as string | null) : emp.endDate;
    if (nextEnd && nextEnd < nextStart) {
      throw new AppError('VALIDATION_ERROR', 'endDate must be on or after startDate');
    }

    Object.assign(emp, input);
    if (isDeactivate) emp.status = 'inactive';
    await emp.save({ session });

    // If deactivated or moved pod, clear podLeadEmployeeId if they led a different pod
    if (emp.status === 'inactive') {
      await PodModel.updateMany(
        { podLeadEmployeeId: emp._id },
        { $set: { podLeadEmployeeId: null } },
        { session },
      );
    }

    const rev = await bumpMasterDataRevision(session, emp.organizationId ?? null);
    const impact = await handleMasterDataChangeImpact({
      organizationId: emp.organizationId ?? null,
      affectedEmployeeIds: [emp._id.toString()],
      reason: isDeactivate ? `EMPLOYEE_DEACTIVATED:${emp.employeeCode}` : `EMPLOYEE_UPDATED:${emp.employeeCode}`,
      masterDataRevision: rev,
      session,
    });

    await recordAuditEvent(
      {
        actor,
        action: isDeactivate ? 'DEACTIVATE' : 'UPDATE',
        entityType: 'employee',
        entityId: emp._id.toString(),
        requestId,
        summary: `${isDeactivate ? 'Deactivated' : 'Updated'} employee ${emp.employeeCode}`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );

    return { employee: emp.toObject(), impact };
  });
}

export async function createBrandProcess(
  input: {
    brandId: string;
    processId: string;
    code?: string;
    defaultMinStaff?: number;
    priority?: number;
    status?: 'active' | 'inactive';
  },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const [brand, process] = await Promise.all([
      BrandModel.findById(input.brandId, null, { session }).lean(),
      ProcessModel.findById(input.processId, null, { session }).lean(),
    ]);
    if (!brand) throw new AppError('NOT_FOUND', 'Brand not found');
    if (!process) throw new AppError('NOT_FOUND', 'Process not found');
    assertSameOrg(actor, brand.organizationId);
    assertSameOrg(actor, process.organizationId);

    const orgId = orgObjectId(actor);
    const code = input.code ?? `${brand.code}-${process.code}`;
    const [bp] = await BrandProcessModel.create(
      [
        {
          organizationId: orgId,
          brandId: brand._id,
          processId: process._id,
          code,
          defaultMinStaff: input.defaultMinStaff ?? 1,
          priority: input.priority ?? 100,
          status: input.status ?? 'active',
        },
      ],
      { session },
    );

    const rev = await bumpMasterDataRevision(session, orgId);
    const impact = await handleMasterDataChangeImpact({
      organizationId: orgId,
      affectedBrandProcessIds: [bp._id.toString()],
      reason: `BRAND_PROCESS_CREATED:${bp.code}`,
      masterDataRevision: rev,
      session,
    });

    await recordAuditEvent(
      {
        actor,
        action: 'CREATE',
        entityType: 'brandProcess',
        entityId: bp._id.toString(),
        requestId,
        summary: `Created brand-process ${bp.code}`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );

    return { brandProcess: bp.toObject(), impact };
  });
}

export async function checkAssignmentOverlap(
  params: {
    employeeId: string;
    brandProcessId: string;
    effectiveFrom: string;
    effectiveTo?: string | null;
    excludeAssignmentId?: string;
  },
  session?: mongoose.ClientSession,
): Promise<void> {
  const query: Record<string, unknown> = {
    employeeId: new Types.ObjectId(params.employeeId),
    brandProcessId: new Types.ObjectId(params.brandProcessId),
    status: 'active',
  };
  if (params.excludeAssignmentId) {
    query._id = { $ne: new Types.ObjectId(params.excludeAssignmentId) };
  }
  const existing = await AssignmentModel.find(query, null, session ? { session } : undefined).lean();
  for (const item of existing) {
    if (rangesOverlap(params.effectiveFrom, params.effectiveTo, item.effectiveFrom, item.effectiveTo)) {
      throw new AppError(
        'DUPLICATE',
        'Overlapping active assignment already exists for this employee and brand-process',
        [{ field: 'effectiveFrom', message: `Overlaps with assignment ${item._id.toString()}` }],
      );
    }
  }
}

export async function createAssignment(
  input: {
    employeeId: string;
    brandProcessId: string;
    role: 'primary' | 'backup';
    priority: number;
    exclusive: boolean;
    shiftStart?: string | null;
    shiftEnd?: string | null;
    effectiveFrom: string;
    effectiveTo?: string | null;
    status: 'active' | 'inactive';
  },
  actor: AuthUser,
  requestId: string,
) {
  return withTransaction(async (session) => {
    const [emp, bp] = await Promise.all([
      EmployeeModel.findById(input.employeeId, null, { session }).lean(),
      BrandProcessModel.findById(input.brandProcessId, null, { session }).lean(),
    ]);
    if (!emp) throw new AppError('NOT_FOUND', 'Employee not found');
    if (!bp) throw new AppError('NOT_FOUND', 'Brand-process not found');
    assertSameOrg(actor, emp.organizationId);
    assertSameOrg(actor, bp.organizationId);

    if (input.status === 'active') {
      await checkAssignmentOverlap(
        {
          employeeId: input.employeeId,
          brandProcessId: input.brandProcessId,
          effectiveFrom: input.effectiveFrom,
          effectiveTo: input.effectiveTo ?? null,
        },
        session,
      );
    }

    const orgId = orgObjectId(actor);
    const [asg] = await AssignmentModel.create(
      [
        {
          organizationId: orgId,
          employeeId: emp._id,
          brandProcessId: bp._id,
          brandId: bp.brandId,
          processId: bp.processId,
          role: input.role,
          priority: input.priority,
          exclusive: input.exclusive,
          shiftStart: input.shiftStart ?? null,
          shiftEnd: input.shiftEnd ?? null,
          effectiveFrom: input.effectiveFrom,
          effectiveTo: input.effectiveTo ?? null,
          status: input.status,
        },
      ],
      { session },
    );

    const rev = await bumpMasterDataRevision(session, orgId);
    const impact = await handleMasterDataChangeImpact({
      organizationId: orgId,
      affectedEmployeeIds: [emp._id.toString()],
      affectedBrandProcessIds: [bp._id.toString()],
      reason: `ASSIGNMENT_CREATED:${emp.employeeCode}:${bp.code}`,
      masterDataRevision: rev,
      session,
    });

    await recordAuditEvent(
      {
        actor,
        action: 'CREATE',
        entityType: 'assignment',
        entityId: asg._id.toString(),
        requestId,
        summary: `Assigned ${emp.employeeCode} to ${bp.code} (${input.role})`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );

    return { assignment: asg.toObject(), impact };
  });
}

export async function updateAssignment(
  id: string,
  input: Record<string, unknown>,
  actor: AuthUser,
  requestId: string,
  isDeactivate = false,
) {
  return withTransaction(async (session) => {
    const asg = await AssignmentModel.findById(id, null, { session });
    if (!asg) throw new AppError('NOT_FOUND', 'Assignment not found');
    assertSameOrg(actor, asg.organizationId);

    const nextFrom = (input.effectiveFrom as string | undefined) ?? asg.effectiveFrom;
    const nextTo = input.effectiveTo !== undefined ? (input.effectiveTo as string | null) : asg.effectiveTo;
    if (nextTo && nextTo < nextFrom) {
      throw new AppError('VALIDATION_ERROR', 'effectiveTo must be on or after effectiveFrom');
    }

    Object.assign(asg, input);
    if (isDeactivate) asg.status = 'inactive';

    if (asg.status === 'active') {
      await checkAssignmentOverlap(
        {
          employeeId: asg.employeeId.toString(),
          brandProcessId: asg.brandProcessId.toString(),
          effectiveFrom: asg.effectiveFrom,
          effectiveTo: asg.effectiveTo ?? null,
          excludeAssignmentId: asg._id.toString(),
        },
        session,
      );
    }

    await asg.save({ session });

    const rev = await bumpMasterDataRevision(session, asg.organizationId ?? null);
    const impact = await handleMasterDataChangeImpact({
      organizationId: asg.organizationId ?? null,
      affectedEmployeeIds: [asg.employeeId.toString()],
      affectedBrandProcessIds: [asg.brandProcessId.toString()],
      reason: isDeactivate ? `ASSIGNMENT_DEACTIVATED:${asg._id.toString()}` : `ASSIGNMENT_UPDATED:${asg._id.toString()}`,
      masterDataRevision: rev,
      session,
    });

    await recordAuditEvent(
      {
        actor,
        action: isDeactivate ? 'DEACTIVATE' : 'UPDATE',
        entityType: 'assignment',
        entityId: asg._id.toString(),
        requestId,
        summary: `${isDeactivate ? 'Deactivated' : 'Updated'} assignment ${asg._id.toString()}`,
        metadata: { masterDataRevision: rev },
      },
      session,
    );

    return { assignment: asg.toObject(), impact };
  });
}
