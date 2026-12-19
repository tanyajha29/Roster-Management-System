'use client'

import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  Eye,
  Info,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react'
import React, { useCallback, useEffect, useState } from 'react'
import {
  conflictsApi,
  employeesApi,
  isOrgAdminRole,
  rostersApi,
  type ActionPreviewDto,
  type ConflictDto,
  type EmployeeDto,
  type RosterSummaryDto,
  type UserSummary,
} from '@/src/services/api'
import { ConfirmDialog, ErrorBanner, getErrorMessage, PageHeading, StatusBadge } from './ui-primitives'

function formatBlockReason(reason: string): string {
  const normalized = reason.trim().toLowerCase()
  const known: Record<string, string> = {
    fixed_weekly_off: 'Fixed weekly off',
    preferred_weekly_off: 'Preferred weekly off',
    approved_leave: 'Approved leave',
    leave: 'Approved leave',
    approved_comp_off: 'Approved comp-off',
    comp_off: 'Approved comp-off',
    approved_unavailability: 'Approved unavailability',
    unavailable_date: 'Unavailable date',
    unavailability: 'Approved unavailability',
    outside_employment_dates: 'Outside employment dates',
    inactive_employee: 'Inactive employee',
    already_scheduled: 'Scheduled elsewhere on this date',
    max_assignments_reached: 'Daily assignment limit reached',
    exclusive_assignment: 'Exclusive assignment conflict',
    no_effective_assignment: 'No active assignment on this date',
    holiday: 'Holiday closure',
  }
  if (known[normalized]) return known[normalized]
  const spaced = reason.replaceAll('_', ' ').trim()
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : 'Unavailable'
}

function getRestrictionStatus(reason: string): string {
  const normalized = reason.trim().toLowerCase()
  if (normalized.includes('leave') || normalized.includes('comp_off')) return 'On approved leave'
  if (normalized.includes('weekly_off')) return 'Weekly off'
  if (normalized.includes('unavail')) return 'Unavailable'
  if (normalized.includes('holiday')) return 'Holiday'
  if (normalized.includes('already_scheduled') || normalized.includes('max_assignments')) return 'At daily limit'
  return 'Restricted on date'
}

function getNamedLabel(
  entity: string | { _id: string; code?: string; name?: string } | null | undefined,
  fallback: string,
): string {
  if (!entity) return fallback
  if (typeof entity === 'object') return entity.name || entity.code || entity._id
  return entity
}

export function getConflictTitle(c: Pick<ConflictDto, 'rootCause' | 'type' | 'requiredStaffing' | 'eligiblePool'>): string {
  const req = c.requiredStaffing ?? 0
  const eligible = c.eligiblePool ?? 0
  switch (c.rootCause) {
    case 'insufficient_eligible':
      if (eligible > 0 && eligible < req) return 'Insufficient Eligible Employees'
      return 'Insufficient Eligible Employees'
    case 'temporary_unavailability':
      return 'Temporary Employee Unavailability'
    case 'schedule_caused_gap':
      return 'Staff Committed to Other Shifts'
    case 'allocation_conflict':
      return 'Shift Allocation Conflict'
    default:
      break
  }
  if (c.type === 'HARD_CONSTRAINT_VIOLATION') return 'Scheduling Rule Conflict'
  if (c.type === 'SOFT_QUOTA_WARNING') return 'Scheduling Preference Warning'
  return 'Staffing Coverage Gap'
}

function getRootCauseLabel(c: ConflictDto): string {
  switch (c.rootCause) {
    case 'insufficient_eligible':
      return 'No eligible employees available to cover this shift'
    case 'temporary_unavailability':
      return 'Assigned employee is temporarily unavailable'
    case 'schedule_caused_gap':
      return 'Eligible employees are already scheduled elsewhere'
    case 'allocation_conflict':
      return 'Conflicting shift or assignment restriction'
    default:
      if (c.type === 'HARD_CONSTRAINT_VIOLATION') return 'Hard scheduling constraint violated'
      if (c.type === 'SOFT_QUOTA_WARNING') return 'Soft preference or workload notice'
      return 'Required headcount exceeds scheduled coverage'
  }
}

function buildProblemSummary(c: ConflictDto, brandName: string, processName: string): string {
  const scopeLabel = processName ? `${brandName} — ${processName}` : brandName
  const req = c.requiredStaffing ?? 0
  const assigned = c.assignedPool ?? 0
  const eligible = c.eligiblePool ?? 0
  const capacity = c.assignableCapacity ?? 0
  const scheduled = c.actualCoverage ?? 0

  if (c.type !== 'COVERAGE_GAP') {
    const kind = c.severity === 'blocking' ? 'scheduling rule conflict' : 'scheduling warning'
    return `There is a ${kind} for ${scopeLabel} on ${c.date} that requires manager review.`
  }

  if (assigned === 0) {
    return `There's a staffing coverage problem for ${scopeLabel} on ${c.date}. ${req} employee${req === 1 ? ' is' : 's are'} required, but no employees are currently assigned to this service.`
  }
  if (eligible === 0) {
    return `There's a staffing coverage problem for ${scopeLabel} on ${c.date}. ${req} employee${req === 1 ? ' is' : 's are'} required, but no eligible employees are currently available to work.`
  }
  if (eligible < req) {
    return `There's a staffing coverage shortfall for ${scopeLabel} on ${c.date}. ${req} employee${req === 1 ? ' is' : 's are'} required, and only ${eligible} eligible employee${eligible === 1 ? ' is' : 's are'} available.`
  }
  if (capacity < req) {
    return `There's a staffing capacity problem for ${scopeLabel} on ${c.date}. ${eligible} eligible employee${eligible === 1 ? ' exists' : 's exist'}, but only ${capacity} can be scheduled alongside other active commitments.`
  }
  return `There's a staffing coverage gap for ${scopeLabel} on ${c.date}. ${scheduled} of ${req} required employee${req === 1 ? '' : 's'} are currently scheduled.`
}

function buildWhyDetails(
  c: ConflictDto,
  employeeById: Record<string, EmployeeDto>,
): {
  summary: string
  rootCauseLabel: string
  affectedNames: string
  availabilityStatus: string
  schedulingImpact: string
} {
  const req = c.requiredStaffing ?? 0
  const assigned = c.assignedPool ?? 0
  const eligible = c.eligiblePool ?? 0
  const capacity = c.assignableCapacity ?? 0
  const scheduled = c.actualCoverage ?? 0
  const blocked = c.blockedEmployees ?? []
  const uniqueReasons = Array.from(new Set(blocked.map((b) => formatBlockReason(b.reason))))
  const reasonText = uniqueReasons.length > 0 ? uniqueReasons.join(', ') : ''

  const resolvedNames = blocked.map((b) => {
    const emp = employeeById[b.employeeId]
    return emp ? `${emp.name}${emp.employeeCode ? ` (${emp.employeeCode})` : ''}` : null
  })
  const knownNames = resolvedNames.filter((n): n is string => Boolean(n))
  const affectedNames =
    knownNames.length > 0
      ? knownNames.join(', ')
      : blocked.length > 0
        ? `${blocked.length} assigned employee${blocked.length === 1 ? '' : 's'}`
        : assigned === 0
          ? 'None assigned yet'
          : 'Not specified'

  const availabilityStatus =
    reasonText || (assigned === 0 ? 'No active process assignment' : 'Available pool exhausted')

  let summary = ''
  if (c.type !== 'COVERAGE_GAP') {
    summary =
      c.severity === 'blocking'
        ? 'A mandatory scheduling constraint prevents this roster entry from validating until corrected.'
        : 'A soft scheduling preference could not be fully satisfied on this date.'
  } else if (c.rootCause === 'temporary_unavailability') {
    summary = `No eligible backup employee was available on ${c.date}. ${
      blocked.length > 0
        ? `${blocked.length === 1 ? 'The assigned employee is' : `${blocked.length} assigned employees are`} currently marked as unavailable due to ${reasonText.toLowerCase()}.`
        : 'Assigned staff are temporarily unavailable on this date.'
    }`
  } else if (c.rootCause === 'insufficient_eligible') {
    if (assigned === 0) {
      summary = `No employees have an active assignment linking them to this client service on ${c.date}, leaving zero eligible candidates.`
    } else if (eligible === 0) {
      summary = `No eligible employees were available for this shift. ${
        blocked.length === 1
          ? `The assigned employee is currently marked as unavailable due to ${reasonText.toLowerCase()}.`
          : reasonText
            ? `All ${assigned} assigned employees are blocked on this date (${reasonText.toLowerCase()}).`
            : `All ${assigned} assigned employees cannot be scheduled on this date.`
      }`
    } else {
      summary = `Only ${eligible} of ${assigned} assigned employee${assigned === 1 ? '' : 's'} remain eligible on ${c.date}${
        reasonText ? ` because of ${reasonText.toLowerCase()}` : ''
      }, which is below the ${req} required.`
    }
  } else if (c.rootCause === 'schedule_caused_gap') {
    summary = `${eligible} eligible employee${eligible === 1 ? ' is' : 's are'} qualified for this service, but ${
      capacity === 0 ? 'all capacity is' : 'remaining capacity is'
    } consumed by other scheduled client commitments or daily shift limits.`
  } else {
    summary = `Scheduled staffing (${scheduled}) is below the required minimum (${req}) for ${c.date} under current assignments and availability rules.`
  }

  const schedulingImpact =
    c.type === 'COVERAGE_GAP'
      ? `${scheduled} of ${req} required employee${req === 1 ? '' : 's'} scheduled (${Math.max(0, req - scheduled)} short)`
      : c.severity === 'blocking'
        ? 'Blocks roster publication until resolved'
        : 'Advisory warning (does not block publishing)'

  return {
    summary,
    rootCauseLabel: getRootCauseLabel(c),
    affectedNames,
    availabilityStatus,
    schedulingImpact,
  }
}

function getActionPresentation(
  s: ConflictDto['suggestions'][number],
  c: ConflictDto,
): { title: string; description: string } {
  switch (s.actionType) {
    case 'ASSIGN_BACKUP':
    case 'ADD_ASSIGNMENT':
      return {
        title: 'Assign a Backup Employee',
        description:
          'Find another eligible employee with the required skills and availability to cover this shift.',
      }
    case 'RECALL_FROM_OFF':
      return {
        title: 'Review Employee Availability',
        description: `Review the employee's weekly off or availability restrictions for ${c.date} and determine whether an alternative assignment is possible.`,
      }
    case 'CANCEL_OR_SHIFT_LEAVE':
      return {
        title: 'Review Leave & Shift Coverage',
        description: `Check whether another assigned team member can cover ${c.date} or if the planned time off is changing.`,
      }
    case 'REDUCE_MIN_STAFF':
      return {
        title: 'Adjust Minimum Staffing for Date',
        description: `Lower the minimum staffing target for ${c.date} if this service can safely operate with reduced coverage.`,
      }
    case 'CLOSE_DAY':
      return {
        title: 'Close Service for This Date',
        description: `Mark this client service closed on ${c.date} so no staffing coverage is required on this day.`,
      }
    default:
      return {
        title: s.title,
        description: s.description || 'Preview the projected staffing impact before applying changes.',
      }
  }
}

export function ConflictsView({
  user,
  month,
  notify,
}: {
  user: UserSummary
  month: string
  notify: (msg: string) => void
}) {
  const [rosters, setRosters] = useState<RosterSummaryDto[]>([])
  const [selectedRosterId, setSelectedRosterId] = useState('')
  const [conflicts, setConflicts] = useState<ConflictDto[]>([])
  const [filteredTotal, setFilteredTotal] = useState<number | null>(null)
  const [rosterTotals, setRosterTotals] = useState<{
    all: number | null
    openBlocking: number | null
    openWarning: number | null
    resolved: number | null
  }>({ all: null, openBlocking: null, openWarning: null, resolved: null })
  const [employeeById, setEmployeeById] = useState<Record<string, EmployeeDto>>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [severityFilter, setSeverityFilter] = useState<'all' | 'blocking' | 'warning'>('all')
  const [statusFilter, setStatusFilter] = useState<'open' | 'resolved' | 'acknowledged' | 'all'>('open')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [preview, setPreview] = useState<ActionPreviewDto | null>(null)
  const [pendingAction, setPendingAction] = useState<{
    actionType: string
    params: Record<string, unknown>
    title: string
  } | null>(null)
  const [busyAction, setBusyAction] = useState(false)
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false)

  const isManager = isOrgAdminRole(user.role)

  useEffect(() => {
    const controller = new AbortController()
    employeesApi
      .list({ limit: 500 }, controller.signal)
      .then((res) => {
        const map: Record<string, EmployeeDto> = {}
        for (const emp of res.data) map[emp._id] = emp
        setEmployeeById(map)
      })
      .catch(() => {
        // Non-manager roles or transient fetch failures fall back cleanly to IDs
      })
    return () => controller.abort()
  }, [])

  const loadRostersAndConflicts = useCallback(
    async (rosterOverrideId?: string, signal?: AbortSignal) => {
      setLoading(true)
      setError('')
      try {
        const rostersRes = await rostersApi.list({ month, limit: 20 }, signal)
        let list = rostersRes.data
        if (list.length === 0) {
          const allRes = await rostersApi.list({ limit: 20 }, signal)
          list = allRes.data
        }
        setRosters(list)
        const targetId =
          rosterOverrideId ||
          (selectedRosterId && list.some((r) => r._id === selectedRosterId) ? selectedRosterId : list[0]?._id || '')
        setSelectedRosterId(targetId)

        if (!targetId) {
          setConflicts([])
          setFilteredTotal(0)
          setRosterTotals({ all: 0, openBlocking: 0, openWarning: 0, resolved: 0 })
          setSelectedId(null)
          return
        }

        const [cRes, allCountRes, blockingCountRes, warningCountRes, resolvedCountRes] = await Promise.all([
          conflictsApi.list(
            {
              rosterId: targetId,
              limit: 200,
              severity: severityFilter === 'all' ? undefined : severityFilter,
              status: statusFilter === 'all' ? undefined : statusFilter,
            },
            signal,
          ),
          conflictsApi.list({ rosterId: targetId, limit: 1 }, signal),
          conflictsApi.list({ rosterId: targetId, severity: 'blocking', status: 'open', limit: 1 }, signal),
          conflictsApi.list({ rosterId: targetId, severity: 'warning', status: 'open', limit: 1 }, signal),
          conflictsApi.list({ rosterId: targetId, status: 'resolved', limit: 1 }, signal),
        ])

        setConflicts(cRes.data)
        setFilteredTotal(cRes.meta?.pagination?.total ?? cRes.data.length)
        setRosterTotals({
          all: allCountRes.meta?.pagination?.total ?? cRes.data.length,
          openBlocking: blockingCountRes.meta?.pagination?.total ?? null,
          openWarning: warningCountRes.meta?.pagination?.total ?? null,
          resolved: resolvedCountRes.meta?.pagination?.total ?? null,
        })
        setSelectedId((prev) => (prev && cRes.data.some((c) => c._id === prev) ? prev : cRes.data[0]?._id ?? null))
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setError(getErrorMessage(err, 'Failed to load conflicts'))
      } finally {
        setLoading(false)
      }
    },
    [month, selectedRosterId, severityFilter, statusFilter],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadRostersAndConflicts(undefined, controller.signal)
    return () => controller.abort()
  }, [loadRostersAndConflicts])

  const activeRoster = rosters.find((r) => r._id === selectedRosterId) ?? null
  const activeConflict = conflicts.find((c) => c._id === selectedId) ?? null

  const blockingCount =
    rosterTotals.openBlocking ?? conflicts.filter((c) => c.severity === 'blocking' && c.status === 'open').length
  const warningCount =
    rosterTotals.openWarning ?? conflicts.filter((c) => c.severity === 'warning' && c.status === 'open').length
  const resolvedInListCount = conflicts.filter((c) => c.status === 'resolved').length

  const handlePreviewAction = async (s: ConflictDto['suggestions'][number]) => {
    if (!activeRoster || !isManager) return
    setBusyAction(true)
    setError('')
    try {
      const res = await conflictsApi.previewAction(activeRoster._id, {
        expectedRevision: activeRoster.revision,
        actionType: s.actionType,
        params: s.params,
      })
      setPreview(res.data)
      setPendingAction({ actionType: s.actionType, params: s.params, title: s.title })
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to preview action'))
    } finally {
      setBusyAction(false)
    }
  }

  const handleApplyAction = async () => {
    if (!activeRoster || !pendingAction || !isManager) return
    setBusyAction(true)
    setError('')
    try {
      await conflictsApi.applyAction(activeRoster._id, {
        expectedRevision: activeRoster.revision,
        actionType: pendingAction.actionType,
        params: pendingAction.params,
        confirmed: true,
      })
      setConfirmApplyOpen(false)
      setPreview(null)
      setPendingAction(null)
      notify('Action applied and roster revalidated')
      await loadRostersAndConflicts(activeRoster._id)
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to apply suggested action'))
    } finally {
      setBusyAction(false)
    }
  }

  const handleRevalidate = async () => {
    if (!activeRoster || !isManager) return
    setBusyAction(true)
    setError('')
    try {
      const res = await rostersApi.revalidate(activeRoster._id)
      notify(
        res.data.validation.valid
          ? 'Revalidation passed with 0 blocking conflicts'
          : `Revalidated: ${res.data.validation.blockingConflictCount} blocking conflict(s) remain`,
      )
      await loadRostersAndConflicts(activeRoster._id)
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to revalidate roster'))
    } finally {
      setBusyAction(false)
    }
  }

  const handleAcknowledgeWarning = async (c: ConflictDto) => {
    if (!isManager) return
    setBusyAction(true)
    setError('')
    try {
      await conflictsApi.resolve(c._id, 'acknowledged', 'Acknowledged by manager')
      notify('Warning acknowledged')
      await loadRostersAndConflicts(activeRoster?._id)
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to update conflict status'))
    } finally {
      setBusyAction(false)
    }
  }

  const totalConflictsCount = rosterTotals.all ?? conflicts.length
  const matchingCount = filteredTotal ?? conflicts.length
  const filtersActive = severityFilter !== 'all' || statusFilter !== 'open'

  const activeBrandName = activeConflict ? getNamedLabel(activeConflict.brandId, 'Unassigned client') : ''
  const activeProcessName = activeConflict ? getNamedLabel(activeConflict.processId, '') : ''
  const activeBrandCode =
    activeConflict && typeof activeConflict.brandId === 'object' && activeConflict.brandId?.code
      ? ` (${activeConflict.brandId.code})`
      : ''
  const activeWhy = activeConflict ? buildWhyDetails(activeConflict, employeeById) : null
  const activeStatusLabel = activeConflict
    ? activeConflict.status.charAt(0).toUpperCase() + activeConflict.status.slice(1)
    : ''

  return (
    <>
      <PageHeading
        eyebrow="ROSTER HEALTH"
        title="Conflict center"
        description="Understand coverage shortfalls, identify unavailable staff, and preview corrective actions before revalidating."
        secondary={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <select
              className="filter-select"
              value={selectedRosterId}
              onChange={(e) => {
                setSelectedRosterId(e.target.value)
                setPreview(null)
                setPendingAction(null)
              }}
              aria-label="Select roster"
            >
              {rosters.map((r) => (
                <option key={r._id} value={r._id}>
                  {r.month} · v{r.version} ({r.status})
                </option>
              ))}
            </select>
            {isManager && activeRoster && (
              <button className="btn btn-outline" onClick={handleRevalidate} disabled={busyAction}>
                <ShieldCheck size={15} /> Revalidate
              </button>
            )}
            <button
              className="btn btn-outline"
              onClick={() => void loadRostersAndConflicts()}
              disabled={loading}
              aria-label="Refresh conflicts"
              title="Refresh conflicts"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        }
      />

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="conflict-kpis">
        <div className="panel conflict-kpi-card">
          <span className="conflict-symbol blocking">
            <AlertTriangle size={18} />
          </span>
          <div className="conflict-kpi-copy">
            <span>Blocking conflicts</span>
            <strong>{blockingCount}</strong>
            <small>Must be resolved before publishing</small>
          </div>
        </div>
        <div className="panel conflict-kpi-card">
          <span className="conflict-symbol warning">
            <AlertTriangle size={18} />
          </span>
          <div className="conflict-kpi-copy">
            <span>Warnings</span>
            <strong>{warningCount}</strong>
            <small>Non-blocking advisory notices</small>
          </div>
        </div>
        <div className="panel conflict-kpi-card">
          <span className="conflict-symbol resolved">
            <Check size={18} />
          </span>
          <div className="conflict-kpi-copy">
            <span>Resolved in list</span>
            <strong>{resolvedInListCount}</strong>
            <small>
              {rosterTotals.resolved !== null ? `${rosterTotals.resolved} resolved across roster` : 'Cleared issues shown'}
            </small>
          </div>
        </div>
      </div>

      <div className="conflict-workspace">
        <section className="panel conflict-table-panel">
          <div className="panel-head">
            <div>
              <h2>Roster conflicts</h2>
              <p>
                {activeRoster
                  ? `${activeRoster.month} v${activeRoster.version} · rev ${activeRoster.revision} · ${totalConflictsCount} total`
                  : 'No roster available'}
              </p>
            </div>
            <div className="filter-row">
              {(['all', 'blocking', 'warning'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`filter-chip ${severityFilter === f ? 'selected' : ''}`}
                  aria-pressed={severityFilter === f}
                  onClick={() => {
                    setSeverityFilter(f)
                    setPreview(null)
                    setPendingAction(null)
                  }}
                >
                  {f === 'all' ? 'All severities' : f === 'blocking' ? 'Blocking' : 'Warning'}
                </button>
              ))}
              <select
                className="filter-select"
                value={statusFilter}
                aria-label="Filter by conflict status"
                onChange={(e) => {
                  setStatusFilter(e.target.value as 'open' | 'resolved' | 'acknowledged' | 'all')
                  setPreview(null)
                  setPendingAction(null)
                }}
              >
                <option value="open">Open</option>
                <option value="resolved">Resolved</option>
                <option value="acknowledged">Acknowledged</option>
                <option value="all">All statuses</option>
              </select>
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Conflict &amp; area</th>
                  <th>Date</th>
                  <th>Coverage</th>
                  <th>Severity</th>
                  <th aria-label="Select" />
                </tr>
              </thead>
              <tbody>
                {conflicts.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="muted-cell" style={{ textAlign: 'center', padding: 34 }}>
                      {loading ? (
                        'Loading conflicts...'
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                          <span>No conflicts match the selected filters.</span>
                          {filtersActive && (
                            <button
                              type="button"
                              className="btn btn-outline btn-small"
                              onClick={() => {
                                setSeverityFilter('all')
                                setStatusFilter('open')
                              }}
                            >
                              Reset filters
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ) : (
                  conflicts.map((c) => {
                    const brandName = getNamedLabel(c.brandId, '—')
                    const procName = getNamedLabel(c.processId, '')
                    const req = c.requiredStaffing ?? 0
                    const act = c.actualCoverage ?? 0
                    const elig = c.eligiblePool ?? 0
                    const cap = c.assignableCapacity ?? 0
                    const isSelected = selectedId === c._id
                    const selectRow = () => {
                      setSelectedId(c._id)
                      setPreview(null)
                      setPendingAction(null)
                    }
                    return (
                      <tr
                        key={c._id}
                        tabIndex={0}
                        aria-selected={isSelected}
                        className={`conflict-list-row ${isSelected ? 'row-selected' : ''}`}
                        onClick={selectRow}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            selectRow()
                          }
                        }}
                      >
                        <td>
                          <div className="issue-cell">
                            <span
                              className={`conflict-symbol ${
                                c.status === 'resolved'
                                  ? 'resolved'
                                  : c.severity === 'blocking'
                                    ? 'blocking'
                                    : 'warning'
                              }`}
                            >
                              {c.status === 'resolved' ? <Check size={15} /> : <AlertTriangle size={15} />}
                            </span>
                            <span>
                              <b>{getConflictTitle(c)}</b>
                              <small>
                                {brandName}
                                {procName ? ` · ${procName}` : ''}
                              </small>
                            </span>
                          </div>
                        </td>
                        <td style={{ fontVariantNumeric: 'tabular-nums' }}>{c.date}</td>
                        <td>
                          {c.type === 'COVERAGE_GAP' ? (
                            <>
                              <b className={act < req ? 'coverage-bad' : 'coverage-good'}>
                                {act}/{req} scheduled
                              </b>
                              <small className="subcell">
                                {elig} eligible · {cap} capacity
                              </small>
                            </>
                          ) : (
                            <span className="muted-cell">
                              {c.type === 'HARD_CONSTRAINT_VIOLATION' ? 'Rule check' : 'Advisory'}
                            </span>
                          )}
                        </td>
                        <td>
                          <StatusBadge
                            value={
                              c.status === 'open'
                                ? c.severity === 'blocking'
                                  ? 'Blocking'
                                  : 'Warning'
                                : c.status.charAt(0).toUpperCase() + c.status.slice(1)
                            }
                          />
                        </td>
                        <td>
                          <ArrowRight size={15} className="row-arrow" />
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
          <div className="table-bottom">
            <span>
              Showing {conflicts.length}
              {matchingCount > conflicts.length ? ` of ${matchingCount} matching` : ''} conflict(s)
              {totalConflictsCount !== matchingCount ? ` · ${totalConflictsCount} total in roster` : ''}
            </span>
            <span style={{ textTransform: 'capitalize' }}>Roster: {activeRoster?.status || '—'}</span>
          </div>
        </section>

        <section className="panel conflict-detail">
          {activeConflict && activeWhy ? (
            <>
              <div className="detail-top">
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                  <StatusBadge value={activeConflict.severity === 'blocking' ? 'BLOCKING' : 'WARNING'} />
                  {activeConflict.status !== 'open' && <StatusBadge value={activeStatusLabel} />}
                </div>
                <span className="conflict-ref-id" title={`Conflict reference ${activeConflict._id}`}>
                  ID: {activeConflict.fingerprint.slice(0, 8)}
                </span>
              </div>

              <h2>{getConflictTitle(activeConflict)}</h2>
              <div className="conflict-header-meta">
                <span>
                  {activeBrandName}
                  {activeBrandCode}
                  {activeProcessName ? ` · ${activeProcessName}` : ''}
                </span>
                <span>Date: {activeConflict.date}</span>
                <span>Status: {activeStatusLabel}</span>
              </div>

              <div className="conflict-problem-box">
                <div className="conflict-problem-head">
                  <Info size={16} />
                  <span>What is the problem?</span>
                </div>
                <p>{buildProblemSummary(activeConflict, activeBrandName, activeProcessName)}</p>
              </div>

              {activeConflict.type === 'COVERAGE_GAP' && (
                <div className="detail-section">
                  <div className="detail-section-head">
                    <h3>Staffing Overview</h3>
                    <span>{activeConflict.date}</span>
                  </div>
                  <div className="staffing-grid">
                    <div className="staffing-metric">
                      <span>Required</span>
                      <strong>{activeConflict.requiredStaffing ?? 0}</strong>
                      <small>Employees needed</small>
                    </div>
                    <div className="staffing-metric">
                      <span>Assigned</span>
                      <strong>{activeConflict.assignedPool ?? 0}</strong>
                      <small>Currently assigned</small>
                    </div>
                    <div
                      className={`staffing-metric ${
                        (activeConflict.eligiblePool ?? 0) === 0 ? 'metric-critical' : ''
                      }`}
                    >
                      <span>Eligible</span>
                      <strong>{activeConflict.eligiblePool ?? 0}</strong>
                      <small>Qualified &amp; available</small>
                    </div>
                    <div
                      className={`staffing-metric ${
                        (activeConflict.assignableCapacity ?? 0) === 0 ? 'metric-critical' : ''
                      }`}
                    >
                      <span>Capacity</span>
                      <strong>{activeConflict.assignableCapacity ?? 0}</strong>
                      <small>Available capacity</small>
                    </div>
                    <div
                      className={`staffing-metric ${
                        (activeConflict.actualCoverage ?? 0) < (activeConflict.requiredStaffing ?? 0)
                          ? 'metric-critical'
                          : ''
                      }`}
                    >
                      <span>Scheduled</span>
                      <strong>{activeConflict.actualCoverage ?? 0}</strong>
                      <small>Successfully scheduled</small>
                    </div>
                  </div>
                </div>
              )}

              <div className="detail-section">
                <h3>Why this conflict occurred</h3>
                <p>{activeWhy.summary}</p>
                <div className="why-facts">
                  <div className="why-fact-row">
                    <span>Root cause</span>
                    <b>{activeWhy.rootCauseLabel}</b>
                  </div>
                  <div className="why-fact-row">
                    <span>Affected employee</span>
                    <b>{activeWhy.affectedNames}</b>
                  </div>
                  <div className="why-fact-row">
                    <span>Availability status</span>
                    <b>{activeWhy.availabilityStatus}</b>
                  </div>
                  <div className="why-fact-row">
                    <span>Scheduling impact</span>
                    <b>{activeWhy.schedulingImpact}</b>
                  </div>
                </div>
              </div>

              {activeConflict.blockedEmployees?.length > 0 && (
                <div className="detail-section">
                  <div className="detail-section-head">
                    <h3>Affected Employees</h3>
                    <span>{activeConflict.blockedEmployees.length} affected</span>
                  </div>
                  <div className="affected-list">
                    {activeConflict.blockedEmployees.map((b, idx) => {
                      const emp = employeeById[b.employeeId]
                      return (
                        <div className="affected-card" key={`${b.employeeId}-${idx}`}>
                          <div className="affected-card-main">
                            <div className="affected-card-name">
                              <b>{emp ? emp.name : 'Employee details unavailable'}</b>
                              {emp?.employeeCode ? (
                                <span className="code-tag">{emp.employeeCode}</span>
                              ) : (
                                <span className="code-tag">Ref {b.employeeId.slice(-6)}</span>
                              )}
                            </div>
                            <span className="affected-card-meta">
                              Reason: {formatBlockReason(b.reason)}
                              {emp?.region ? ` · Region: ${emp.region}` : ''}
                            </span>
                          </div>
                          <span className="affected-status-pill">{getRestrictionStatus(b.reason)}</span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {activeConflict.employeeId && !activeConflict.blockedEmployees?.length && (
                <div className="detail-section">
                  <div className="detail-section-head">
                    <h3>Affected Employees</h3>
                    <span>1 affected</span>
                  </div>
                  <div className="affected-list">
                    {(() => {
                      const rawEmp = activeConflict.employeeId
                      const empId = typeof rawEmp === 'object' ? rawEmp._id : rawEmp
                      const empObj = typeof rawEmp === 'object' ? rawEmp : employeeById[empId]
                      return (
                        <div className="affected-card">
                          <div className="affected-card-main">
                            <div className="affected-card-name">
                              <b>{empObj ? empObj.name : 'Employee details unavailable'}</b>
                              {empObj?.employeeCode ? (
                                <span className="code-tag">{empObj.employeeCode}</span>
                              ) : (
                                <span className="code-tag">Ref {empId.slice(-6)}</span>
                              )}
                            </div>
                            <span className="affected-card-meta">
                              Restriction on {activeConflict.date}
                            </span>
                          </div>
                          <span className="affected-status-pill">
                            {activeConflict.severity === 'blocking' ? 'Rule restriction' : 'Preference notice'}
                          </span>
                        </div>
                      )
                    })()}
                  </div>
                </div>
              )}

              <div className="detail-section">
                <div className="detail-section-head">
                  <h3>Recommended Actions</h3>
                  {activeConflict.suggestions?.length ? (
                    <span>{activeConflict.suggestions.length} option{activeConflict.suggestions.length === 1 ? '' : 's'}</span>
                  ) : null}
                </div>
                {activeConflict.suggestions?.length ? (
                  <div className="action-list">
                    {activeConflict.suggestions.map((s, idx) => {
                      const actionCopy = getActionPresentation(s, activeConflict)
                      return (
                        <div className="action-card" key={`${s.actionType}-${idx}`}>
                          <div className="action-card-copy">
                            <span className="action-card-icon">
                              {s.scope === 'roster' ? <CalendarDays size={16} /> : <Users size={16} />}
                            </span>
                            <div>
                              <b>{actionCopy.title}</b>
                              <p>{actionCopy.description}</p>
                            </div>
                          </div>
                          {isManager && activeRoster?.status !== 'published' && (
                            <button
                              type="button"
                              className="btn btn-outline btn-small"
                              disabled={busyAction}
                              onClick={() =>
                                void handlePreviewAction({
                                  ...s,
                                  title: actionCopy.title,
                                })
                              }
                            >
                              <Eye size={14} /> Preview
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <p>No automated suggestions are available for this conflict. Update the draft roster or team assignments directly.</p>
                )}
              </div>

              {preview && pendingAction && (
                <div className="preview-card" role="status" aria-live="polite">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div style={{ display: 'flex', gap: 7, alignItems: 'center', fontWeight: 600 }}>
                      <CheckCircle2 size={16} /> Preview only (not yet applied): {pendingAction.title}
                    </div>
                  </div>
                  <div>
                    <strong>Projected impact:</strong> Blocking conflicts {preview.validationDelta.beforeBlocking} →{' '}
                    {preview.validationDelta.afterBlocking} ({preview.expectedImprovement.resolvedConflicts} resolved) ·
                    Warnings {preview.validationDelta.beforeWarnings} → {preview.validationDelta.afterWarnings}
                  </div>
                  {preview.affectedDemands.length > 0 && (
                    <div>
                      <strong>Affected shifts:</strong> {preview.affectedDemands.length} demand slot(s) simulated
                    </div>
                  )}
                  {preview.potentialNewGaps.length > 0 && (
                    <div style={{ color: '#A8493D', fontWeight: 600 }}>
                      Caution: This change may introduce {preview.potentialNewGaps.length} new coverage gap(s) elsewhere ({preview.potentialNewGaps[0]?.explanation}).
                    </div>
                  )}
                  {preview.warnings.length > 0 && (
                    <div>
                      <strong>Notes:</strong> {preview.warnings.join(' · ')}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ flex: 1 }}
                      disabled={busyAction}
                      onClick={() => setConfirmApplyOpen(true)}
                    >
                      Apply action &amp; revalidate
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline"
                      disabled={busyAction}
                      onClick={() => {
                        setPreview(null)
                        setPendingAction(null)
                      }}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

              {isManager && activeConflict.severity === 'warning' && activeConflict.status === 'open' && (
                <button
                  type="button"
                  className="btn btn-outline full"
                  disabled={busyAction}
                  onClick={() => void handleAcknowledgeWarning(activeConflict)}
                >
                  Acknowledge warning
                </button>
              )}
            </>
          ) : (
            <div className="empty-detail">
              <AlertTriangle size={26} />
              <b>Select a conflict</b>
              <span>Choose a row from the list to see what went wrong, who is affected, and recommended next steps.</span>
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={confirmApplyOpen}
        title="Confirm suggested action"
        description={`Apply "${pendingAction?.title || ''}" to roster ${activeRoster?.month || ''} v${activeRoster?.version || ''}? This updates the roster/master data and triggers backend revalidation.`}
        confirmLabel="Apply & revalidate"
        busy={busyAction}
        onConfirm={() => void handleApplyAction()}
        onCancel={() => setConfirmApplyOpen(false)}
      />
    </>
  )
}
