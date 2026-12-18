import { apiRequest, buildQueryString } from './client'
import type { DashboardReportDto, RosterSummaryDto } from './types'

export const reportsApi = {
  dashboard(params?: { month?: string; podId?: string; brandId?: string }, signal?: AbortSignal) {
    return apiRequest<DashboardReportDto>(`/reports/dashboard${buildQueryString(params)}`, { signal })
  },
  summary(params?: { month?: string }, signal?: AbortSignal) {
    return apiRequest<{
      month: string
      rosterId: string | null
      averageCoverage: number
      conflictStats: Array<{ _id: { status: string; severity: string }; count: number }>
      brandStaffingReport: Array<{ brandId: string; brandName: string; brandCode: string; processName: string; requiredSlots: number; actualSlots: number; coveragePercent: number }>
      workloadDistribution: { balanced: number; highLoad: number; lowLoad: number }
      employeeWorkload: Array<{ employeeId: string; employeeCode: string; name: string; workDays: number; offDays: number; leaveDays: number; holidayDays: number }>
      rosterHistory: RosterSummaryDto[]
    }>(`/reports/summary${buildQueryString(params)}`, { signal })
  },
}
