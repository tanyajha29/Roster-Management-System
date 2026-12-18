import { apiRequest, buildQueryString } from './client'
import type {
  BrandDto,
  DemandCoverageDto,
  EmployeeDto,
  PodDto,
  ProcessDto,
  RosterDayCellDto,
  RosterEntryStatus,
  RosterSummaryDto,
} from './types'

export interface CompanyViewResponse {
  view: 'company'
  roster: RosterSummaryDto
  dates: string[]
  rows: Array<{ employee: EmployeeDto; pod: PodDto; days: Record<string, RosterDayCellDto> }>
  coverageSummary: Record<string, unknown>
}

export interface PodViewResponse {
  view: 'pod'
  roster: RosterSummaryDto
  dates: string[]
  pods: Array<{ pod: PodDto; members: Array<{ employee: EmployeeDto; days: Record<string, RosterDayCellDto> }> }>
}

export interface BrandViewResponse {
  view: 'brand'
  roster: RosterSummaryDto
  dates: string[]
  brands: Array<{ brand: BrandDto; demands: Array<DemandCoverageDto & { process: ProcessDto }> }>
}

export interface ProcessViewResponse {
  view: 'process'
  roster: RosterSummaryDto
  dates: string[]
  processes: Array<{ process: ProcessDto; demands: Array<DemandCoverageDto & { brand: BrandDto }> }>
}

export interface EmployeeViewResponse {
  view: 'employee'
  roster: RosterSummaryDto
  dates: string[]
  employees: Array<{
    employee: EmployeeDto
    entries: Array<{ date: string; status: RosterEntryStatus; offReason?: string | null; allocations: RosterDayCellDto['allocations']; locked: boolean }>
    summary: { workDays: number; offDays: number; leaveDays: number }
  }>
}

export const rostersApi = {
  list(params?: { page?: number; limit?: number; month?: string; status?: string }, signal?: AbortSignal) {
    return apiRequest<RosterSummaryDto[]>(`/rosters${buildQueryString(params)}`, { signal })
  },
  get(id: string, signal?: AbortSignal) {
    return apiRequest<RosterSummaryDto>(`/rosters/${id}`, { signal })
  },
  versions(id: string, signal?: AbortSignal) {
    return apiRequest<RosterSummaryDto[]>(`/rosters/${id}/versions`, { signal })
  },
  diff(id: string, otherRosterId: string) {
    return apiRequest<{
      baseRoster: { id: string; month: string; version: number; status: string }
      targetRoster: { id: string; month: string; version: number; status: string }
      totalChangedEntries: number
      changes: Array<{ date: string; employeeId: string; before: unknown; after: unknown }>
    }>(`/rosters/${id}/diff${buildQueryString({ otherRosterId })}`)
  },
  coverage(id: string, params?: { brandId?: string; processId?: string }, signal?: AbortSignal) {
    return apiRequest<{
      roster: RosterSummaryDto
      coverage: DemandCoverageDto[]
      summary: { totalDemands: number; met: number; understaffed: number }
    }>(`/rosters/${id}/coverage${buildQueryString(params)}`, { signal })
  },
  companyView(id: string, params?: { podId?: string }, signal?: AbortSignal) {
    return apiRequest<CompanyViewResponse>(`/rosters/${id}/views/company${buildQueryString(params)}`, { signal })
  },
  podView(id: string, params?: { podId?: string }, signal?: AbortSignal) {
    return apiRequest<PodViewResponse>(`/rosters/${id}/views/pod${buildQueryString(params)}`, { signal })
  },
  brandView(id: string, params?: { brandId?: string }, signal?: AbortSignal) {
    return apiRequest<BrandViewResponse>(`/rosters/${id}/views/brand${buildQueryString(params)}`, { signal })
  },
  processView(id: string, params?: { processId?: string }, signal?: AbortSignal) {
    return apiRequest<ProcessViewResponse>(`/rosters/${id}/views/process${buildQueryString(params)}`, { signal })
  },
  employeeView(id: string, params?: { employeeId?: string }, signal?: AbortSignal) {
    return apiRequest<EmployeeViewResponse>(`/rosters/${id}/views/employee${buildQueryString(params)}`, { signal })
  },
  generate(payload: { month: string; replaceDraft?: boolean; searchBudgetNodes?: number; notes?: string }) {
    return apiRequest<{
      roster: RosterSummaryDto
      diagnostics: Record<string, unknown>
      blockingConflictCount: number
      warningCount: number
    }>('/rosters/generate', { method: 'POST', body: payload })
  },
  validate(id: string) {
    return apiRequest<{
      roster: RosterSummaryDto
      validation: { valid: boolean; blockingConflictCount: number; warningCount: number }
    }>(`/rosters/${id}/validate`, { method: 'POST' })
  },
  revalidate(id: string) {
    return apiRequest<{
      roster: RosterSummaryDto
      validation: { valid: boolean; blockingConflictCount: number; warningCount: number }
    }>(`/rosters/${id}/revalidate`, { method: 'POST' })
  },
  edit(
    id: string,
    payload: {
      expectedRevision: number
      dryRun: boolean
      edits: Array<{
        employeeId: string
        date: string
        status: RosterEntryStatus
        offReason?: string | null
        allocations: Array<{ brandProcessId: string; role?: 'primary' | 'backup'; shiftStart?: string | null; shiftEnd?: string | null }>
        locked?: boolean
        note?: string | null
      }>
      reason?: string
    },
  ) {
    return apiRequest<{
      dryRun: boolean
      roster?: RosterSummaryDto
      affectedScope: { employeeIds: string[]; dates: string[]; brandProcessIds: string[] }
      validation: { valid: boolean; blockingConflictCount: number; warningCount: number; hardViolations: unknown[]; warnings: unknown[] }
    }>(`/rosters/${id}/edits`, { method: 'POST', body: payload })
  },
  repair(id: string, expectedRevision: number) {
    return apiRequest<{ dryRun: boolean; roster: RosterSummaryDto }>(`/rosters/${id}/repair`, {
      method: 'POST',
      body: { expectedRevision, dryRun: false },
    })
  },
  clone(id: string, replaceDraft = false) {
    return apiRequest<RosterSummaryDto>(`/rosters/${id}/clone`, {
      method: 'POST',
      body: { replaceDraft },
    })
  },
  publish(id: string, expectedRevision: number) {
    return apiRequest<RosterSummaryDto>(`/rosters/${id}/publish`, {
      method: 'POST',
      body: { expectedRevision },
    })
  },
  archive(id: string, expectedRevision: number) {
    return apiRequest<RosterSummaryDto>(`/rosters/${id}/archive`, {
      method: 'POST',
      body: { expectedRevision },
    })
  },
}
