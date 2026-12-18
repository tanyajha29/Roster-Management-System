import { AppError, monthSchema } from '@datastraw/contracts';
import { getMonthDates, validateRoster, EngineRosterEntry } from '@datastraw/scheduling-engine';
import { Router } from 'express';
import { authenticate, orgFilter, orgObjectId, requireOrgMember } from '../middleware/auth';
import {
  AuditEventModel,
  BrandModel,
  BrandProcessModel,
  ConflictModel,
  EmployeeModel,
  HolidayModel,
  LeaveModel,
  PodModel,
  ProcessModel,
  RosterEntryModel,
  RosterModel,
} from '../models';
import { loadEngineInputForMonth } from '../services/impactService';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

export const reportRouter = Router();

reportRouter.use(authenticate, requireOrgMember());

function getDefaultMonth(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function resolveTargetRoster(scope: Record<string, unknown>, month?: string) {
  if (month) {
    const parsed = monthSchema.safeParse(month);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'month must be in YYYY-MM format');
    }
    const exact = await RosterModel.findOne({
      ...scope,
      month,
      status: { $in: ['published', 'validated', 'draft'] },
    })
      .sort({ status: 1, version: -1 })
      .lean();
    return { month, roster: exact };
  }

  // Prefer latest active roster (e.g. seeded 2026-12 or current month)
  const latest = await RosterModel.findOne({
    ...scope,
    status: { $in: ['published', 'validated', 'draft'] },
  })
    .sort({ month: -1, version: -1 })
    .lean();
  return { month: latest?.month ?? getDefaultMonth(), roster: latest };
}

reportRouter.get(
  '/dashboard',
  asyncHandler(async (req, res) => {
    const requestedMonth = typeof req.query.month === 'string' && req.query.month ? req.query.month : undefined;
    const filterPodId = typeof req.query.podId === 'string' && req.query.podId ? req.query.podId : undefined;
    const filterBrandId = typeof req.query.brandId === 'string' && req.query.brandId ? req.query.brandId : undefined;

    const scope = orgFilter(req.user!);
    const orgId = orgObjectId(req.user!);
    const { month, roster } = await resolveTargetRoster(scope, requestedMonth);

    const empFilter: Record<string, unknown> = { ...scope, status: 'active' };
    if (req.user!.role === 'pod_lead' && req.user!.podId) empFilter.podId = req.user!.podId;
    else if (req.user!.role === 'employee' && req.user!.employeeId) empFilter._id = req.user!.employeeId;
    else if (filterPodId) empFilter.podId = filterPodId;

    const [
      totalEmployees,
      activeEmployees,
      activeBrands,
      activeProcesses,
      activeBrandProcesses,
      podsCount,
      holidaysCount,
      recentAudit,
      rosterHistory,
      brands,
      processes,
      employees,
    ] = await Promise.all([
      EmployeeModel.countDocuments(
        req.user!.role === 'pod_lead' && req.user!.podId ? { ...scope, podId: req.user!.podId } : scope,
      ),
      EmployeeModel.countDocuments(empFilter),
      BrandModel.countDocuments({ ...scope, status: 'active' }),
      ProcessModel.countDocuments({ ...scope, status: 'active' }),
      BrandProcessModel.countDocuments({ ...scope, status: 'active' }),
      PodModel.countDocuments({ ...scope, status: 'active' }),
      HolidayModel.countDocuments({ ...scope, status: 'active' }),
      AuditEventModel.find(scope).sort({ createdAt: -1 }).limit(8).lean(),
      RosterModel.find(scope).sort({ month: -1, version: -1 }).limit(6).lean(),
      BrandModel.find({ ...scope, status: 'active' }).lean(),
      ProcessModel.find({ ...scope, status: 'active' }).lean(),
      EmployeeModel.find(empFilter).lean(),
    ]);

    const brandMap = new Map(brands.map((b) => [b._id.toString(), b]));
    const procMap = new Map(processes.map((p) => [p._id.toString(), p]));
    const allowedEmpIds = new Set(employees.map((e) => e._id.toString()));

    let coveragePercent = 0;
    let dailyCoverageTrend: Array<{ day: string; date: string; coverage: number; target: number }> = [];
    let brandCoverage: Array<{ brandId: string; name: string; code: string; coverage: number; met: number; total: number }> = [];
    let openConflicts: unknown[] = [];
    let openBlockingCount = 0;
    let openWarningCount = 0;
    let employeesOnLeaveCount = 0;
    let upcomingWeeklyOffsCount = 0;

    if (roster) {
      const [{ engineInput }, entryDocs, conflictDocs] = await Promise.all([
        loadEngineInputForMonth(roster.month, undefined, { organizationId: orgId }),
        RosterEntryModel.find({ rosterId: roster._id }).lean(),
        ConflictModel.find({ rosterId: roster._id, status: 'open' })
          .populate('brandId', 'code name')
          .populate('processId', 'code name')
          .sort({ severity: 1, date: 1 })
          .lean(),
      ]);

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
      }));

      const val = validateRoster(engineInput, engineEntries);
      const filteredCov = val.coverage.filter((c) => !filterBrandId || c.brandId === filterBrandId);

      const totalReq = filteredCov.reduce((s, c) => s + c.requiredMinStaff, 0);
      const totalAct = filteredCov.reduce((s, c) => s + Math.min(c.actualCoverage, c.requiredMinStaff), 0);
      coveragePercent = totalReq > 0 ? Math.round((totalAct / totalReq) * 1000) / 10 : 100;

      // Daily coverage trend (aggregate by date, take up to 14 dates or full month)
      const byDate = new Map<string, { req: number; act: number }>();
      for (const c of filteredCov) {
        const cur = byDate.get(c.date) ?? { req: 0, act: 0 };
        cur.req += c.requiredMinStaff;
        cur.act += Math.min(c.actualCoverage, c.requiredMinStaff);
        byDate.set(c.date, cur);
      }
      dailyCoverageTrend = [...byDate.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, 14)
        .map(([date, agg]) => ({
          day: date.slice(5),
          date,
          coverage: agg.req > 0 ? Math.round((agg.act / agg.req) * 1000) / 10 : 100,
          target: 95,
        }));

      // Coverage by brand
      const byBrand = new Map<string, { req: number; act: number; met: number; total: number }>();
      for (const c of filteredCov) {
        const cur = byBrand.get(c.brandId) ?? { req: 0, act: 0, met: 0, total: 0 };
        cur.req += c.requiredMinStaff;
        cur.act += Math.min(c.actualCoverage, c.requiredMinStaff);
        cur.total += 1;
        if (c.status === 'met') cur.met += 1;
        byBrand.set(c.brandId, cur);
      }
      brandCoverage = [...byBrand.entries()]
        .map(([brandId, agg]) => {
          const b = brandMap.get(brandId);
          return {
            brandId,
            name: b?.name ?? brandId,
            code: b?.code ?? brandId,
            coverage: agg.req > 0 ? Math.round((agg.act / agg.req) * 100) : 100,
            met: agg.met,
            total: agg.total,
          };
        })
        .sort((a, b) => a.coverage - b.coverage)
        .slice(0, 8);

      const scopedConflicts = conflictDocs.filter((c) => {
        if (filterBrandId && c.brandId && (c.brandId as { _id?: unknown })._id?.toString() !== filterBrandId) {
          return false;
        }
        return true;
      });
      openBlockingCount = scopedConflicts.filter((c) => c.severity === 'blocking').length;
      openWarningCount = scopedConflicts.filter((c) => c.severity === 'warning').length;
      openConflicts = scopedConflicts.slice(0, 5);

      const scopedEntries = entryDocs.filter((e) => allowedEmpIds.has(e.employeeId.toString()));
      employeesOnLeaveCount = new Set(
        scopedEntries.filter((e) => e.status === 'LEAVE').map((e) => e.employeeId.toString()),
      ).size;
      upcomingWeeklyOffsCount = scopedEntries.filter((e) => e.status === 'OFF').length;
    } else {
      employeesOnLeaveCount = await LeaveModel.countDocuments({
        ...scope,
        status: 'approved',
        startDate: { $lte: `${month}-31` },
        endDate: { $gte: `${month}-01` },
      });
    }

    const setupChecklist = [
      podsCount > 0,
      activeEmployees > 0,
      activeBrands > 0,
      activeProcesses > 0,
      activeBrandProcesses > 0,
      holidaysCount > 0,
      roster !== null,
    ];
    const setupCompletedSteps = setupChecklist.filter(Boolean).length;

    sendSuccess(res, {
      month,
      activeRoster: roster,
      kpis: {
        totalEmployees,
        activeEmployees,
        activeBrands,
        activeProcesses,
        activeBrandProcesses,
        podsCount,
        coveragePercent,
        openBlockingConflicts: openBlockingCount,
        openWarnings: openWarningCount,
        openConflictsTotal: openBlockingCount + openWarningCount,
        employeesOnLeave: employeesOnLeaveCount,
        upcomingWeeklyOffs: upcomingWeeklyOffsCount,
        setupCompletedSteps,
        setupTotalSteps: setupChecklist.length,
      },
      dailyCoverageTrend,
      brandCoverage,
      openConflicts,
      recentActivity: recentAudit.map((a) => ({
        id: a._id.toString(),
        action: a.action,
        entityType: a.entityType,
        summary: a.summary,
        actorEmail: a.actorEmail,
        createdAt: a.createdAt,
      })),
      rosterHistory: rosterHistory.map((r) => ({
        id: r._id.toString(),
        month: r.month,
        version: r.version,
        status: r.status,
        blockingConflictCount: r.blockingConflictCount,
        warningCount: r.warningCount,
        updatedAt: r.updatedAt,
      })),
    });

    void procMap;
  }),
);

reportRouter.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const requestedMonth = typeof req.query.month === 'string' && req.query.month ? req.query.month : undefined;
    const scope = orgFilter(req.user!);
    const orgId = orgObjectId(req.user!);
    const { month, roster } = await resolveTargetRoster(scope, requestedMonth);

    const [brands, processes, employees, conflictStats, rosterHistory] = await Promise.all([
      BrandModel.find(scope).lean(),
      ProcessModel.find(scope).lean(),
      EmployeeModel.find({ ...scope, status: 'active' }).lean(),
      roster
        ? ConflictModel.aggregate([
            { $match: { rosterId: roster._id } },
            { $group: { _id: { status: '$status', severity: '$severity' }, count: { $sum: 1 } } },
          ])
        : Promise.resolve([]),
      RosterModel.find(scope).sort({ month: -1, version: -1 }).limit(12).lean(),
    ]);

    const brandMap = new Map(brands.map((b) => [b._id.toString(), b]));
    const procMap = new Map(processes.map((p) => [p._id.toString(), p]));
    const empMap = new Map(employees.map((e) => [e._id.toString(), e]));

    let averageCoverage = 0;
    let brandStaffingReport: Array<{
      brandId: string;
      brandName: string;
      brandCode: string;
      processName: string;
      requiredSlots: number;
      actualSlots: number;
      coveragePercent: number;
    }> = [];
    let workloadDistribution = { balanced: 0, highLoad: 0, lowLoad: 0 };
    let employeeWorkload: Array<{
      employeeId: string;
      employeeCode: string;
      name: string;
      workDays: number;
      offDays: number;
      leaveDays: number;
      holidayDays: number;
    }> = [];

    if (roster) {
      const [{ engineInput }, entryDocs] = await Promise.all([
        loadEngineInputForMonth(roster.month, undefined, { organizationId: orgId }),
        RosterEntryModel.find({ rosterId: roster._id }).lean(),
      ]);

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
      }));

      const val = validateRoster(engineInput, engineEntries);
      const totalReq = val.coverage.reduce((s, c) => s + c.requiredMinStaff, 0);
      const totalAct = val.coverage.reduce((s, c) => s + Math.min(c.actualCoverage, c.requiredMinStaff), 0);
      averageCoverage = totalReq > 0 ? Math.round((totalAct / totalReq) * 1000) / 10 : 100;

      const byBp = new Map<string, { brandId: string; processId: string; req: number; act: number }>();
      for (const c of val.coverage) {
        const cur = byBp.get(c.brandProcessId) ?? {
          brandId: c.brandId,
          processId: c.processId,
          req: 0,
          act: 0,
        };
        cur.req += c.requiredMinStaff;
        cur.act += Math.min(c.actualCoverage, c.requiredMinStaff);
        byBp.set(c.brandProcessId, cur);
      }

      brandStaffingReport = [...byBp.entries()].map(([, v]) => ({
        brandId: v.brandId,
        brandName: brandMap.get(v.brandId)?.name ?? v.brandId,
        brandCode: brandMap.get(v.brandId)?.code ?? v.brandId,
        processName: procMap.get(v.processId)?.name ?? v.processId,
        requiredSlots: v.req,
        actualSlots: v.act,
        coveragePercent: v.req > 0 ? Math.round((v.act / v.req) * 100) : 100,
      }));

      const byEmp = new Map<string, { work: number; off: number; leave: number; holiday: number }>();
      for (const e of entryDocs) {
        const id = e.employeeId.toString();
        const cur = byEmp.get(id) ?? { work: 0, off: 0, leave: 0, holiday: 0 };
        if (e.status === 'WORK') cur.work++;
        else if (e.status === 'LEAVE') cur.leave++;
        else if (e.status === 'HOLIDAY') cur.holiday++;
        else cur.off++;
        byEmp.set(id, cur);
      }

      const monthDays = getMonthDates(roster.month).length;
      employeeWorkload = [...byEmp.entries()].map(([empId, w]) => {
        const emp = empMap.get(empId);
        if (w.work >= monthDays - 3) workloadDistribution.highLoad++;
        else if (w.work <= Math.floor(monthDays * 0.5)) workloadDistribution.lowLoad++;
        else workloadDistribution.balanced++;

        return {
          employeeId: empId,
          employeeCode: emp?.employeeCode ?? empId,
          name: emp?.name ?? empId,
          workDays: w.work,
          offDays: w.off,
          leaveDays: w.leave,
          holidayDays: w.holiday,
        };
      });
    }

    sendSuccess(res, {
      month,
      rosterId: roster?._id.toString() ?? null,
      averageCoverage,
      conflictStats,
      brandStaffingReport,
      workloadDistribution,
      employeeWorkload,
      rosterHistory,
    });
  }),
);
