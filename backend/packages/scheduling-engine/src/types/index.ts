import {
  ActiveStatus,
  AllocationSource,
  AllocationType,
  ApprovalStatus,
  AssignmentRole,
  ConflictRootCause,
  ConflictSeverity,
  ConflictStatus,
  ConflictType,
  HolidayScope,
  LeaveType,
  OffReason,
  RosterEntryStatus,
  RulePreset,
  SuggestedActionDto,
  WorkingRuleScope,
} from '@datastraw/contracts';

export const ENGINE_VERSION = '1.1.0';

export interface EngineEmployee {
  id: string;
  employeeCode: string;
  name: string;
  podId: string;
  region: string;
  startDate: string;
  endDate?: string | null;
  maxAssignmentsPerDay?: number | null;
  status: ActiveStatus;
}

export interface EngineBrand {
  id: string;
  code: string;
  name: string;
  region: string;
  status: ActiveStatus;
}

export interface EngineProcess {
  id: string;
  code: string;
  name: string;
  status: ActiveStatus;
}

export interface EngineBrandProcess {
  id: string;
  brandId: string;
  processId: string;
  code: string;
  defaultMinStaff: number;
  priority: number;
  status: ActiveStatus;
}

export interface EngineAssignment {
  id: string;
  employeeId: string;
  brandProcessId: string;
  brandId: string;
  processId: string;
  role: AssignmentRole;
  priority: number;
  exclusive: boolean;
  shiftStart?: string | null;
  shiftEnd?: string | null;
  effectiveFrom: string;
  effectiveTo?: string | null;
  status: ActiveStatus;
}

export interface EngineDateException {
  date: string;
  isOpen: boolean;
  minStaff?: number | null;
  reason?: string;
}

export interface EngineWorkingRule {
  id: string;
  scope: WorkingRuleScope;
  brandId?: string | null;
  brandProcessId?: string | null;
  name: string;
  rulePreset: RulePreset;
  operatingWeekdays: number[];
  minStaff: number;
  weekdayStaffing?: Record<string, number>;
  dateExceptions: EngineDateException[];
  effectiveFrom: string;
  effectiveTo?: string | null;
  priority: number;
  status: ActiveStatus;
}

export interface EngineAvailability {
  id: string;
  employeeId: string;
  fixedWeeklyOffs: number[];
  preferredWeeklyOffs: number[];
  unavailableDates: string[];
  effectiveFrom: string;
  effectiveTo?: string | null;
  status: ApprovalStatus;
}

export interface EngineLeave {
  id: string;
  employeeId: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  status: ApprovalStatus;
}

export interface EngineHoliday {
  id: string;
  date: string;
  name: string;
  scope: HolidayScope;
  brandId?: string | null;
  region?: string | null;
  status: ActiveStatus;
}

export interface EngineSettings {
  timezone: string;
  weekStartsOn: number;
  offsPerWeek: number;
  quotaCountsHoliday: boolean;
  maxConsecutiveWorkDays?: number | null;
  maxAssignmentsPerEmployeePerDay: number;
  searchBudgetNodes: number;
  defaultMinStaff: number;
}

export interface EngineAllocation {
  brandProcessId: string;
  brandId: string;
  processId: string;
  allocationType: AllocationType;
  role: AssignmentRole;
  shiftStart?: string | null;
  shiftEnd?: string | null;
  source: AllocationSource;
}

export interface EngineRosterEntry {
  employeeId: string;
  podId: string;
  date: string;
  status: RosterEntryStatus;
  offReason?: OffReason | null;
  allocations: EngineAllocation[];
  source: AllocationSource;
  locked: boolean;
  note?: string | null;
}

export interface EngineInput {
  engineVersion?: string;
  month: string; // YYYY-MM
  settings: EngineSettings;
  employees: EngineEmployee[];
  brands: EngineBrand[];
  processes: EngineProcess[];
  brandProcesses: EngineBrandProcess[];
  assignments: EngineAssignment[];
  workingRules: EngineWorkingRule[];
  availability: EngineAvailability[];
  leaves: EngineLeave[];
  holidays: EngineHoliday[];
  adjacentEntries?: EngineRosterEntry[];
}

export interface GenerateOptions {
  searchBudgetNodes?: number;
  lockedEntries?: EngineRosterEntry[];
  targetDates?: string[];
  targetBrandProcessIds?: string[];
  targetEmployeeIds?: string[];
}

export interface EngineDemand {
  date: string;
  brandProcessId: string;
  brandId: string;
  processId: string;
  isOpen: boolean;
  isHoliday: boolean;
  requiredMinStaff: number;
  priority: number;
  applicableRuleId: string | null;
  applicableRuleScope: WorkingRuleScope | 'default';
}

export interface BlockedEmployeeInfo {
  employeeId: string;
  reason: string;
}

export interface DemandEligibility {
  demand: EngineDemand;
  assignedEmployeeIds: string[];
  eligibleEmployeeIds: string[];
  blockedEmployees: BlockedEmployeeInfo[];
  eligibleAssignmentsByEmployee: Record<string, EngineAssignment[]>;
}

export interface DemandCoverageMetric {
  date: string;
  brandProcessId: string;
  brandId: string;
  processId: string;
  isOpen: boolean;
  requiredMinStaff: number;
  assignedPool: number;
  eligiblePool: number;
  assignableCapacity: number;
  actualCoverage: number;
  gap: number;
  status: 'met' | 'understaffed' | 'closed';
  eligibleEmployeeIds: string[];
  scheduledEmployeeIds: string[];
  blockedEmployees: BlockedEmployeeInfo[];
}

export interface EngineConflict {
  fingerprint: string;
  type: ConflictType;
  severity: ConflictSeverity;
  rootCause?: ConflictRootCause | null;
  status: ConflictStatus;
  date: string;
  brandProcessId?: string | null;
  brandId?: string | null;
  processId?: string | null;
  employeeId?: string | null;
  requiredStaffing?: number;
  assignedPool?: number;
  eligiblePool?: number;
  assignableCapacity?: number;
  actualCoverage?: number;
  eligibleEmployeeIds: string[];
  scheduledEmployeeIds: string[];
  blockedEmployees: BlockedEmployeeInfo[];
  explanation: string;
  suggestions: SuggestedActionDto[];
}

export interface EngineDiagnostics {
  engineVersion: string;
  nodesVisited: number;
  searchBudgetNodes: number;
  truncated: boolean;
  weeklyOffQuotaWarnings: number;
  repairedGaps: number;
  totalDemands: number;
  openDemands: number;
  metDemands: number;
  understaffedDemands: number;
}

export interface EngineGenerateResult {
  entries: EngineRosterEntry[];
  demands: EngineDemand[];
  coverage: DemandCoverageMetric[];
  conflicts: EngineConflict[];
  truncated: boolean;
  diagnostics: EngineDiagnostics;
  inputHash: string;
  contentHash: string;
}

export interface EngineValidationResult {
  valid: boolean;
  blockingConflictCount: number;
  warningCount: number;
  conflicts: EngineConflict[];
  coverage: DemandCoverageMetric[];
  inputHash: string;
  contentHash: string;
}

export interface AffectedScopeRequest {
  employeeIds?: string[];
  dates?: string[];
  brandProcessIds?: string[];
}

export interface AffectedScopeResult {
  employeeIds: string[];
  dates: string[];
  brandProcessIds: string[];
}

export interface EngineActionInput {
  actionType:
    | 'RECALL_FROM_OFF'
    | 'ASSIGN_BACKUP'
    | 'ADD_ASSIGNMENT'
    | 'CANCEL_OR_SHIFT_LEAVE'
    | 'REDUCE_MIN_STAFF'
    | 'CLOSE_DAY';
  params: Record<string, unknown>;
}
