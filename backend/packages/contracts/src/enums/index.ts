export const USER_ROLES = ['owner', 'admin', 'manager', 'pod_lead', 'employee', 'individual'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ORG_ADMIN_ROLES: readonly UserRole[] = ['owner', 'admin', 'manager'];

export const REGISTRATION_ACCOUNT_TYPES = ['company_owner', 'employee', 'individual'] as const;
export type RegistrationAccountType = (typeof REGISTRATION_ACCOUNT_TYPES)[number];

export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked', 'expired'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export const ACTIVE_STATUSES = ['active', 'inactive'] as const;
export type ActiveStatus = (typeof ACTIVE_STATUSES)[number];

export const ASSIGNMENT_ROLES = ['primary', 'backup'] as const;
export type AssignmentRole = (typeof ASSIGNMENT_ROLES)[number];

export const WORKING_RULE_SCOPES = ['company', 'brand', 'brand_process'] as const;
export type WorkingRuleScope = (typeof WORKING_RULE_SCOPES)[number];

export const RULE_PRESETS = ['ALL_365', 'HOLIDAY_OFF', 'SUNDAY_HOLIDAY_OFF'] as const;
export type RulePreset = (typeof RULE_PRESETS)[number];

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const LEAVE_TYPES = ['planned', 'sick', 'casual', 'comp_off', 'other'] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];

export const HOLIDAY_SCOPES = ['company', 'brand', 'region'] as const;
export type HolidayScope = (typeof HOLIDAY_SCOPES)[number];

export const ROSTER_STATUSES = ['draft', 'validated', 'published', 'superseded', 'archived'] as const;
export type RosterStatus = (typeof ROSTER_STATUSES)[number];

export const ROSTER_ENTRY_STATUSES = ['WORK', 'OFF', 'LEAVE', 'HOLIDAY', 'UNAVAILABLE'] as const;
export type RosterEntryStatus = (typeof ROSTER_ENTRY_STATUSES)[number];

export const OFF_REASONS = [
  'FIXED_WEEKLY_OFF',
  'PREFERRED_WEEKLY_OFF',
  'WEEKLY_QUOTA_OFF',
  'HOLIDAY',
  'APPROVED_LEAVE',
  'COMP_OFF',
  'UNAVAILABLE',
  'MANUAL_OFF',
] as const;
export type OffReason = (typeof OFF_REASONS)[number];

export const ALLOCATION_TYPES = ['WORK'] as const;
export type AllocationType = (typeof ALLOCATION_TYPES)[number];

export const ALLOCATION_SOURCES = ['engine', 'repair', 'manual', 'clone'] as const;
export type AllocationSource = (typeof ALLOCATION_SOURCES)[number];

export const CONFLICT_TYPES = ['COVERAGE_GAP', 'HARD_CONSTRAINT_VIOLATION', 'SOFT_QUOTA_WARNING'] as const;
export type ConflictType = (typeof CONFLICT_TYPES)[number];

export const CONFLICT_SEVERITIES = ['blocking', 'warning'] as const;
export type ConflictSeverity = (typeof CONFLICT_SEVERITIES)[number];

export const CONFLICT_ROOT_CAUSES = [
  'insufficient_eligible',
  'schedule_caused_gap',
  'temporary_unavailability',
  'allocation_conflict',
] as const;
export type ConflictRootCause = (typeof CONFLICT_ROOT_CAUSES)[number];

export const CONFLICT_STATUSES = ['open', 'resolved', 'acknowledged'] as const;
export type ConflictStatus = (typeof CONFLICT_STATUSES)[number];

export const SUGGESTION_ACTION_TYPES = [
  'RECALL_FROM_OFF',
  'ASSIGN_BACKUP',
  'ADD_ASSIGNMENT',
  'CANCEL_OR_SHIFT_LEAVE',
  'REDUCE_MIN_STAFF',
  'CLOSE_DAY',
] as const;
export type SuggestionActionType = (typeof SUGGESTION_ACTION_TYPES)[number];

export const SUGGESTION_SCOPES = ['roster', 'master_data'] as const;
export type SuggestionScope = (typeof SUGGESTION_SCOPES)[number];

export const IMPORT_DATA_TYPES = [
  'pods',
  'employees',
  'brands',
  'processes',
  'brand_processes',
  'assignments',
  'working_rules',
  'availability',
  'leaves',
  'holidays',
] as const;
export type ImportDataType = (typeof IMPORT_DATA_TYPES)[number];

export const IMPORT_FILE_TYPES = ['csv', 'xlsx'] as const;
export type ImportFileType = (typeof IMPORT_FILE_TYPES)[number];

export const IMPORT_JOB_STATUSES = [
  'uploaded',
  'parsed',
  'validated',
  'ready',
  'importing',
  'completed',
  'partially_completed',
  'failed',
  'cancelled',
] as const;
export type ImportJobStatus = (typeof IMPORT_JOB_STATUSES)[number];

export const IMPORT_MODES = ['create_only', 'upsert_by_natural_key'] as const;
export type ImportMode = (typeof IMPORT_MODES)[number];

export const AUDIT_ACTIONS = [
  'AUTH_LOGIN',
  'AUTH_LOGOUT',
  'AUTH_REGISTER',
  'ORG_CREATE',
  'ORG_INVITE',
  'ORG_INVITE_REVOKE',
  'CREATE',
  'UPDATE',
  'DEACTIVATE',
  'GENERATE',
  'VALIDATE',
  'REVALIDATE',
  'MANUAL_EDIT',
  'REPAIR',
  'REBUILD_SCOPE',
  'CLONE',
  'PUBLISH',
  'ARCHIVE',
  'DELETE_DRAFT',
  'CONFLICT_RESOLVE',
  'ACTION_APPLY',
  'IMPORT_UPLOAD',
  'IMPORT_COMMIT',
  'IMPORT_BATCH_UPLOAD',
  'IMPORT_BATCH_COMMIT',
  'IMPORT_BATCH_ROLLBACK',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const BATCH_IMPORT_STATUSES = [
  'uploaded',
  'mapped',
  'validated',
  'ready',
  'committing',
  'completed',
  'partially_completed',
  'failed',
  'rolled_back',
  'cancelled',
] as const;
export type BatchImportStatus = (typeof BATCH_IMPORT_STATUSES)[number];

export const DETECTION_CONFIDENCES = ['high', 'medium', 'low', 'unknown'] as const;
export type DetectionConfidence = (typeof DETECTION_CONFIDENCES)[number];
