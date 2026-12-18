'use client'

import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react'
import React, { useCallback, useEffect, useState } from 'react'
import {
  conflictsApi,
  isOrgAdminRole,
  rostersApi,
  type ActionPreviewDto,
  type ConflictDto,
  type RosterSummaryDto,
  type UserSummary,
} from '@/src/services/api'
import { ConfirmDialog, ErrorBanner, getErrorMessage, PageHeading, StatusBadge } from './ui-primitives'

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
          setSelectedId(null)
          return
        }

        const cRes = await conflictsApi.list(
          {
            rosterId: targetId,
            limit: 200,
            severity: severityFilter === 'all' ? undefined : severityFilter,
            status: statusFilter === 'all' ? undefined : statusFilter,
          },
          signal,
        )
        setConflicts(cRes.data)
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

  const blockingCount = conflicts.filter((c) => c.severity === 'blocking' && c.status === 'open').length
  const warningCount = conflicts.filter((c) => c.severity === 'warning' && c.status === 'open').length
  const resolvedCount = conflicts.filter((c) => c.status === 'resolved').length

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

  return (
    <>
      <PageHeading
        eyebrow="ROSTER HEALTH"
        title="Conflict center"
        description="Inspect backend-detected coverage gaps, root causes, and preview corrective actions before applying."
        secondary={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <select
              className="filter-select"
              value={selectedRosterId}
              onChange={(e) => {
                setSelectedRosterId(e.target.value)
                setPreview(null)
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
            <button className="btn btn-outline" onClick={() => void loadRostersAndConflicts()} disabled={loading}>
              <RefreshCw size={14} />
            </button>
          </div>
        }
      />

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="conflict-kpis">
        <div className="panel">
          <span className="conflict-symbol blocking">
            <AlertTriangle size={16} />
          </span>
          <b>{blockingCount}</b>
          <small>Blocking conflicts</small>
        </div>
        <div className="panel">
          <span className="conflict-symbol warning">
            <AlertTriangle size={16} />
          </span>
          <b>{warningCount}</b>
          <small>Warnings</small>
        </div>
        <div className="panel">
          <span className="conflict-symbol resolved">
            <Check size={16} />
          </span>
          <b>{resolvedCount}</b>
          <small>Resolved in list</small>
        </div>
      </div>

      <div className="conflict-workspace">
        <section className="panel conflict-table-panel">
          <div className="panel-head">
            <div>
              <h2>Roster conflicts</h2>
              <p>
                {activeRoster
                  ? `${activeRoster.month} v${activeRoster.version} · rev ${activeRoster.revision}`
                  : 'No roster available'}
              </p>
            </div>
            <div className="filter-row">
              {(['all', 'blocking', 'warning'] as const).map((f) => (
                <button
                  key={f}
                  className={`filter-chip ${severityFilter === f ? 'selected' : ''}`}
                  onClick={() => setSeverityFilter(f)}
                >
                  {f === 'all' ? 'All severities' : f}
                </button>
              ))}
              <select
                className="filter-select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'open' | 'resolved' | 'acknowledged' | 'all')}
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
                  <th>Issue & root cause</th>
                  <th>Date</th>
                  <th>Coverage</th>
                  <th>Severity</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {conflicts.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="muted-cell" style={{ textAlign: 'center', padding: 28 }}>
                      {loading ? 'Loading conflicts...' : 'No conflicts match the selected filters.'}
                    </td>
                  </tr>
                ) : (
                  conflicts.map((c) => {
                    const brandName = typeof c.brandId === 'object' && c.brandId ? c.brandId.name : c.brandId || '—'
                    const procName = typeof c.processId === 'object' && c.processId ? c.processId.name : c.processId || ''
                    const req = c.requiredStaffing ?? 0
                    const act = c.actualCoverage ?? 0
                    return (
                      <tr
                        key={c._id}
                        className={selectedId === c._id ? 'row-selected' : ''}
                        onClick={() => {
                          setSelectedId(c._id)
                          setPreview(null)
                          setPendingAction(null)
                        }}
                      >
                        <td>
                          <div className="issue-cell">
                            <span className={`conflict-symbol ${c.severity === 'blocking' ? 'blocking' : 'warning'}`}>
                              <AlertTriangle size={14} />
                            </span>
                            <span>
                              <b>{c.rootCause ? c.rootCause.replaceAll('_', ' ') : c.type}</b>
                              <small>
                                {brandName}
                                {procName ? ` · ${procName}` : ''}
                              </small>
                            </span>
                          </div>
                        </td>
                        <td>{c.date}</td>
                        <td>
                          {c.type === 'COVERAGE_GAP' ? (
                            <>
                              <b className={act < req ? 'coverage-bad' : 'coverage-good'}>
                                {act}/{req}
                              </b>
                              <small className="subcell">
                                elig {c.eligiblePool ?? 0} · cap {c.assignableCapacity ?? 0}
                              </small>
                            </>
                          ) : (
                            <span className="muted-cell">{c.type}</span>
                          )}
                        </td>
                        <td>
                          <StatusBadge value={c.status === 'open' ? c.severity : c.status} />
                        </td>
                        <td>
                          <ArrowRight size={15} />
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
          <div className="table-bottom">
            Showing {conflicts.length} conflict(s) <span>{activeRoster?.status || '—'}</span>
          </div>
        </section>

        <section className="panel conflict-detail">
          {activeConflict ? (
            <>
              <div className="detail-top">
                <StatusBadge value={activeConflict.severity} />
                <span>{activeConflict.fingerprint.slice(0, 10)}</span>
              </div>
              <h2>{activeConflict.rootCause ? activeConflict.rootCause.replaceAll('_', ' ') : activeConflict.type}</h2>
              <p className="subheading">
                {typeof activeConflict.brandId === 'object' && activeConflict.brandId
                  ? `${activeConflict.brandId.name} (${activeConflict.brandId.code})`
                  : ''}
                {typeof activeConflict.processId === 'object' && activeConflict.processId
                  ? ` · ${activeConflict.processId.name}`
                  : ''}
                <br />
                {activeConflict.date} · Status: {activeConflict.status}
              </p>

              {activeConflict.type === 'COVERAGE_GAP' && (
                <div className="coverage-breakdown">
                  <div>
                    <small>Required</small>
                    <b>{activeConflict.requiredStaffing ?? 0}</b>
                  </div>
                  <div>
                    <small>Assigned</small>
                    <b>{activeConflict.assignedPool ?? 0}</b>
                  </div>
                  <div>
                    <small>Eligible</small>
                    <b>{activeConflict.eligiblePool ?? 0}</b>
                  </div>
                  <div>
                    <small>Capacity</small>
                    <b>{activeConflict.assignableCapacity ?? 0}</b>
                  </div>
                  <div>
                    <small>Scheduled</small>
                    <b className="coverage-bad">{activeConflict.actualCoverage ?? 0}</b>
                  </div>
                </div>
              )}

              <div className="detail-section">
                <b>Backend explanation</b>
                <p>{activeConflict.explanation}</p>
              </div>

              {activeConflict.blockedEmployees?.length > 0 && (
                <div className="detail-section">
                  <b>Blocked employees ({activeConflict.blockedEmployees.length})</b>
                  <p>
                    {activeConflict.blockedEmployees
                      .map((b) => `${b.employeeId.slice(-6)}: ${b.reason}`)
                      .join(' · ')}
                  </p>
                </div>
              )}

              <div className="detail-section">
                <b>Suggested actions</b>
                {activeConflict.suggestions?.length ? (
                  activeConflict.suggestions.map((s, idx) => (
                    <div className="suggestion" key={`${s.actionType}-${idx}`}>
                      <span className="suggestion-icon">
                        {s.scope === 'roster' ? <CalendarDays size={15} /> : <Users size={15} />}
                      </span>
                      <span>
                        <b>
                          {s.title} <small>({s.scope})</small>
                        </b>
                        <small>{s.description}</small>
                      </span>
                      {isManager && activeRoster?.status !== 'published' && (
                        <button
                          className="btn btn-outline btn-small"
                          disabled={busyAction}
                          onClick={() => void handlePreviewAction(s)}
                        >
                          Preview
                        </button>
                      )}
                    </div>
                  ))
                ) : (
                  <p>No automated suggestion available. Edit the draft roster or master data directly.</p>
                )}
              </div>

              {preview && pendingAction && (
                <div className="drawer-note" style={{ flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 650 }}>
                    <CheckCircle2 size={15} /> Preview: {pendingAction.title}
                  </div>
                  <span>
                    Blocking conflicts: {preview.validationDelta.beforeBlocking} → {preview.validationDelta.afterBlocking}{' '}
                    (resolved {preview.expectedImprovement.resolvedConflicts})
                  </span>
                  {preview.potentialNewGaps.length > 0 && (
                    <span style={{ color: '#AC5D50' }}>
                      Warning: introduces {preview.potentialNewGaps.length} new gap(s) across affected demands.
                    </span>
                  )}
                  <button
                    className="btn btn-primary full"
                    style={{ marginTop: 6 }}
                    disabled={busyAction}
                    onClick={() => setConfirmApplyOpen(true)}
                  >
                    Apply action & revalidate
                  </button>
                </div>
              )}

              {isManager && activeConflict.severity === 'warning' && activeConflict.status === 'open' && (
                <button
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
              <AlertTriangle size={25} />
              <b>Select a conflict</b>
              <span>Choose an issue to inspect coverage metrics, root causes, and resolution previews.</span>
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
