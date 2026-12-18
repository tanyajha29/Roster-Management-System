import {
  AllocationSource,
  AllocationType,
  AssignmentRole,
  ConflictRootCause,
  ConflictSeverity,
  ConflictStatus,
  ConflictType,
  ImportDataType,
  ImportFileType,
  ImportJobStatus,
  ImportMode,
  OffReason,
  RosterEntryStatus,
  RosterStatus,
  SuggestionActionType,
  SuggestionScope,
} from '../enums';

export interface AllocationDto {
  brandProcessId: string;
  brandId: string;
  processId: string;
  allocationType: AllocationType;
  role: AssignmentRole;
  shiftStart?: string | null;
  shiftEnd?: string | null;
  source: AllocationSource;
}

export interface RosterEntryDto {
  id: string;
  rosterId: string;
  employeeId: string;
  podId: string;
  date: string;
  status: RosterEntryStatus;
  offReason?: OffReason | null;
  allocations: AllocationDto[];
  source: AllocationSource;
  locked: boolean;
  note?: string | null;
  editedBy?: string | null;
  editedAt?: string | null;
}

export interface DemandCoverageDto {
  date: string;
  brandProcessId: string;
  brandId: string;
  brandCode?: string;
  brandName?: string;
  processId: string;
  processCode?: string;
  processName?: string;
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
  blockedEmployees: Array<{ employeeId: string; reason: string }>;
}

export interface SuggestedActionDto {
  actionType: SuggestionActionType;
  scope: SuggestionScope;
  title: string;
  description: string;
  params: Record<string, unknown>;
}

export interface ConflictDto {
  id: string;
  rosterId: string;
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
  blockedEmployees: Array<{ employeeId: string; reason: string }>;
  explanation: string;
  suggestions: SuggestedActionDto[];
  resolutionNote?: string | null;
  resolvedAt?: string | null;
}

export interface ValidationReportDto {
  valid: boolean;
  blockingConflictCount: number;
  warningCount: number;
  checkedAt: string;
  inputHash: string;
  contentHash: string;
  masterDataRevision: number;
  hardViolations: ConflictDto[];
  warnings: ConflictDto[];
  coverage: DemandCoverageDto[];
}

export interface ActionPreviewDto {
  actionType: SuggestionActionType;
  scope: SuggestionScope;
  feasible: boolean;
  expectedImprovement: {
    resolvedConflicts: number;
    coverageDelta: number;
  };
  affectedDemands: Array<{
    date: string;
    brandProcessId: string;
    beforeCoverage: number;
    afterCoverage: number;
    requiredMinStaff: number;
  }>;
  potentialNewGaps: ConflictDto[];
  validationDelta: {
    beforeBlocking: number;
    afterBlocking: number;
    beforeWarnings: number;
    afterWarnings: number;
  };
  warnings: string[];
}

export interface ImportRowErrorDto {
  rowNumber: number;
  field: string;
  code: string;
  message: string;
  originalValue?: string;
  suggestedCorrection?: string;
}

export interface ImportJobDto {
  id: string;
  importJobId: string;
  dataType: ImportDataType;
  originalFileName: string;
  fileType: ImportFileType;
  fileSize: number;
  uploadedBy: string;
  status: ImportJobStatus;
  sheetName?: string | null;
  detectedHeaders: string[];
  columnMapping: Record<string, string>;
  importMode?: ImportMode | null;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  skippedRows: number;
  importedRows: number;
  failedRows: number;
  errors: ImportRowErrorDto[];
  warnings: string[];
  summary?: Record<string, unknown>;
  createdAt: string;
  completedAt?: string | null;
}

export interface RosterSummaryDto {
  id: string;
  month: string;
  version: number;
  status: RosterStatus;
  revision: number;
  masterDataRevision: number;
  inputHash: string;
  contentHash: string;
  stale: boolean;
  staleReasons: string[];
  truncated: boolean;
  blockingConflictCount: number;
  warningCount: number;
  publishedAt?: string | null;
  validatedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ImpactAnalysisDto {
  masterDataRevision: number;
  affectedEmployeeIds: string[];
  affectedDates: string[];
  affectedBrandProcessIds: string[];
  affectedRosters: Array<{
    rosterId: string;
    month: string;
    version: number;
    status: RosterStatus;
    actionTaken: 'revalidated' | 'marked_stale' | 'none';
  }>;
}
