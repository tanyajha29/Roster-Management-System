import {
  AppError,
  archiveRosterSchema,
  cloneRosterSchema,
  generateRosterSchema,
  listRostersQuerySchema,
  manualBatchEditSchema,
  publishRosterSchema,
  rebuildScopeSchema,
  repairRosterSchema,
  rosterDiffQuerySchema,
  rosterMutationRevisionSchema,
  rosterViewQuerySchema,
} from '@datastraw/contracts';
import { computeAffectedScope } from '@datastraw/scheduling-engine';
import { Router } from 'express';
import { Types } from 'mongoose';
import {
  assertSameOrg,
  authenticate,
  orgFilter,
  requireOrgMember,
  requireRoles,
  validateObjectIdParam,
} from '../middleware/auth';
import { validateBody, validateQuery } from '../middleware/validate';
import { RosterEntryModel, RosterModel } from '../models';
import { loadEngineInputForMonth } from '../services/impactService';
import {
  archiveRoster,
  cloneRoster,
  deleteDraftRoster,
  diffRosters,
  generateMonthlyRoster,
  getRosterViewsData,
  manualBatchEditRoster,
  publishRoster,
  repairOrRebuildRoster,
  validateRosterById,
} from '../services/rosterService';
import { asyncHandler } from '../utils/asyncHandler';
import { buildPaginationMeta, sendSuccess } from '../utils/response';

export const rosterRouter = Router();

rosterRouter.use(authenticate, requireOrgMember());

rosterRouter.post(
  '/generate',
  requireRoles('manager'),
  validateBody(generateRosterSchema),
  asyncHandler(async (req, res) => {
    const result = await generateMonthlyRoster(req.body, req.user!, req.requestId);
    sendSuccess(res, result, {}, 201);
  }),
);

rosterRouter.get(
  '/',
  validateQuery(listRostersQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: { page: number; limit: number; month?: string; status?: string } }).validatedQuery;
    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (q.month) filter.month = q.month;
    if (q.status) filter.status = q.status;

    const [items, total] = await Promise.all([
      RosterModel.find(filter)
        .sort({ month: -1, version: -1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      RosterModel.countDocuments(filter),
    ]);
    sendSuccess(res, items, { pagination: buildPaginationMeta(q.page, q.limit, total) });
  }),
);

rosterRouter.get(
  '/versions',
  asyncHandler(async (req, res) => {
    const filter: Record<string, unknown> = { ...orgFilter(req.user!) };
    if (typeof req.query.month === 'string') filter.month = req.query.month;
    const versions = await RosterModel.find(filter).sort({ month: -1, version: -1 }).lean();
    sendSuccess(res, versions);
  }),
);

rosterRouter.get(
  '/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const roster = await RosterModel.findById(req.params.id).lean();
    if (!roster) throw new AppError('NOT_FOUND', 'Roster not found');
    assertSameOrg(req.user!, roster.organizationId);
    sendSuccess(res, roster);
  }),
);

rosterRouter.get(
  '/:id/versions',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const roster = await RosterModel.findById(req.params.id).lean();
    if (!roster) throw new AppError('NOT_FOUND', 'Roster not found');
    assertSameOrg(req.user!, roster.organizationId);
    const versions = await RosterModel.find({
      ...orgFilter({ organizationId: roster.organizationId ? roster.organizationId.toString() : null }),
      month: roster.month,
    })
      .sort({ version: -1 })
      .lean();
    sendSuccess(res, versions);
  }),
);

rosterRouter.get(
  '/:id/diff',
  validateObjectIdParam('id'),
  validateQuery(rosterDiffQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: { otherRosterId: string } }).validatedQuery;
    const diff = await diffRosters(String(req.params.id), q.otherRosterId, req.user!);
    sendSuccess(res, diff);
  }),
);

rosterRouter.get(
  '/:id/entries',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const roster = await RosterModel.findById(req.params.id).lean();
    if (!roster) throw new AppError('NOT_FOUND', 'Roster not found');
    assertSameOrg(req.user!, roster.organizationId);
    const filter: Record<string, unknown> = { rosterId: roster._id };
    if (req.user!.role === 'pod_lead') {
      filter.podId = req.user!.podId ?? new Types.ObjectId().toString();
    } else if (req.user!.role === 'employee') {
      filter.employeeId = req.user!.employeeId ?? new Types.ObjectId().toString();
    }
    if (typeof req.query.date === 'string') filter.date = req.query.date;
    if (typeof req.query.employeeId === 'string' && req.user!.role !== 'employee') {
      filter.employeeId = req.query.employeeId;
    }

    const entries = await RosterEntryModel.find(filter).sort({ date: 1, employeeId: 1 }).lean();
    sendSuccess(res, entries);
  }),
);

rosterRouter.get(
  '/:id/coverage',
  validateObjectIdParam('id'),
  validateQuery(rosterViewQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: Record<string, string | undefined> }).validatedQuery;
    const data = await getRosterViewsData(String(req.params.id), q, req.user!);
    const brandMap = new Map(data.brands.map((b) => [b._id.toString(), b]));
    const procMap = new Map(data.processes.map((p) => [p._id.toString(), p]));

    const filtered = data.coverage
      .filter(
        (c) =>
          (!q.dateFrom || c.date >= q.dateFrom) &&
          (!q.dateTo || c.date <= q.dateTo) &&
          (!q.brandId || c.brandId === q.brandId) &&
          (!q.processId || c.processId === q.processId) &&
          (!q.brandProcessId || c.brandProcessId === q.brandProcessId),
      )
      .map((c) => ({
        ...c,
        brandCode: brandMap.get(c.brandId)?.code,
        brandName: brandMap.get(c.brandId)?.name,
        processCode: procMap.get(c.processId)?.code,
        processName: procMap.get(c.processId)?.name,
      }));

    sendSuccess(res, {
      roster: data.roster,
      coverage: filtered,
      summary: {
        totalDemands: filtered.length,
        met: filtered.filter((c) => c.status === 'met').length,
        understaffed: filtered.filter((c) => c.status === 'understaffed').length,
      },
    });
  }),
);

// View 1: Company View
rosterRouter.get(
  '/:id/views/company',
  validateObjectIdParam('id'),
  validateQuery(rosterViewQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: Record<string, string | undefined> }).validatedQuery;
    const data = await getRosterViewsData(String(req.params.id), q, req.user!);

    const podMap = new Map(data.pods.map((p) => [p._id.toString(), p]));
    const empMap = new Map(data.employees.map((e) => [e._id.toString(), e]));
    const brandMap = new Map(data.brands.map((b) => [b._id.toString(), b]));
    const procMap = new Map(data.processes.map((p) => [p._id.toString(), p]));
    const bpMap = new Map(data.brandProcesses.map((bp) => [bp._id.toString(), bp]));

    const enrichAllocations = (allocs: typeof data.entries[number]['allocations']) =>
      allocs.map((a) => ({
        ...a,
        brandProcessId: a.brandProcessId.toString(),
        brandId: a.brandId.toString(),
        processId: a.processId.toString(),
        brandCode: brandMap.get(a.brandId.toString())?.code ?? '',
        brandName: brandMap.get(a.brandId.toString())?.name ?? '',
        processCode: procMap.get(a.processId.toString())?.code ?? '',
        processName: procMap.get(a.processId.toString())?.name ?? '',
        brandProcessCode: bpMap.get(a.brandProcessId.toString())?.code ?? '',
      }));

    const rowsByEmployee = new Map<string, { employee: unknown; pod: unknown; days: Record<string, unknown> }>();
    for (const entry of data.entries) {
      const empId = entry.employeeId.toString();
      if (!rowsByEmployee.has(empId)) {
        const emp = empMap.get(empId);
        rowsByEmployee.set(empId, {
          employee: emp ?? { id: empId },
          pod: podMap.get(entry.podId.toString()) ?? { id: entry.podId.toString() },
          days: {},
        });
      }
      rowsByEmployee.get(empId)!.days[entry.date] = {
        status: entry.status,
        offReason: entry.offReason,
        allocations: enrichAllocations(entry.allocations),
        locked: entry.locked,
        note: entry.note ?? null,
      };
    }

    sendSuccess(res, {
      view: 'company',
      roster: data.roster,
      dates: data.dates,
      rows: [...rowsByEmployee.values()],
      coverageSummary: data.roster.coverageSummary,
    });
  }),
);

// View 2: Pod View
rosterRouter.get(
  '/:id/views/pod',
  validateObjectIdParam('id'),
  validateQuery(rosterViewQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: Record<string, string | undefined> }).validatedQuery;
    const data = await getRosterViewsData(String(req.params.id), q, req.user!);

    const podGroups = new Map<string, { pod: unknown; employees: Map<string, unknown> }>();
    const empMap = new Map(data.employees.map((e) => [e._id.toString(), e]));
    const podMap = new Map(data.pods.map((p) => [p._id.toString(), p]));
    const brandMap = new Map(data.brands.map((b) => [b._id.toString(), b]));
    const procMap = new Map(data.processes.map((p) => [p._id.toString(), p]));
    const bpMap = new Map(data.brandProcesses.map((bp) => [bp._id.toString(), bp]));

    for (const entry of data.entries) {
      const podId = entry.podId.toString();
      if (!podGroups.has(podId)) {
        podGroups.set(podId, {
          pod: podMap.get(podId) ?? { id: podId },
          employees: new Map(),
        });
      }
      const group = podGroups.get(podId)!;
      const empId = entry.employeeId.toString();
      if (!group.employees.has(empId)) {
        group.employees.set(empId, {
          employee: empMap.get(empId) ?? { id: empId },
          days: {},
        });
      }
      (group.employees.get(empId) as { days: Record<string, unknown> }).days[entry.date] = {
        status: entry.status,
        offReason: entry.offReason,
        allocations: entry.allocations.map((a) => ({
          ...a,
          brandProcessId: a.brandProcessId.toString(),
          brandId: a.brandId.toString(),
          processId: a.processId.toString(),
          brandCode: brandMap.get(a.brandId.toString())?.code ?? '',
          processCode: procMap.get(a.processId.toString())?.code ?? '',
          brandProcessCode: bpMap.get(a.brandProcessId.toString())?.code ?? '',
        })),
        locked: entry.locked,
        note: entry.note ?? null,
      };
    }

    sendSuccess(res, {
      view: 'pod',
      roster: data.roster,
      dates: data.dates,
      pods: [...podGroups.values()].map((g) => ({
        pod: g.pod,
        members: [...g.employees.values()],
      })),
    });
  }),
);

// View 3: Brand View
rosterRouter.get(
  '/:id/views/brand',
  validateObjectIdParam('id'),
  validateQuery(rosterViewQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: Record<string, string | undefined> }).validatedQuery;
    const data = await getRosterViewsData(String(req.params.id), q, req.user!);

    const brandMap = new Map(data.brands.map((b) => [b._id.toString(), b]));
    const procMap = new Map(data.processes.map((p) => [p._id.toString(), p]));

    const brandGroups = new Map<string, { brand: unknown; demands: unknown[] }>();
    for (const cov of data.coverage) {
      if (q.brandId && cov.brandId !== q.brandId) continue;
      if (q.dateFrom && cov.date < q.dateFrom) continue;
      if (q.dateTo && cov.date > q.dateTo) continue;
      if (!brandGroups.has(cov.brandId)) {
        brandGroups.set(cov.brandId, {
          brand: brandMap.get(cov.brandId) ?? { id: cov.brandId },
          demands: [],
        });
      }
      brandGroups.get(cov.brandId)!.demands.push({
        ...cov,
        process: procMap.get(cov.processId) ?? { id: cov.processId },
      });
    }

    sendSuccess(res, {
      view: 'brand',
      roster: data.roster,
      dates: data.dates,
      brands: [...brandGroups.values()],
    });
  }),
);

// View 4: Process View
rosterRouter.get(
  '/:id/views/process',
  validateObjectIdParam('id'),
  validateQuery(rosterViewQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: Record<string, string | undefined> }).validatedQuery;
    const data = await getRosterViewsData(String(req.params.id), q, req.user!);

    const brandMap = new Map(data.brands.map((b) => [b._id.toString(), b]));
    const procMap = new Map(data.processes.map((p) => [p._id.toString(), p]));

    const procGroups = new Map<string, { process: unknown; demands: unknown[] }>();
    for (const cov of data.coverage) {
      if (q.processId && cov.processId !== q.processId) continue;
      if (q.dateFrom && cov.date < q.dateFrom) continue;
      if (q.dateTo && cov.date > q.dateTo) continue;
      if (!procGroups.has(cov.processId)) {
        procGroups.set(cov.processId, {
          process: procMap.get(cov.processId) ?? { id: cov.processId },
          demands: [],
        });
      }
      procGroups.get(cov.processId)!.demands.push({
        ...cov,
        brand: brandMap.get(cov.brandId) ?? { id: cov.brandId },
      });
    }

    sendSuccess(res, {
      view: 'process',
      roster: data.roster,
      dates: data.dates,
      processes: [...procGroups.values()],
    });
  }),
);

// View 5: Employee View
rosterRouter.get(
  '/:id/views/employee',
  validateObjectIdParam('id'),
  validateQuery(rosterViewQuerySchema),
  asyncHandler(async (req, res) => {
    const q = (req as typeof req & { validatedQuery: Record<string, string | undefined> }).validatedQuery;
    const data = await getRosterViewsData(String(req.params.id), q, req.user!);

    const empMap = new Map(data.employees.map((e) => [e._id.toString(), e]));
    const brandMap = new Map(data.brands.map((b) => [b._id.toString(), b]));
    const procMap = new Map(data.processes.map((p) => [p._id.toString(), p]));
    const bpMap = new Map(data.brandProcesses.map((bp) => [bp._id.toString(), bp]));
    const byEmp = new Map<string, { employee: unknown; entries: unknown[]; summary: { workDays: number; offDays: number; leaveDays: number } }>();

    for (const entry of data.entries) {
      const empId = entry.employeeId.toString();
      if (!byEmp.has(empId)) {
        byEmp.set(empId, {
          employee: empMap.get(empId) ?? { id: empId },
          entries: [],
          summary: { workDays: 0, offDays: 0, leaveDays: 0 },
        });
      }
      const bucket = byEmp.get(empId)!;
      bucket.entries.push({
        ...entry,
        allocations: entry.allocations.map((a) => ({
          ...a,
          brandProcessId: a.brandProcessId.toString(),
          brandId: a.brandId.toString(),
          processId: a.processId.toString(),
          brandCode: brandMap.get(a.brandId.toString())?.code ?? '',
          processCode: procMap.get(a.processId.toString())?.code ?? '',
          brandProcessCode: bpMap.get(a.brandProcessId.toString())?.code ?? '',
        })),
      });
      if (entry.status === 'WORK') bucket.summary.workDays++;
      else if (entry.status === 'LEAVE') bucket.summary.leaveDays++;
      else bucket.summary.offDays++;
    }

    sendSuccess(res, {
      view: 'employee',
      roster: data.roster,
      dates: data.dates,
      employees: [...byEmp.values()],
    });
  }),
);

rosterRouter.post(
  '/:id/validate',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await validateRosterById(String(req.params.id), req.user!, req.requestId, false);
    sendSuccess(res, result);
  }),
);

rosterRouter.post(
  '/:id/revalidate',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const result = await validateRosterById(String(req.params.id), req.user!, req.requestId, true);
    sendSuccess(res, result);
  }),
);

rosterRouter.post(
  '/:id/edits',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(manualBatchEditSchema),
  asyncHandler(async (req, res) => {
    const result = await manualBatchEditRoster(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, result);
  }),
);

rosterRouter.post(
  '/:id/edits/dry-run',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(manualBatchEditSchema),
  asyncHandler(async (req, res) => {
    const result = await manualBatchEditRoster(
      String(req.params.id),
      { ...req.body, dryRun: true },
      req.user!,
      req.requestId,
    );
    sendSuccess(res, result);
  }),
);

rosterRouter.post(
  '/:id/repair',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(repairRosterSchema),
  asyncHandler(async (req, res) => {
    const result = await repairOrRebuildRoster(
      String(req.params.id),
      { ...req.body, mode: 'repair' },
      req.user!,
      req.requestId,
    );
    sendSuccess(res, result);
  }),
);

rosterRouter.post(
  '/:id/rebuild-scope',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(rebuildScopeSchema),
  asyncHandler(async (req, res) => {
    const result = await repairOrRebuildRoster(
      String(req.params.id),
      { ...req.body, mode: 'rebuild_scope' },
      req.user!,
      req.requestId,
    );
    sendSuccess(res, result);
  }),
);

rosterRouter.post(
  '/:id/clone',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(cloneRosterSchema),
  asyncHandler(async (req, res) => {
    const cloned = await cloneRoster(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, cloned, {}, 201);
  }),
);

rosterRouter.post(
  '/:id/publish',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(publishRosterSchema),
  asyncHandler(async (req, res) => {
    const published = await publishRoster(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, published);
  }),
);

rosterRouter.post(
  '/:id/archive',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(archiveRosterSchema),
  asyncHandler(async (req, res) => {
    const archived = await archiveRoster(String(req.params.id), req.body, req.user!, req.requestId);
    sendSuccess(res, archived);
  }),
);

rosterRouter.delete(
  '/:id',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  validateBody(rosterMutationRevisionSchema),
  asyncHandler(async (req, res) => {
    const deleted = await deleteDraftRoster(
      String(req.params.id),
      req.body.expectedRevision,
      req.user!,
      req.requestId,
    );
    sendSuccess(res, deleted);
  }),
);

rosterRouter.post(
  '/:id/impact',
  requireRoles('manager'),
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const roster = await RosterModel.findById(req.params.id).lean();
    if (!roster) throw new AppError('NOT_FOUND', 'Roster not found');
    assertSameOrg(req.user!, roster.organizationId);
    const { engineInput } = await loadEngineInputForMonth(roster.month, undefined, {
      organizationId: roster.organizationId ?? null,
    });
    const scope = computeAffectedScope(engineInput, {
      employeeIds: Array.isArray(req.body.employeeIds) ? req.body.employeeIds : [],
      dates: Array.isArray(req.body.dates) ? req.body.dates : [],
      brandProcessIds: Array.isArray(req.body.brandProcessIds) ? req.body.brandProcessIds : [],
    });
    sendSuccess(res, {
      rosterId: roster._id.toString(),
      month: roster.month,
      status: roster.status,
      affectedScope: scope,
    });
  }),
);
