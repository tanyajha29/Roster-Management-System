'use client'

import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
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
      if (eligible > 0 && eligible < req) return 'Too few eligible employees available'
      return 'No available eligible employee'
    case 'temporary_unavailability':
      return 'Employee temporarily unavailable'
    case 'schedule_caused_gap':
      return 'Assigned employees scheduled elsewhere'
    case 'allocation_conflict':
      return 'Conflicting shift or assignment allocation'
    default:
      break
  }
  if (c.type === 'HARD_CONSTRAINT_VIOLATION') return 'Scheduling rule violation'
  if (c.type === 'SOFT_QUOTA_WARNING') return 'Scheduling preference warning'
  return 'Daily staffing coverage gap'
}

function buildWhyExplanation(c: ConflictDto, brandName: string, processName: string): string {
  const target = processName ? `${brandName} (${processName})` : brandName
  const req = c.requiredStaffing ?? 0
  const assigned = c.assignedPool ?? 0
  const eligible = c.eligiblePool ?? 0
  const capacity = c.assignableCapacity ?? 0
  const scheduled = c.actualCoverage ?? 0
  const blocked = c.blockedEmployees ?? []
  const uniqueReasons = Array.from(new Set(blocked.map((b) => formatBlockReason(b.reason).toLowerCase())))
  const reasonSummary = uniqueReasons.slice(0, 3).join(', ')

  if (c.type !== 'COVERAGE_GAP') {
    const label = c.severity === 'blocking' ? 'blocking rule violation' : 'scheduling warning'
    return c.explanation
      ? `A ${label} occurred on ${c.date} for ${target}: ${c.explanation}`
      : `A ${label} was detected on ${c.date} for ${target}.`
  }

  switch (c.rootCause) {
    case 'temporary_unavailability':
      return `Coverage for ${target} on ${c.date} is short (${scheduled} of ${req} scheduled) because ${
        blocked.length > 0
          ? `${blocked.length} assigned employee(s) are unavailable due to ${reasonSummary}`
          : 'assigned staff are temporarily unavailable'
      }, and no backup employee is available to cover.`
    case 'insufficient_eligible':
      if (assigned === 0) {
        return `Coverage cannot be met for ${target} on ${c.date} (${scheduled} of ${req} scheduled) because no employees currently have an active assignment to this process.`
      }
      if (eligible === 0) {
        return `${assigned} employee(s) are assigned to ${target}, but none are eligible on ${c.date}${
          reasonSummary ? ` (${reasonSummary})` : ''
        }. No other eligible employee is available to cover the ${req} required position(s).`
      }
      return `Only ${eligible} eligible employee(s) are available for ${target} on ${c.date}, which is below the required staffing of ${req}${
        reasonSummary ? ` after ${blocked.length} employee(s) were blocked (${reasonSummary})` : ''
      }. Currently scheduled: ${scheduled}.`
    case 'schedule_caused_gap':
      return `${eligible} eligible employee(s) exist for ${target} on ${c.date}, but ${
        capacity === 0
          ? 'none have remaining capacity'
          : `only ${capacity} slot(s) can be scheduled`
      } because they are committed to other processes or daily limits (${scheduled} of ${req} scheduled).`
    case 'allocation_conflict':
      return `An allocation constraint prevented full coverage for ${target} on ${c.date} (${scheduled} of ${req} scheduled out of ${req} required).`
    default:
      return c.explanation
        ? `${target} on ${c.date} has ${scheduled} of ${req} required employees scheduled. ${c.explanation}`
        : `${target} on ${c.date} requires ${req} employee(s), with ${eligible} eligible and ${scheduled} scheduled.`
  }
}

function getSuggestionGuidance(
  s: ConflictDto['suggestions'][number],
  c: ConflictDto,
): { scopeLabel: string; reason: string; expectedChange: string } {
  const scopeLabel = s.scope === 'roster' ? 'Draft roster change' : 'Master data change'
  const blockedCount = c.blockedEmployees?.length ?? 0
  const eligible = c.eligiblePool ?? 0
  const req = c.requiredStaffing ?? 0

  switch (s.actionType) {
    case 'ASSIGN_BACKUP':
    case 'ADD_ASSIGNMENT':
      return {
        scopeLabel,
        reason:
          eligible < req
            ? `Only ${eligible} eligible employee(s) are available against ${req} required for this brand-process.`
            : 'Additional qualified staff can prevent cross-brand capacity bottlenecks on this date.',
        expectedChange:
          s.description ||
          'Adding or activating a qualified backup assignment increases the eligible staffing pool for this process.',
      }
    case 'RECALL_FROM_OFF':
      return {
        scopeLabel,
        reason:
          blockedCount > 0
            ? `${blockedCount} assigned employee(s) are currently off or blocked on ${c.date}.`
            : `Assigned capacity on ${c.date} is insufficient without recalling an off-duty employee.`,
        expectedChange:
          s.description ||
          'Overrides the off-day on this draft roster entry so the employee can be allocated to this process.',
      }
    case 'CANCEL_OR_SHIFT_LEAVE':
      return {
        scopeLabel,
        reason: 'Approved leave is currently preventing an assigned employee from working on this date.',
        expectedChange:
          s.description || 'Adjusting or shifting the leave restores employee eligibility on this date.',
      }
    case 'REDUCE_MIN_STAFF':
      return {
        scopeLabel,
        reason: `Current eligible capacity (${eligible}) cannot satisfy the configured minimum staffing of ${req} on ${c.date}.`,
        expectedChange:
          s.description || 'Adds a date-specific staffing exception lowering required headcount on this date.',
      }
    case 'CLOSE_DAY':
      return {
        scopeLabel,
        reason: `If this brand-process does not need to operate on ${c.date}, closing the date removes the unmet demand.`,
        expectedChange:
          s.description || 'Marks the brand-process closed for this date so the scheduling engine requires 0 staff.',
      }
    default:
      return {
        scopeLabel,
        reason: 'Recommended by the scheduling engine based on current coverage and eligibility metrics.',
        expectedChange: s.description || 'Updates the draft roster or rule configuration and revalidates coverage.',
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

  const activeBrandName = activeConflict ? getNamedLabel(activeConflict.brandId, 'Unassigned brand') : ''
  const activeProcessName = activeConflict ? getNamedLabel(activeConflict.processId, '') : ''
  const activeBrandCode =
    activeConflict && typeof activeConflict.brandId === 'object' && activeConflict.brandId?.code
      ? ` (${activeConflict.brandId.code})`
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
          {activeConflict ? (
            <>
              <div className="detail-top">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <StatusBadge value={activeConflict.severity === 'blocking' ? 'Blocking' : 'Warning'} />
                  {activeConflict.status !== 'open' && (
                    <StatusBadge value={activeConflict.status.charAt(0).toUpperCase() + activeConflict.status.slice(1)} />
                  )}
                </div>
                <span style={{ fontVariantNumeric: 'tabular-nums' }}>{activeConflict.date}</span>
              </div>

              <h2>{getConflictTitle(activeConflict)}</h2>
              <p className="subheading">
                {activeBrandName}
                {activeBrandCode}
                {activeProcessName ? ` · ${activeProcessName}` : ''} · {activeConflict.date}
              </p>

              <div className="why-callout">
                <b>Why is this conflict happening?</b>
                <p>{buildWhyExplanation(activeConflict, activeBrandName, activeProcessName)}</p>
              </div>

              {activeConflict.type === 'COVERAGE_GAP' && (
                <div className="coverage-section">
                  <div className="coverage-section-head">
                    <b>Coverage overview</b>
                    <small>Headcount funnel for {activeConflict.date}</small>
                  </div>
                  <div className="coverage-breakdown">
                    <div
                      className="coverage-metric"
                      title="Minimum number of employees required by the applicable working rule for this date."
                    >
                      <span className="coverage-metric-label">
                        Required <Info size={11} />
                      </span>
                      <b>{activeConflict.requiredStaffing ?? 0}</b>
                      <small>Target staff</small>
                    </div>
                    <div
                      className="coverage-metric"
                      title="Employees with an active assignment linking them to this brand-process."
                    >
                      <span className="coverage-metric-label">
                        Assigned <Info size={11} />
                      </span>
                      <b>{activeConflict.assignedPool ?? 0}</b>
                      <small>In process pool</small>
                    </div>
                    <div
                      className="coverage-metric"
                      title="Assigned employees who are not blocked by leave, weekly off, or unavailability on this date."
                    >
                      <span className="coverage-metric-label">
                        Eligible <Info size={11} />
                      </span>
                      <b>{activeConflict.eligiblePool ?? 0}</b>
                      <small>Available today</small>
                    </div>
                    <div
                      className="coverage-metric"
                      title="Remaining daily capacity that can be allocated to this demand after accounting for shared staff."
                    >
                      <span className="coverage-metric-label">
                        Capacity <Info size={11} />
                      </span>
                      <b>{activeConflict.assignableCapacity ?? 0}</b>
                      <small>Can be scheduled</small>
                    </div>
                    <div
                      className="coverage-metric"
                      title="Employees currently assigned a valid WORK shift for this brand-process on this date."
                    >
                      <span className="coverage-metric-label">
                        Scheduled <Info size={11} />
                      </span>
                      <b
                        className={
                          (activeConflict.actualCoverage ?? 0) < (activeConflict.requiredStaffing ?? 0)
                            ? 'coverage-bad'
                            : 'coverage-good'
                        }
                      >
                        {activeConflict.actualCoverage ?? 0}
                      </b>
                      <small>Confirmed now</small>
                    </div>
                  </div>
                </div>
              )}

              {activeConflict.blockedEmployees?.length > 0 && (
                <div className="detail-section">
                  <b>Blocked employees ({activeConflict.blockedEmployees.length})</b>
                  <p>Employees assigned to this work who cannot be scheduled on {activeConflict.date}.</p>
                  <div className="blocked-list">
                    {activeConflict.blockedEmployees.map((b, idx) => {
                      const emp = employeeById[b.employeeId]
                      return (
                        <div className="blocked-item" key={`${b.employeeId}-${idx}`}>
                          <div className="blocked-item-info">
                            <b>
                              {emp ? `${emp.name}${emp.employeeCode ? ` (${emp.employeeCode})` : ''}` : `Employee ${b.employeeId}`}
                            </b>
                            <small>
                              ID: {b.employeeId}
                              {emp?.region ? ` · Region: ${emp.region}` : ''}
                            </small>
                          </div>
                          <span className="blocked-reason-pill">{formatBlockReason(b.reason)}</span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {activeConflict.employeeId && !activeConflict.blockedEmployees?.length && (
                <div className="detail-section">
                  <b>Affected employee</b>
                  <div className="blocked-list">
                    {(() => {
                      const rawEmp = activeConflict.employeeId
                      const empId = typeof rawEmp === 'object' ? rawEmp._id : rawEmp
                      const empObj = typeof rawEmp === 'object' ? rawEmp : employeeById[empId]
                      return (
                        <div className="blocked-item">
                          <div className="blocked-item-info">
                            <b>
                              {empObj ? `${empObj.name} (${empObj.employeeCode})` : `Employee ${empId}`}
                            </b>
                            <small>ID: {empId}</small>
                          </div>
                          <span className="blocked-reason-pill">
                            {activeConflict.severity === 'blocking' ? 'Rule conflict' : 'Preference notice'}
                          </span>
                        </div>
                      )
                    })()}
                  </div>
                </div>
              )}

              <div className="detail-section">
                <b>Suggested actions</b>
                {activeConflict.suggestions?.length ? (
                  <div className="suggestion-list">
                    {activeConflict.suggestions.map((s, idx) => {
                      const guidance = getSuggestionGuidance(s, activeConflict)
                      return (
                        <div className="suggestion-card" key={`${s.actionType}-${idx}`}>
                          <div className="suggestion-card-head">
                            <span className="suggestion-icon">
                              {s.scope === 'roster' ? <CalendarDays size={15} /> : <Users size={15} />}
                            </span>
                            <div className="suggestion-card-meta">
                              <div className="suggestion-card-title">
                                <b>{s.title}</b>
                                <span className="suggestion-scope">{guidance.scopeLabel}</span>
                              </div>
                            </div>
                            {isManager && activeRoster?.status !== 'published' && (
                              <button
                                type="button"
                                className="btn btn-outline btn-small"
                                disabled={busyAction}
                                onClick={() => void handlePreviewAction(s)}
                              >
                                <Eye size={13} /> Preview
                              </button>
                            )}
                          </div>
                          <div className="suggestion-card-body">
                            <span>
                              <strong>Why recommended:</strong> {guidance.reason}
                            </span>
                            <span>
                              <strong>Expected change:</strong> {guidance.expectedChange}
                            </span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <p>No automated suggestion is available for this conflict. Adjust the draft roster or master data directly.</p>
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
                      <strong>Affected demands:</strong> {preview.affectedDemands.length} demand slot(s) simulated
                    </div>
                  )}
                  {preview.potentialNewGaps.length > 0 && (
                    <div style={{ color: '#A8493D', fontWeight: 600 }}>
                      Caution: This change introduces {preview.potentialNewGaps.length} new gap(s) elsewhere ({preview.potentialNewGaps[0]?.explanation}).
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

              <details className="tech-details">
                <summary>
                  <span>Technical details</span>
                  <ChevronDown size={15} />
                </summary>
                <div className="tech-details-body">
                  <div>
                    <small style={{ display: 'block', marginBottom: 3 }}>Backend explanation</small>
                    <span>{activeConflict.explanation}</span>
                  </div>
                  <div className="tech-kv-grid">
                    <div className="tech-kv">
                      <small>Root-cause identifier</small>
                      <code>{activeConflict.rootCause || 'none'}</code>
                    </div>
                    <div className="tech-kv">
                      <small>Conflict type</small>
                      <code>{activeConflict.type}</code>
                    </div>
                    <div className="tech-kv">
                      <small>Fingerprint</small>
                      <code>{activeConflict.fingerprint}</code>
                    </div>
                    <div className="tech-kv">
                      <small>Brand-process ID</small>
                      <code>
                        {typeof activeConflict.brandProcessId === 'object' && activeConflict.brandProcessId
                          ? activeConflict.brandProcessId._id
                          : activeConflict.brandProcessId || '—'}
                      </code>
                    </div>
                    {activeConflict.employeeId && (
                      <div className="tech-kv">
                        <small>Employee ID</small>
                        <code>
                          {typeof activeConflict.employeeId === 'object'
                            ? activeConflict.employeeId._id
                            : activeConflict.employeeId}
                        </code>
                      </div>
                    )}
                    {activeConflict.type === 'COVERAGE_GAP' && (
                      <div className="tech-kv">
                        <small>Raw metrics (req / asg / elg / cap / act)</small>
                        <code>
                          {activeConflict.requiredStaffing ?? 0} / {activeConflict.assignedPool ?? 0} /{' '}
                          {activeConflict.eligiblePool ?? 0} / {activeConflict.assignableCapacity ?? 0} /{' '}
                          {activeConflict.actualCoverage ?? 0}
                        </code>
                      </div>
                    )}
                  </div>
                </div>
              </details>
            </>
          ) : (
            <div className="empty-detail">
              <AlertTriangle size={26} />
              <b>Select a conflict</b>
              <span>Choose a row from the list to see why coverage failed, which staff are unavailable, and how to resolve it.</span>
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
