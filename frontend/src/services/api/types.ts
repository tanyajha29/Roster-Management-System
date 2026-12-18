export type UserRole = 'owner' | 'admin' | 'manager' | 'pod_lead' | 'employee' | 'individual'
export type RegistrationAccountType = 'company_owner' | 'employee' | 'individual'
export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired'

export function isOrgAdminRole(role?: UserRole | null): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager'
}
export type ActiveStatus = 'active' | 'inactive'
export type AssignmentRole = 'primary' | 'backup'
export type WorkingRuleScope = 'company' | 'brand' | 'brand_process'
export type RulePreset = 'ALL_365' | 'HOLIDAY_OFF' | 'SUNDAY_HOLIDAY_OFF'
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'
export type LeaveType = 'planned' | 'sick' | 'casual' | 'comp_off' | 'other'
export type HolidayScope = 'company' | 'brand' | 'region'
export type RosterStatus = 'draft' | 'validated' | 'published' | 'superseded' | 'archived'
export type RosterEntryStatus = 'WORK' | 'OFF' | 'LEAVE' | 'HOLIDAY' | 'UNAVAILABLE'
export type ImportDataType =
  | 'pods'
  | 'employees'
  | 'brands'
  | 'processes'
  | 'brand_processes'
  | 'assignments'
  | 'working_rules'
  | 'availability'
  | 'leaves'
  | 'holidays'
export type ImportMode = 'create_only' | 'upsert_by_natural_key'

export interface PaginationMeta {
  page: number
  limit: number
  total: number
  totalPages: number
}

export interface ApiSuccessResponse<T, M = { pagination?: PaginationMeta; [key: string]: unknown }> {
  data: T
  meta: M
}

export interface ApiErrorDetail {
  field?: string
  message: string
  code?: string
}

export interface OrganizationSummary {
  id: string
  organizationCode: string
  name: string
  slug: string
  status: ActiveStatus
}

export interface InvitationDto {
  id: string
  organizationId: string
  organizationCode?: string
  organizationName?: string
  code: string
  email?: string | null
  role: 'employee' | 'pod_lead'
  podId?: string | null
  status: InvitationStatus
  expiresAt: string
  acceptedAt?: string | null
  createdAt: string
}

export interface UserSummary {
  id: string
  email: string
  name: string
  role: UserRole
  organizationId?: string | null
  employeeId?: string | null
  podId?: string | null
  isActive: boolean
}

export interface PodDto {
  _id: string
  code: string
  name: string
  description?: string | null
  podLeadEmployeeId?: string | null
  status: ActiveStatus
  members?: EmployeeDto[]
}

export interface EmployeeDto {
  _id: string
  employeeCode: string
  name: string
  email: string
  podId: string
  region: string
  startDate: string
  endDate?: string | null
  skills: string[]
  maxAssignmentsPerDay?: number | null
  status: ActiveStatus
}

export interface BrandDto {
  _id: string
  code: string
  name: string
  region: string
  description?: string | null
  status: ActiveStatus
}

export interface ProcessDto {
  _id: string
  code: string
  name: string
  description?: string | null
  status: ActiveStatus
}

export interface BrandProcessDto {
  _id: string
  brandId: string | { _id: string; code: string; name: string }
  processId: string | { _id: string; code: string; name: string }
  code: string
  defaultMinStaff: number
  priority: number
  status: ActiveStatus
}

export interface AssignmentDto {
  _id: string
  employeeId: string | { _id: string; employeeCode: string; name: string; podId?: string }
  brandProcessId: string | { _id: string; code: string; brandId?: string; processId?: string }
  brandId: string
  processId: string
  role: AssignmentRole
  priority: number
  exclusive: boolean
  shiftStart?: string | null
  shiftEnd?: string | null
  effectiveFrom: string
  effectiveTo?: string | null
  status: ActiveStatus
}

export interface WorkingRuleDto {
  _id: string
  scope: WorkingRuleScope
  scopeKey: string
  brandId?: string | null
  brandProcessId?: string | null
  name: string
  rulePreset: RulePreset
  operatingWeekdays: number[]
  minStaff: number
  weekdayStaffing?: Record<string, number>
  dateExceptions: Array<{ date: string; isOpen: boolean; minStaff?: number | null; reason?: string }>
  effectiveFrom: string
  effectiveTo?: string | null
  priority: number
  status: ActiveStatus
}

export interface AvailabilityDto {
  _id: string
  employeeId: string | { _id: string; employeeCode: string; name: string; podId?: string }
  fixedWeeklyOffs: number[]
  preferredWeeklyOffs: number[]
  unavailableDates: string[]
  effectiveFrom: string
  effectiveTo?: string | null
  status: ApprovalStatus
  notes?: string | null
}

export interface LeaveDto {
  _id: string
  employeeId: string | { _id: string; employeeCode: string; name: string; podId?: string }
  leaveType: LeaveType
  startDate: string
  endDate: string
  status: ApprovalStatus
  reason?: string | null
}

export interface HolidayDto {
  _id: string
  date: string
  name: string
  scope: HolidayScope
  scopeKey: string
  brandId?: string | null
  region?: string | null
  status: ActiveStatus
}

export interface RosterSummaryDto {
  _id: string
  month: string
  version: number
  status: RosterStatus
  revision: number
  masterDataRevision: number
  inputHash: string
  contentHash: string
  stale: boolean
  staleReasons: string[]
  truncated: boolean
  diagnostics?: Record<string, unknown>
  blockingConflictCount: number
  warningCount: number
  coverageSummary?: {
    totalDemands?: number
    metDemands?: number
    understaffedDemands?: number
  }
  publishedAt?: string | null
  validatedAt?: string | null
  createdAt: string
  updatedAt: string
}

export interface AllocationDto {
  brandProcessId: string
  brandId: string
  processId: string
  allocationType: 'WORK'
  role: AssignmentRole
  shiftStart?: string | null
  shiftEnd?: string | null
  source: string
  brandCode?: string
  brandName?: string
  processCode?: string
  processName?: string
  brandProcessCode?: string
}

export interface RosterDayCellDto {
  status: RosterEntryStatus
  offReason?: string | null
  allocations: AllocationDto[]
  locked: boolean
  note?: string | null
}

export interface DemandCoverageDto {
  date: string
  brandProcessId: string
  brandId: string
  brandCode?: string
  brandName?: string
  processId: string
  processCode?: string
  processName?: string
  isOpen: boolean
  requiredMinStaff: number
  assignedPool: number
  eligiblePool: number
  assignableCapacity: number
  actualCoverage: number
  gap: number
  status: 'met' | 'understaffed' | 'closed'
  eligibleEmployeeIds: string[]
  scheduledEmployeeIds: string[]
  blockedEmployees: Array<{ employeeId: string; reason: string }>
}

export interface ConflictDto {
  _id: string
  rosterId: string
  fingerprint: string
  type: 'COVERAGE_GAP' | 'HARD_CONSTRAINT_VIOLATION' | 'SOFT_QUOTA_WARNING'
  severity: 'blocking' | 'warning'
  rootCause?: 'insufficient_eligible' | 'schedule_caused_gap' | 'temporary_unavailability' | 'allocation_conflict' | null
  status: 'open' | 'resolved' | 'acknowledged'
  date: string
  brandProcessId?: string | { _id: string; code: string } | null
  brandId?: string | { _id: string; code: string; name: string } | null
  processId?: string | { _id: string; code: string; name: string } | null
  employeeId?: string | { _id: string; employeeCode: string; name: string } | null
  requiredStaffing?: number
  assignedPool?: number
  eligiblePool?: number
  assignableCapacity?: number
  actualCoverage?: number
  eligibleEmployeeIds: string[]
  scheduledEmployeeIds: string[]
  blockedEmployees: Array<{ employeeId: string; reason: string }>
  explanation: string
  suggestions: Array<{
    actionType: 'RECALL_FROM_OFF' | 'ASSIGN_BACKUP' | 'ADD_ASSIGNMENT' | 'CANCEL_OR_SHIFT_LEAVE' | 'REDUCE_MIN_STAFF' | 'CLOSE_DAY'
    scope: 'roster' | 'master_data'
    title: string
    description: string
    params: Record<string, unknown>
  }>
  resolutionNote?: string | null
}

export interface ActionPreviewDto {
  actionType: string
  scope: 'roster' | 'master_data'
  feasible: boolean
  expectedImprovement: { resolvedConflicts: number; coverageDelta: number }
  affectedDemands: Array<{
    date: string
    brandProcessId: string
    beforeCoverage: number
    afterCoverage: number
    requiredMinStaff: number
  }>
  potentialNewGaps: Array<{ date: string; explanation: string }>
  validationDelta: {
    beforeBlocking: number
    afterBlocking: number
    beforeWarnings: number
    afterWarnings: number
  }
  warnings: string[]
}

export interface ImportJobDto {
  _id?: string
  id?: string
  importJobId: string
  dataType: ImportDataType
  originalFileName: string
  fileType: 'csv' | 'xlsx'
  fileSize: number
  uploadedBy: string | { _id: string; name: string; email: string }
  status: string
  sheetName?: string | null
  detectedHeaders: string[]
  columnMapping: Record<string, string>
  importMode?: ImportMode | null
  totalRows: number
  validRows: number
  invalidRows: number
  duplicateRows: number
  skippedRows: number
  importedRows: number
  failedRows: number
  errors: Array<{
    rowNumber: number
    field: string
    code: string
    message: string
    originalValue?: string
    suggestedCorrection?: string
  }>
  warnings: string[]
  summary?: Record<string, unknown>
  createdAt: string
  completedAt?: string | null
}

export type DetectionConfidence = 'high' | 'medium' | 'low' | 'unknown'
export type BatchImportStatus =
  | 'uploaded'
  | 'mapped'
  | 'validated'
  | 'ready'
  | 'committing'
  | 'completed'
  | 'partially_completed'
  | 'failed'
  | 'rolled_back'
  | 'cancelled'

export interface BatchRowErrorDto {
  fileId?: string
  fileName?: string
  dataType?: ImportDataType
  rowNumber: number
  field: string
  code: string
  message: string
  originalValue?: string
  suggestedCorrection?: string
}

export interface BatchFileDto {
  fileId: string
  originalFileName: string
  archiveEntryPath: string | null
  fileType: 'csv' | 'xlsx'
  fileSize: number
  sheetName: string | null
  availableSheets: string[]
  detectedDataType: ImportDataType | null
  detectionConfidence: DetectionConfidence
  detectionReason: string
  dataType: ImportDataType | null
  include: boolean
  detectedHeaders: string[]
  columnMapping: Record<string, string>
  ambiguousFields: Array<{ field: string; candidates: string[]; message: string }>
  missingRequiredFields: string[]
  totalRows: number
  validRows: number
  invalidRows: number
  duplicateRows: number
  missingReferenceRows: number
  willCreate: number
  willUpdate: number
  importedRows: number
  skippedRows: number
  failedRows: number
  errors: BatchRowErrorDto[]
}

export interface ImportBatchDto {
  id: string
  batchId: string
  uploadedBy: string
  uploadType: 'multi_file' | 'zip'
  archiveFileName: string | null
  status: BatchImportStatus
  importMode: ImportMode | null
  files: BatchFileDto[]
  ignoredFiles: Array<{ fileName: string; reason: string }>
  warnings: string[]
  errors: BatchRowErrorDto[]
  progress: {
    stage: string
    currentStepIndex: number
    totalSteps: number
    processedRecords: number
    totalRecords: number
    message: string
  }
  totals: {
    totalFiles: number
    includedFiles: number
    totalRows: number
    validRows: number
    invalidRows: number
    duplicateRows: number
    missingReferenceRows: number
    willCreate: number
    willUpdate: number
    importedRows: number
    skippedRows: number
    failedRows: number
  }
  summary: Record<string, unknown>
  dependencyOrder: Array<{
    step: number
    key: string
    label: string
    dataType: ImportDataType
  }>
  createdAt: string
  completedAt: string | null
}

export interface BatchPreviewResponseDto {
  batch: ImportBatchDto
  totals: ImportBatchDto['totals']
  dependencyGraph: Array<{
    dataType: ImportDataType
    fileCount: number
    rowCount: number
    validCount: number
    invalidCount: number
    ready: boolean
  }>
  warnings: string[]
  errors: BatchRowErrorDto[]
  rows: Array<{
    fileId: string
    fileName: string
    dataType: ImportDataType
    rowNumber: number
    naturalKey: string
    action: 'create' | 'update' | 'skip_duplicate' | 'invalid'
    errors: BatchRowErrorDto[]
  }>
  pagination: {
    page: number
    limit: number
    total: number
    totalPages: number
  }
}

export interface SettingsDto {
  _id: string
  timezone: string
  weekStartsOn: number
  offsPerWeek: number
  quotaCountsHoliday: boolean
  maxConsecutiveWorkDays?: number | null
  maxAssignmentsPerEmployeePerDay: number
  searchBudgetNodes: number
  defaultMinStaff: number
  masterDataRevision: number
  revision: number
}

export interface AuditEventDto {
  _id: string
  actorEmail?: string | null
  actorRole?: string | null
  action: string
  entityType: string
  entityId: string
  summary: string
  createdAt: string
}

export interface DashboardReportDto {
  month: string
  activeRoster: RosterSummaryDto | null
  kpis: {
    totalEmployees: number
    activeEmployees: number
    activeBrands: number
    activeProcesses: number
    activeBrandProcesses: number
    podsCount: number
    coveragePercent: number
    openBlockingConflicts: number
    openWarnings: number
    openConflictsTotal: number
    employeesOnLeave: number
    upcomingWeeklyOffs: number
    setupCompletedSteps: number
    setupTotalSteps: number
  }
  dailyCoverageTrend: Array<{ day: string; date: string; coverage: number; target: number }>
  brandCoverage: Array<{ brandId: string; name: string; code: string; coverage: number; met: number; total: number }>
  openConflicts: ConflictDto[]
  recentActivity: Array<{
    id: string
    action: string
    entityType: string
    summary: string
    actorEmail?: string | null
    createdAt: string
  }>
  rosterHistory: Array<{
    id: string
    month: string
    version: number
    status: RosterStatus
    blockingConflictCount: number
    warningCount: number
    updatedAt: string
  }>
}
