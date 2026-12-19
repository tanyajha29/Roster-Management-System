'use client'

import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  Filter,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'
import Link from 'next/link'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ApiClientError,
  isOrgAdminRole,
  processesApi,
  rostersApi,
  type BrandProcessDto,
  type BrandViewResponse,
  type CompanyViewResponse,
  type DemandCoverageDto,
  type EmployeeViewResponse,
  type PodViewResponse,
  type ProcessViewResponse,
  type RosterDayCellDto,
  type RosterEntryStatus,
  type RosterSummaryDto,
  type UserSummary,
} from '@/src/services/api'
import {
  avatarClassForKey,
  ConfirmDialog,
  ErrorBanner,
  getErrorMessage,
  getInitials,
  PageHeading,
  StatusBadge,
} from './ui-primitives'

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function shiftMonthString(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
}

function formatMonthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${SHORT_MONTHS[(m || 1) - 1]} ${y}`
}

function cellClassForStatus(cell?: RosterDayCellDto): string {
  if (!cell) return 'off'
  if (cell.status === 'WORK') return 'work'
  if (cell.status === 'LEAVE') return cell.offReason === 'COMP_OFF' ? 'comp' : 'leave'
  if (cell.status === 'HOLIDAY') return 'holiday'
  if (cell.status === 'UNAVAILABLE') return 'leave'
  return 'off'
}

export function RosterView({
  user,
  month,
  onChangeMonth,
  notify,
}: {
  user: UserSummary
  month: string
  onChangeMonth: (next: string) => void
  notify: (msg: string) => void
}) {
  const [rosters, setRosters] = useState<RosterSummaryDto[]>([])
  const [yearlyRosters, setYearlyRosters] = useState<RosterSummaryDto[]>([])
  const [selectedRosterId, setSelectedRosterId] = useState('')
  const [scope, setScope] = useState<'Company' | 'Pod' | 'Brand' | 'Process' | 'Employee'>('Company')
  const [calendarScale, setCalendarScale] = useState<'Weekly' | 'Monthly' | 'Yearly'>('Monthly')
  const [selectedWeekIndex, setSelectedWeekIndex] = useState(0)
  const [viewMode, setViewMode] = useState<'Calendar' | 'Coverage'>('Calendar')
  const [search, setSearch] = useState('')
  const [podFilter, setPodFilter] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  const [showHistory, setShowHistory] = useState(false)

  const [companyData, setCompanyData] = useState<CompanyViewResponse | null>(null)
  const [podData, setPodData] = useState<PodViewResponse | null>(null)
  const [brandData, setBrandData] = useState<BrandViewResponse | null>(null)
  const [processData, setProcessData] = useState<ProcessViewResponse | null>(null)
  const [employeeData, setEmployeeData] = useState<EmployeeViewResponse | null>(null)
  const [coverageRows, setCoverageRows] = useState<DemandCoverageDto[]>([])
  const [brandProcesses, setBrandProcesses] = useState<BrandProcessDto[]>([])
  const [diffResult, setDiffResult] = useState<{
    baseRoster: { version: number; status: string }
    targetRoster: { version: number; status: string }
    totalChangedEntries: number
    changes: Array<{ date: string; employeeId: string; before: unknown; after: unknown }>
  } | null>(null)

  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Generate modal
  const [showGenerate, setShowGenerate] = useState(false)
  const [genMonth, setGenMonth] = useState(month)
  const [replaceDraft, setReplaceDraft] = useState(false)

  // Publish / Clone confirm
  const [confirmAction, setConfirmAction] = useState<'publish' | 'clone' | 'repair' | null>(null)

  // Manual edit drawer
  const [editCell, setEditCell] = useState<{
    employeeId: string
    employeeName: string
    employeeCode: string
    podName: string
    date: string
    cell: RosterDayCellDto
  } | null>(null)
  const [editStatus, setEditStatus] = useState<RosterEntryStatus>('WORK')
  const [editLocked, setEditLocked] = useState(true)
  const [editNote, setEditNote] = useState('')
  const [editAllocBpIds, setEditAllocBpIds] = useState<string[]>([])
  const [dryRunPreview, setDryRunPreview] = useState<{
    valid: boolean
    blockingConflictCount: number
    warningCount: number
    affectedBrandProcesses: number
  } | null>(null)

  const isManager = isOrgAdminRole(user.role)

  const loadMonthRosters = useCallback(
    async (preferId?: string, signal?: AbortSignal) => {
      setLoading(true)
      setError('')
      try {
        const [rRes, bpRes] = await Promise.all([
          rostersApi.list({ month, limit: 30 }, signal),
          processesApi.listBrandProcesses({ limit: 200, status: 'active' }, signal),
        ])
        setBrandProcesses(bpRes.data)
        const list = rRes.data
        setRosters(list)
        const nextId =
          preferId && list.some((r) => r._id === preferId)
            ? preferId
            : list.find((r) => r.status === 'published')?._id ||
              list.find((r) => r.status === 'validated')?._id ||
              list[0]?._id ||
              ''
        setSelectedRosterId(nextId)
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setError(getErrorMessage(err, 'Failed to load rosters'))
      } finally {
        setLoading(false)
      }
    },
    [month],
  )

  useEffect(() => {
    setGenMonth(month)
    setSelectedWeekIndex(0)
    const controller = new AbortController()
    void loadMonthRosters(undefined, controller.signal)
    return () => controller.abort()
  }, [month, loadMonthRosters])

  const selectedYear = Number(month.slice(0, 4)) || 2026

  const loadYearRosters = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await rostersApi.list({ limit: 120 }, signal)
      setYearlyRosters(res.data)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(getErrorMessage(err, 'Failed to load yearly rosters'))
    }
  }, [])

  useEffect(() => {
    if (calendarScale !== 'Yearly') return
    const controller = new AbortController()
    void loadYearRosters(controller.signal)
    return () => controller.abort()
  }, [calendarScale, selectedYear, loadYearRosters])

  const loadViewData = useCallback(
    async (signal?: AbortSignal) => {
      if (!selectedRosterId) {
        setCompanyData(null)
        setPodData(null)
        setBrandData(null)
        setProcessData(null)
        setEmployeeData(null)
        setCoverageRows([])
        return
      }
      setLoading(true)
      setError('')
      try {
        const covPromise = rostersApi.coverage(selectedRosterId, undefined, signal)
        if (scope === 'Company') {
          const [vRes, cRes] = await Promise.all([
            rostersApi.companyView(selectedRosterId, { podId: podFilter || undefined }, signal),
            covPromise,
          ])
          setCompanyData(vRes.data)
          setCoverageRows(cRes.data.coverage)
        } else if (scope === 'Pod') {
          const [vRes, cRes] = await Promise.all([
            rostersApi.podView(selectedRosterId, { podId: podFilter || undefined }, signal),
            covPromise,
          ])
          setPodData(vRes.data)
          setCoverageRows(cRes.data.coverage)
        } else if (scope === 'Brand') {
          const [vRes, cRes] = await Promise.all([rostersApi.brandView(selectedRosterId, undefined, signal), covPromise])
          setBrandData(vRes.data)
          setCoverageRows(cRes.data.coverage)
        } else if (scope === 'Process') {
          const [vRes, cRes] = await Promise.all([rostersApi.processView(selectedRosterId, undefined, signal), covPromise])
          setProcessData(vRes.data)
          setCoverageRows(cRes.data.coverage)
        } else {
          const [vRes, cRes] = await Promise.all([rostersApi.employeeView(selectedRosterId, undefined, signal), covPromise])
          setEmployeeData(vRes.data)
          setCoverageRows(cRes.data.coverage)
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setError(getErrorMessage(err, 'Failed to load roster view'))
      } finally {
        setLoading(false)
      }
    },
    [selectedRosterId, scope, podFilter],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadViewData(controller.signal)
    return () => controller.abort()
  }, [loadViewData])

  const activeRoster = rosters.find((r) => r._id === selectedRosterId) ?? null

  const openEditDrawer = (
    employeeId: string,
    employeeName: string,
    employeeCode: string,
    podName: string,
    date: string,
    cell: RosterDayCellDto,
  ) => {
    if (!isManager) return
    setEditCell({ employeeId, employeeName, employeeCode, podName, date, cell })
    setEditStatus(cell.status)
    setEditLocked(true)
    setEditNote(cell.note || '')
    setEditAllocBpIds(cell.allocations.map((a) => a.brandProcessId))
    setDryRunPreview(null)
  }

  const submitManualEdit = async (dryRun: boolean) => {
    if (!activeRoster || !editCell || !isManager) return
    setBusy(true)
    setError('')
    try {
      const res = await rostersApi.edit(activeRoster._id, {
        expectedRevision: activeRoster.revision,
        dryRun,
        edits: [
          {
            employeeId: editCell.employeeId,
            date: editCell.date,
            status: editStatus,
            offReason: editStatus === 'WORK' ? null : 'MANUAL_OFF',
            allocations:
              editStatus === 'WORK'
                ? editAllocBpIds.map((bpId) => ({ brandProcessId: bpId }))
                : [],
            locked: editLocked,
            note: editNote || null,
          },
        ],
      })

      if (dryRun) {
        setDryRunPreview({
          valid: res.data.validation.valid,
          blockingConflictCount: res.data.validation.blockingConflictCount,
          warningCount: res.data.validation.warningCount,
          affectedBrandProcesses: res.data.affectedScope.brandProcessIds.length,
        })
      } else {
        setEditCell(null)
        notify(
          res.data.validation.valid
            ? 'Edit saved and validated cleanly'
            : `Edit saved (${res.data.validation.blockingConflictCount} blocking conflict(s))`,
        )
        await loadMonthRosters(activeRoster._id)
        await loadViewData()
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'REVISION_MISMATCH') {
        setError('Concurrent edit detected (HTTP 409 REVISION_MISMATCH). Click Refresh to load the latest roster revision.')
      } else {
        setError(getErrorMessage(err, 'Failed to apply roster edit'))
      }
    } finally {
      setBusy(false)
    }
  }

  const handleGenerate = async () => {
    if (!isManager) return
    setBusy(true)
    setError('')
    try {
      const res = await rostersApi.generate({ month: genMonth, replaceDraft })
      setShowGenerate(false)
      setReplaceDraft(false)
      if (genMonth !== month) onChangeMonth(genMonth)
      notify(
        res.data.roster.truncated
          ? `Draft v${res.data.roster.version} generated (search budget truncated)`
          : `Draft v${res.data.roster.version} generated (${res.data.blockingConflictCount} blocking conflicts)`,
      )
      await loadMonthRosters(res.data.roster._id)
      if (calendarScale === 'Yearly') {
        await loadYearRosters()
      }
    } catch (err) {
      setError(getErrorMessage(err, 'Roster generation failed'))
    } finally {
      setBusy(false)
    }
  }

  const handleValidate = async () => {
    if (!activeRoster || !isManager) return
    setBusy(true)
    setError('')
    try {
      const res = await rostersApi.validate(activeRoster._id)
      notify(
        res.data.validation.valid
          ? 'Roster validated and ready to publish'
          : `Validation failed: ${res.data.validation.blockingConflictCount} blocking conflict(s)`,
      )
      await loadMonthRosters(activeRoster._id)
      await loadViewData()
    } catch (err) {
      setError(getErrorMessage(err, 'Validation failed'))
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmLifecycleAction = async () => {
    if (!activeRoster || !confirmAction || !isManager) return
    setBusy(true)
    setError('')
    try {
      if (confirmAction === 'publish') {
        await rostersApi.publish(activeRoster._id, activeRoster.revision)
        notify(`Roster v${activeRoster.version} published`)
        await loadMonthRosters(activeRoster._id)
      } else if (confirmAction === 'clone') {
        const cloned = await rostersApi.clone(activeRoster._id, true)
        notify(`Cloned into editable draft v${cloned.data.version}`)
        await loadMonthRosters(cloned.data._id)
      } else if (confirmAction === 'repair') {
        await rostersApi.repair(activeRoster._id, activeRoster.revision)
        notify('Repair pass completed')
        await loadMonthRosters(activeRoster._id)
      }
      setConfirmAction(null)
      await loadViewData()
    } catch (err) {
      setError(getErrorMessage(err, `Failed to ${confirmAction} roster`))
    } finally {
      setBusy(false)
    }
  }

  const handleCompareWith = async (otherId: string) => {
    if (!activeRoster || !otherId || otherId === activeRoster._id) return
    setBusy(true)
    try {
      const res = await rostersApi.diff(activeRoster._id, otherId)
      setDiffResult(res.data)
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to diff roster versions'))
    } finally {
      setBusy(false)
    }
  }

  const podOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const r of companyData?.rows ?? []) {
      if (r.pod?._id) map.set(r.pod._id, r.pod.name)
    }
    return [...map.entries()]
  }, [companyData])

  const filteredCompanyRows = useMemo(() => {
    return (companyData?.rows ?? []).filter((r) => {
      const matchSearch = `${r.employee?.name || ''} ${r.employee?.employeeCode || ''} ${r.pod?.name || ''}`
        .toLowerCase()
        .includes(search.toLowerCase())
      const matchPod = !podFilter || r.pod?._id === podFilter
      return matchSearch && matchPod
    })
  }, [companyData, search, podFilter])

  const coverageByDate = useMemo(() => {
    const map = new Map<string, { met: number; total: number }>()
    for (const c of coverageRows) {
      const cur = map.get(c.date) ?? { met: 0, total: 0 }
      cur.total++
      if (c.status === 'met') cur.met++
      map.set(c.date, cur)
    }
    return map
  }, [coverageRows])

  const dates =
    companyData?.dates || podData?.dates || brandData?.dates || processData?.dates || employeeData?.dates || []

  const weeksOfMonth = useMemo(() => {
    if (dates.length === 0) return [] as Array<{ label: string; dates: string[] }>
    const groups: string[][] = []
    let current: string[] = []
    for (const d of dates) {
      const dt = new Date(`${d}T00:00:00Z`)
      if (current.length > 0 && dt.getUTCDay() === 1) {
        groups.push(current)
        current = []
      }
      current.push(d)
    }
    if (current.length > 0) groups.push(current)
    return groups.map((g, i) => {
      const firstDay = Number(g[0].slice(8, 10))
      const lastDay = Number(g[g.length - 1].slice(8, 10))
      const mShort = SHORT_MONTHS[(Number(g[0].slice(5, 7)) || 1) - 1]
      return {
        label: `Week ${i + 1} · ${mShort} ${firstDay}–${lastDay}`,
        dates: g,
      }
    })
  }, [dates])

  const safeWeekIndex = Math.min(selectedWeekIndex, Math.max(0, weeksOfMonth.length - 1))

  const displayedDates = useMemo(() => {
    if (calendarScale === 'Weekly' && weeksOfMonth.length > 0) {
      return weeksOfMonth[safeWeekIndex]?.dates ?? dates
    }
    return dates
  }, [calendarScale, weeksOfMonth, safeWeekIndex, dates])

  const displayedDateSet = useMemo(() => new Set(displayedDates), [displayedDates])

  const displayedCoverageRows = useMemo(() => {
    if (calendarScale === 'Weekly' && displayedDateSet.size > 0) {
      return coverageRows.filter((c) => displayedDateSet.has(c.date))
    }
    return coverageRows
  }, [calendarScale, coverageRows, displayedDateSet])

  const yearlyMonthSummaries = useMemo(() => {
    const yearPrefix = `${selectedYear}-`
    const byMonth = new Map<string, RosterSummaryDto>()
    const rank = (status: string) =>
      status === 'published' ? 3 : status === 'validated' ? 2 : status === 'draft' ? 1 : 0
    for (const r of yearlyRosters) {
      if (!r.month.startsWith(yearPrefix)) continue
      const existing = byMonth.get(r.month)
      if (
        !existing ||
        rank(r.status) > rank(existing.status) ||
        (rank(r.status) === rank(existing.status) && r.version > existing.version)
      ) {
        byMonth.set(r.month, r)
      }
    }
    return Array.from({ length: 12 }, (_, idx) => {
      const mStr = `${selectedYear}-${String(idx + 1).padStart(2, '0')}`
      const roster = byMonth.get(mStr) ?? null
      const total = roster?.coverageSummary?.totalDemands ?? 0
      const met = roster?.coverageSummary?.metDemands ?? 0
      const covPct = total > 0 ? Math.round((met / total) * 100) : null
      return {
        monthStr: mStr,
        label: `${SHORT_MONTHS[idx]} ${selectedYear}`,
        shortMonth: SHORT_MONTHS[idx],
        roster,
        totalDemands: total,
        metDemands: met,
        coveragePct: covPct,
      }
    })
  }, [yearlyRosters, selectedYear])

  return (
    <>
      <PageHeading
        eyebrow="ROSTER WORKSPACE"
        title={`${calendarScale} roster`}
        description="Plan, validate, compare versions, and publish schedules across weekly, monthly, and yearly views."
        secondary={
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-outline" onClick={() => setShowHistory(!showHistory)}>
              <Clock3 size={15} /> Versions ({rosters.length})
            </button>
            <button
              className="btn btn-outline"
              onClick={() => void (calendarScale === 'Yearly' ? loadYearRosters() : loadViewData())}
              disabled={loading}
            >
              <RefreshCw size={14} />
            </button>
          </div>
        }
        action={isManager ? () => setShowGenerate(true) : undefined}
        actionLabel={isManager ? 'Generate draft' : undefined}
      />

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="roster-toolbar panel">
        {calendarScale === 'Yearly' ? (
          <>
            <div className="month-switcher">
              <button
                className="icon-button"
                onClick={() => onChangeMonth(shiftMonthString(month, -12))}
                aria-label="Previous year"
              >
                <ChevronLeft size={17} />
              </button>
              <b>{selectedYear}</b>
              <button
                className="icon-button"
                onClick={() => onChangeMonth(shiftMonthString(month, 12))}
                aria-label="Next year"
              >
                <ChevronRight size={17} />
              </button>
              <button className="btn btn-quiet" onClick={() => onChangeMonth('2026-12')}>
                Demo (2026)
              </button>
            </div>
            <div className="roster-state">
              <span className="muted-cell">
                {yearlyMonthSummaries.filter((m) => m.roster !== null).length} of 12 months scheduled in {selectedYear}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="month-switcher">
              <button
                className="icon-button"
                onClick={() => onChangeMonth(shiftMonthString(month, -1))}
                aria-label="Previous month"
              >
                <ChevronLeft size={17} />
              </button>
              <b>{formatMonthLabel(month)}</b>
              <button
                className="icon-button"
                onClick={() => onChangeMonth(shiftMonthString(month, 1))}
                aria-label="Next month"
              >
                <ChevronRight size={17} />
              </button>
              <button className="btn btn-quiet" onClick={() => onChangeMonth('2026-12')}>
                Demo (Dec 2026)
              </button>
            </div>

            {calendarScale === 'Weekly' && weeksOfMonth.length > 0 && (
              <div className="week-nav" aria-label="Week navigation">
                <button
                  className="icon-button"
                  style={{ width: 25, height: 25 }}
                  aria-label="Previous week"
                  onClick={() => {
                    if (safeWeekIndex > 0) setSelectedWeekIndex(safeWeekIndex - 1)
                    else onChangeMonth(shiftMonthString(month, -1))
                  }}
                >
                  <ChevronLeft size={14} />
                </button>
                <select
                  className="filter-select"
                  value={safeWeekIndex}
                  onChange={(e) => setSelectedWeekIndex(Number(e.target.value))}
                  aria-label="Select week"
                >
                  {weeksOfMonth.map((w, idx) => (
                    <option key={w.label} value={idx}>
                      {w.label}
                    </option>
                  ))}
                </select>
                <button
                  className="icon-button"
                  style={{ width: 25, height: 25 }}
                  aria-label="Next week"
                  onClick={() => {
                    if (safeWeekIndex < weeksOfMonth.length - 1) setSelectedWeekIndex(safeWeekIndex + 1)
                    else onChangeMonth(shiftMonthString(month, 1))
                  }}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            )}

            <div className="roster-state">
              {activeRoster ? (
                <>
                  <span
                    className={`status-dot ${
                      activeRoster.status === 'validated' || activeRoster.status === 'published' ? 'success' : 'warning'
                    }`}
                  />
                  <b>{activeRoster.status.toUpperCase()}</b>
                  <select
                    className="filter-select"
                    value={selectedRosterId}
                    onChange={(e) => setSelectedRosterId(e.target.value)}
                    aria-label="Select roster version"
                  >
                    {rosters.map((r) => (
                      <option key={r._id} value={r._id}>
                        v{r.version} · {r.status} (rev {r.revision})
                      </option>
                    ))}
                  </select>
                  {activeRoster.truncated && <StatusBadge value="Truncated" />}
                  {activeRoster.stale && <StatusBadge value="Stale" />}
                </>
              ) : (
                <span className="muted-cell">No roster generated for {formatMonthLabel(month)}</span>
              )}
            </div>

            {isManager && activeRoster && (
              <div className="roster-actions">
                {activeRoster.status !== 'published' && (
                  <>
                    <button className="btn btn-outline btn-small" onClick={() => setConfirmAction('repair')} disabled={busy}>
                      <Wrench size={14} /> Repair
                    </button>
                    <button className="btn btn-outline btn-small" onClick={handleValidate} disabled={busy}>
                      <ShieldCheck size={14} /> Validate
                    </button>
                    <button
                      className="btn btn-primary btn-small"
                      onClick={() => setConfirmAction('publish')}
                      disabled={
                        busy ||
                        activeRoster.status !== 'validated' ||
                        activeRoster.blockingConflictCount > 0 ||
                        activeRoster.stale
                      }
                      title={
                        activeRoster.status !== 'validated'
                          ? 'Validate roster before publishing'
                          : activeRoster.blockingConflictCount > 0
                            ? 'Resolve blocking conflicts before publishing'
                            : 'Publish roster'
                      }
                    >
                      Publish roster
                    </button>
                  </>
                )}
                <button className="btn btn-outline btn-small" onClick={() => setConfirmAction('clone')} disabled={busy}>
                  <Copy size={14} /> Clone
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {showHistory && (
        <div className="history-panel panel" style={{ flexWrap: 'wrap' }}>
          <div>
            <b>Version history & diff</b>
            <span>Compare any version against the active roster</span>
          </div>
          {rosters.map((r) => (
            <span key={r._id} style={{ minWidth: 150 }}>
              <b>
                v{r.version} · {r.status}
              </b>
              <small>
                blocking: {r.blockingConflictCount} · rev {r.revision}
              </small>
              {activeRoster && r._id !== activeRoster._id && (
                <button className="text-action" style={{ padding: 0 }} onClick={() => void handleCompareWith(r._id)}>
                  Diff with v{activeRoster.version}
                </button>
              )}
            </span>
          ))}
          {diffResult && (
            <div style={{ width: '100%', borderTop: '1px solid var(--line)', paddingTop: 10 }}>
              <b>
                Diff v{diffResult.baseRoster.version} vs v{diffResult.targetRoster.version}:{' '}
                {diffResult.totalChangedEntries} changed employee-date entries
              </b>
            </div>
          )}
        </div>
      )}

      {calendarScale !== 'Yearly' && (
        <div className="scope-tabs">
          {(['Company', 'Pod', 'Brand', 'Process', 'Employee'] as const).map((s) => (
            <button key={s} className={scope === s ? 'selected' : ''} onClick={() => setScope(s)}>
              {s}
            </button>
          ))}
        </div>
      )}

      <div className="roster-subbar">
        <div className="roster-filters">
          {calendarScale !== 'Yearly' && (
            <>
              <label className="roster-search">
                <Search size={15} />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter employees or brands..." />
              </label>
              {scope === 'Company' && isManager && (
                <select className="filter-select" value={podFilter} onChange={(e) => setPodFilter(e.target.value)}>
                  <option value="">All pods</option>
                  {podOptions.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
              <button className={`btn btn-outline btn-small ${showFilters ? 'filter-active' : ''}`} onClick={() => setShowFilters(!showFilters)}>
                <Filter size={14} /> Info
              </button>
              {showFilters && activeRoster && (
                <span className="muted-cell" style={{ fontSize: 12.5 }}>
                  masterDataRev: {activeRoster.masterDataRevision} · contentHash: {activeRoster.contentHash.slice(0, 10)}
                </span>
              )}
            </>
          )}
        </div>
        <div className="roster-scale-group">
          <div className="view-toggle" role="group" aria-label="Calendar view shift">
            {(['Weekly', 'Monthly', 'Yearly'] as const).map((scale) => (
              <button
                key={scale}
                className={calendarScale === scale ? 'selected' : ''}
                onClick={() => setCalendarScale(scale)}
              >
                {scale}
              </button>
            ))}
          </div>
          {calendarScale !== 'Yearly' && (
            <div className="view-toggle">
              <button className={viewMode === 'Calendar' ? 'selected' : ''} onClick={() => setViewMode('Calendar')}>
                Calendar
              </button>
              <button className={viewMode === 'Coverage' ? 'selected' : ''} onClick={() => setViewMode('Coverage')}>
                Coverage ({displayedCoverageRows.filter((c) => c.status === 'met').length}/{displayedCoverageRows.length})
              </button>
            </div>
          )}
        </div>
      </div>

      {calendarScale !== 'Yearly' && (
        <div className="roster-meta">
          <div className="roster-legend">
            <span>
              <i className="cell-swatch work" />
              Work
            </span>
            <span>
              <i className="cell-swatch off" />
              Weekly off
            </span>
            <span>
              <i className="cell-swatch leave" />
              Leave / Unavailable
            </span>
            <span>
              <i className="cell-swatch holiday" />
              Holiday
            </span>
            <span>
              <i className="cell-swatch comp" />
              Comp-off
            </span>
          </div>
          <span className="muted-cell">
            {loading
              ? 'Loading...'
              : calendarScale === 'Weekly'
                ? `${weeksOfMonth[safeWeekIndex]?.label || ''} · ${filteredCompanyRows.length || employeeData?.employees.length || 0} shown`
                : `${filteredCompanyRows.length || employeeData?.employees.length || 0} shown`}
          </span>
        </div>
      )}

      {calendarScale === 'Yearly' ? (
        <div style={{ marginTop: 12, display: 'grid', gap: 14 }}>
          <div className="kpi-grid" style={{ marginBottom: 0 }}>
            <article className="kpi-card">
              <div className="kpi-top">
                <span>Scheduled months</span>
              </div>
              <div className="kpi-value">
                {yearlyMonthSummaries.filter((m) => m.roster !== null).length} / 12
              </div>
              <div className="kpi-foot">
                <span>Year {selectedYear} roster coverage</span>
              </div>
            </article>
            <article className="kpi-card">
              <div className="kpi-top">
                <span>Published months</span>
              </div>
              <div className="kpi-value">
                {yearlyMonthSummaries.filter((m) => m.roster?.status === 'published').length}
              </div>
              <div className="kpi-foot">
                <span>Immutable published snapshots</span>
              </div>
            </article>
            <article className="kpi-card">
              <div className="kpi-top">
                <span>Draft / Validated</span>
              </div>
              <div className="kpi-value">
                {
                  yearlyMonthSummaries.filter(
                    (m) => m.roster && (m.roster.status === 'draft' || m.roster.status === 'validated'),
                  ).length
                }
              </div>
              <div className="kpi-foot">
                <span>Active working schedules</span>
              </div>
            </article>
            <article className="kpi-card">
              <div className="kpi-top">
                <span>Open blocking conflicts</span>
              </div>
              <div className="kpi-value">
                {yearlyMonthSummaries.reduce((sum, m) => sum + (m.roster?.blockingConflictCount ?? 0), 0)}
              </div>
              <div className="kpi-foot">
                <span>Across {selectedYear} active rosters</span>
              </div>
            </article>
          </div>

          <div className="yearly-grid">
            {yearlyMonthSummaries.map((item) => {
              const isCurrent = item.monthStr === month
              const r = item.roster
              return (
                <article
                  key={item.monthStr}
                  className={`yearly-month-card ${isCurrent ? 'current-month' : ''}`}
                >
                  <div className="yearly-month-head">
                    <b>{item.label}</b>
                    {r ? (
                      <StatusBadge value={r.status} />
                    ) : (
                      <span className="code-tag">No roster</span>
                    )}
                  </div>

                  {r ? (
                    <>
                      <div className="yearly-month-meta">
                        <span>Version v{r.version} (rev {r.revision})</span>
                        <b>{item.coveragePct !== null ? `${item.coveragePct}% cov` : '—'}</b>
                      </div>
                      <div className="progress-track">
                        <span style={{ width: `${item.coveragePct ?? 0}%` }} />
                      </div>
                      <div className="yearly-month-meta">
                        <span className={r.blockingConflictCount > 0 ? 'coverage-bad' : 'coverage-good'}>
                          {r.blockingConflictCount} blocking
                        </span>
                        <span>{r.warningCount} warning(s)</span>
                      </div>
                    </>
                  ) : (
                    <div className="yearly-month-meta" style={{ minHeight: 54, alignItems: 'center' }}>
                      <span>No draft or published schedule generated for {item.label}.</span>
                    </div>
                  )}

                  <div className="yearly-month-actions">
                    {r ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-outline btn-small"
                          onClick={() => {
                            onChangeMonth(item.monthStr)
                            setCalendarScale('Weekly')
                          }}
                        >
                          Week view
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-small"
                          onClick={() => {
                            onChangeMonth(item.monthStr)
                            setCalendarScale('Monthly')
                          }}
                        >
                          Open month
                        </button>
                      </>
                    ) : (
                      isManager && (
                        <button
                          type="button"
                          className="btn btn-outline btn-small"
                          onClick={() => {
                            setGenMonth(item.monthStr)
                            setShowGenerate(true)
                          }}
                        >
                          <Plus size={13} /> Generate draft
                        </button>
                      )
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        </div>
      ) : !activeRoster ? (
        <div className="panel" style={{ padding: 36, textAlign: 'center' }}>
          <b>No roster generated for {formatMonthLabel(month)}</b>
          <p className="subheading" style={{ marginBottom: 14 }}>
            Generate a monthly draft roster from your current employees, assignments, and working rules.
          </p>
          {isManager && (
            <button className="btn btn-primary" onClick={() => setShowGenerate(true)}>
              Generate draft roster
            </button>
          )}
        </div>
      ) : viewMode === 'Coverage' ? (
        <div className="panel directory-panel">
          <div className="table-wrap" style={{ maxHeight: 500 }}>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Brand</th>
                  <th>Process</th>
                  <th>Required</th>
                  <th>Assigned pool</th>
                  <th>Eligible pool</th>
                  <th>Assignable cap</th>
                  <th>Actual</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {displayedCoverageRows
                  .filter((c) =>
                    `${c.brandCode || ''} ${c.brandName || ''} ${c.processName || ''} ${c.date}`
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                  .slice(0, 200)
                  .map((c) => (
                    <tr key={`${c.date}-${c.brandProcessId}`}>
                      <td>{c.date}</td>
                      <td>
                        <b>{c.brandName || c.brandCode || c.brandId}</b>
                      </td>
                      <td>{c.processName || c.processCode || c.processId}</td>
                      <td>{c.requiredMinStaff}</td>
                      <td>{c.assignedPool}</td>
                      <td>{c.eligiblePool}</td>
                      <td>{c.assignableCapacity}</td>
                      <td className={c.actualCoverage < c.requiredMinStaff ? 'coverage-bad' : 'coverage-good'}>
                        {c.actualCoverage}
                      </td>
                      <td>
                        <StatusBadge value={c.status} />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : scope === 'Brand' && brandData ? (
        <div className="panel directory-panel">
          <div className="table-wrap" style={{ maxHeight: 520 }}>
            <table>
              <thead>
                <tr>
                  <th>Brand</th>
                  <th>Date</th>
                  <th>Process</th>
                  <th>Req</th>
                  <th>Eligible</th>
                  <th>Assignable</th>
                  <th>Actual</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {brandData.brands
                  .flatMap((bg) => bg.demands.map((d) => ({ brand: bg.brand, demand: d })))
                  .filter(({ brand, demand }) =>
                    (calendarScale !== 'Weekly' || displayedDateSet.has(demand.date)) &&
                    `${brand.name} ${brand.code} ${demand.date} ${demand.process?.name || ''}`
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                  .slice(0, 250)
                  .map(({ brand, demand }) => (
                    <tr key={`${demand.date}-${demand.brandProcessId}`}>
                      <td>
                        <b>{brand.name}</b> <span className="code-tag">{brand.code}</span>
                      </td>
                      <td>{demand.date}</td>
                      <td>{demand.process?.name || demand.processId}</td>
                      <td>{demand.requiredMinStaff}</td>
                      <td>{demand.eligiblePool}</td>
                      <td>{demand.assignableCapacity}</td>
                      <td className={demand.status === 'understaffed' ? 'coverage-bad' : 'coverage-good'}>
                        {demand.actualCoverage}
                      </td>
                      <td>
                        <StatusBadge value={demand.status} />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : scope === 'Process' && processData ? (
        <div className="panel directory-panel">
          <div className="table-wrap" style={{ maxHeight: 520 }}>
            <table>
              <thead>
                <tr>
                  <th>Process</th>
                  <th>Brand</th>
                  <th>Date</th>
                  <th>Req</th>
                  <th>Assignable</th>
                  <th>Actual</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {processData.processes
                  .flatMap((pg) => pg.demands.map((d) => ({ proc: pg.process, demand: d })))
                  .filter(({ proc, demand }) =>
                    (calendarScale !== 'Weekly' || displayedDateSet.has(demand.date)) &&
                    `${proc.name} ${demand.brand?.name || ''} ${demand.date}`
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                  .slice(0, 250)
                  .map(({ proc, demand }) => (
                    <tr key={`${demand.date}-${demand.brandProcessId}`}>
                      <td>
                        <b>{proc.name}</b>
                      </td>
                      <td>{demand.brand?.name || demand.brandId}</td>
                      <td>{demand.date}</td>
                      <td>{demand.requiredMinStaff}</td>
                      <td>{demand.assignableCapacity}</td>
                      <td className={demand.status === 'understaffed' ? 'coverage-bad' : 'coverage-good'}>
                        {demand.actualCoverage}
                      </td>
                      <td>
                        <StatusBadge value={demand.status} />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : scope === 'Employee' && employeeData ? (
        <div className="panel directory-panel">
          <div className="table-wrap" style={{ maxHeight: 520 }}>
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Code</th>
                  <th>Work days</th>
                  <th>Off days</th>
                  <th>Leave days</th>
                </tr>
              </thead>
              <tbody>
                {employeeData.employees
                  .filter((item) =>
                    `${item.employee?.name || ''} ${item.employee?.employeeCode || ''}`
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                  .map((item) => (
                    <tr key={item.employee._id}>
                      <td>
                        <b>{item.employee.name}</b>
                      </td>
                      <td>
                        <span className="code-tag">{item.employee.employeeCode}</span>
                      </td>
                      <td className="coverage-good">{item.summary.workDays}</td>
                      <td>{item.summary.offDays}</td>
                      <td>{item.summary.leaveDays}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Company or Pod matrix grid (Monthly & Weekly) */
        <div className="roster-table-wrap">
          <table className={`roster-table ${calendarScale === 'Weekly' ? 'weekly-table' : ''}`}>
            <thead>
              <tr>
                <th className="employee-sticky">Employee</th>
                {displayedDates.map((d) => {
                  const dt = new Date(`${d}T00:00:00Z`)
                  const wd = dt.getUTCDay()
                  const isWknd = wd === 0 || wd === 6
                  const dayNum = Number(d.slice(8, 10))
                  const mShort = SHORT_MONTHS[(Number(d.slice(5, 7)) || 1) - 1]
                  const dayCov = coverageByDate.get(d)
                  return (
                    <th key={d} className={isWknd ? 'weekend' : ''}>
                      <span>
                        {calendarScale === 'Weekly'
                          ? dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
                          : dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }).slice(0, 1)}
                      </span>
                      <b>{calendarScale === 'Weekly' ? `${mShort} ${dayNum}` : dayNum}</b>
                      {dayCov && (
                        <span style={{ color: dayCov.met < dayCov.total ? '#AC5D50' : '#4F8059', fontSize: calendarScale === 'Weekly' ? 11.5 : 9.5 }}>
                          {dayCov.met}/{dayCov.total}
                        </span>
                      )}
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {(scope === 'Pod' && podData
                ? podData.pods.flatMap((pg) =>
                    pg.members.map((m) => ({ employee: m.employee, pod: pg.pod, days: m.days })),
                  )
                : filteredCompanyRows
              ).map((row) => (
                <tr key={row.employee._id}>
                  <td className="employee-sticky employee-cell">
                    <div className={`avatar ${avatarClassForKey(row.employee.employeeCode || row.employee._id)}`}>
                      {getInitials(row.employee.name || 'EM')}
                    </div>
                    <span>
                      <b>{row.employee.name}</b>
                      <small>
                        {row.employee.employeeCode} · {row.pod?.name || ''}
                      </small>
                    </span>
                  </td>
                  {displayedDates.map((d) => {
                    const cell = row.days[d]
                    const dt = new Date(`${d}T00:00:00Z`)
                    const isWknd = dt.getUTCDay() === 0 || dt.getUTCDay() === 6
                    const cls = cellClassForStatus(cell)
                    const label = !cell
                      ? '—'
                      : cell.status === 'WORK'
                        ? cell.allocations[0]?.brandCode ||
                          cell.allocations[0]?.processCode ||
                          'WORK'
                        : cell.status === 'OFF'
                          ? 'OFF'
                          : cell.offReason === 'COMP_OFF'
                            ? 'COMP'
                            : cell.status.slice(0, 4)

                    const firstAlloc = cell?.allocations?.[0]
                    const shiftWindow =
                      firstAlloc?.shiftStart && firstAlloc?.shiftEnd
                        ? `${firstAlloc.shiftStart}–${firstAlloc.shiftEnd}`
                        : null

                    return (
                      <td key={d} className={isWknd ? 'weekend' : ''}>
                        <button
                          className={`roster-cell ${calendarScale === 'Weekly' ? 'weekly-cell' : ''} ${cls}`}
                          style={cell?.locked ? { outline: '1px solid #9A7353' } : undefined}
                          title={`${row.employee.name} · ${d} · ${cell?.status || 'NONE'}${cell?.locked ? ' (locked)' : ''}${
                            cell?.allocations?.length
                              ? ` · ${cell.allocations.map((a) => a.brandProcessCode || a.brandCode).join(', ')}`
                              : ''
                          }`}
                          onClick={() => {
                            if (cell) {
                              openEditDrawer(
                                row.employee._id,
                                row.employee.name,
                                row.employee.employeeCode,
                                row.pod?.name || '',
                                d,
                                cell,
                              )
                            }
                          }}
                        >
                          {calendarScale === 'Weekly' ? (
                            <>
                              <span className="weekly-cell-head">
                                <span>{cell?.status === 'WORK' ? 'WORK' : label}</span>
                                {cell?.locked && <Lock size={10} />}
                              </span>
                              {cell?.status === 'WORK' && cell.allocations.length > 0 ? (
                                <>
                                  <span className="weekly-cell-sub">
                                    {cell.allocations
                                      .map((a) => a.brandProcessCode || a.brandCode || a.processCode || 'Shift')
                                      .join(', ')}
                                  </span>
                                  {shiftWindow && <span className="weekly-cell-time">{shiftWindow}</span>}
                                </>
                              ) : (
                                <span className="weekly-cell-sub">
                                  {cell?.offReason ? cell.offReason.replace(/_/g, ' ').toLowerCase() : cell?.status || 'Unscheduled'}
                                </span>
                              )}
                            </>
                          ) : cell?.allocations?.length && cell.allocations.length > 1 ? (
                            `${label}+`
                          ) : (
                            label
                          )}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeRoster && calendarScale !== 'Yearly' && (
        <>
          <div className="roster-footer">
            <span>
              {activeRoster.status === 'published'
                ? 'Published roster is immutable — clone it to make edits'
                : isManager
                  ? 'Click any cell to edit · Manual edits lock the entry by default'
                  : 'Read-only view'}
            </span>
            <button className="text-action" onClick={() => void loadViewData()}>
              <Activity size={14} /> Refresh view
            </button>
          </div>

          {activeRoster.blockingConflictCount > 0 && (
            <div className="coverage-alert">
              <AlertTriangle size={17} />
              <span>
                <b>{activeRoster.blockingConflictCount} blocking conflict(s)</b> and {activeRoster.warningCount}{' '}
                warning(s) detected by the independent validator.
              </span>
              <Link href="/conflicts">
                Review conflicts <ArrowRight size={14} />
              </Link>
            </div>
          )}
        </>
      )}

      {/* Manual Edit Drawer */}
      {editCell && (
        <div className="overlay" onClick={() => setEditCell(null)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <button className="drawer-close icon-button" onClick={() => setEditCell(null)} aria-label="Close">
              <X size={18} />
            </button>
            <div className="eyebrow">
              ROSTER EDIT · REV {activeRoster?.revision}
            </div>
            <h2>{editCell.employeeName}</h2>
            <p className="subheading">
              {editCell.employeeCode} · {editCell.podName}
            </p>
            <div className="drawer-date">
              <CalendarDays size={18} />
              <div>
                <b>{editCell.date}</b>
                <small>Current status: {editCell.cell.status}{editCell.cell.locked ? ' (Locked)' : ''}</small>
              </div>
            </div>

            {activeRoster?.status === 'published' ? (
              <div className="drawer-note">
                <Lock size={16} />
                <span>Published rosters cannot be edited directly. Clone this roster to create an editable draft.</span>
              </div>
            ) : (
              <>
                <label className="form-label">Entry status</label>
                <select
                  className="select-control"
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as RosterEntryStatus)}
                >
                  <option value="WORK">WORK</option>
                  <option value="OFF">OFF (Manual weekly off)</option>
                  <option value="LEAVE">LEAVE</option>
                  <option value="HOLIDAY">HOLIDAY</option>
                  <option value="UNAVAILABLE">UNAVAILABLE</option>
                </select>

                {editStatus === 'WORK' && (
                  <div style={{ marginTop: 14 }}>
                    <label className="form-label" style={{ marginTop: 0 }}>
                      Brand-process allocations ({editAllocBpIds.length})
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                      {editAllocBpIds.map((bpId, idx) => {
                        const bp = brandProcesses.find((b) => b._id === bpId)
                        return (
                          <div key={`${bpId}-${idx}`} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <span className="code-tag" style={{ flex: 1, padding: '6px 8px' }}>
                              {bp?.code || bpId}
                            </span>
                            <button
                              type="button"
                              className="icon-button"
                              onClick={() => setEditAllocBpIds(editAllocBpIds.filter((id) => id !== bpId))}
                              aria-label="Remove allocation"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        )
                      })}
                      <select
                        className="select-control"
                        value=""
                        onChange={(e) => {
                          if (e.target.value && !editAllocBpIds.includes(e.target.value)) {
                            setEditAllocBpIds([...editAllocBpIds, e.target.value])
                          }
                        }}
                      >
                        <option value="">+ Add brand-process allocation...</option>
                        {brandProcesses.map((bp) => (
                          <option key={bp._id} value={bp._id}>
                            {bp.code}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <div className="setting-row" style={{ marginTop: 12 }}>
                  <span>
                    <b>Lock entry</b>
                    <small>Protect from automated repair/rebuild</small>
                  </span>
                  <button
                    type="button"
                    className={`switch ${editLocked ? 'on' : ''}`}
                    onClick={() => setEditLocked(!editLocked)}
                    role="switch"
                    aria-checked={editLocked}
                  >
                    <i />
                  </button>
                </div>

                <label className="form-label">Note (optional)</label>
                <input
                  className="text-control"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="Reason for manual adjustment"
                />

                {dryRunPreview && (
                  <div className="drawer-note" style={{ flexDirection: 'column', gap: 4 }}>
                    <b>
                      Dry-run result: {dryRunPreview.valid ? 'Passes validation' : 'Creates blocking conflicts'}
                    </b>
                    <span>
                      Blocking: {dryRunPreview.blockingConflictCount} · Warnings: {dryRunPreview.warningCount} · Affected
                      brand-processes: {dryRunPreview.affectedBrandProcesses}
                    </span>
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ flex: 1 }}
                    disabled={busy}
                    onClick={() => void submitManualEdit(true)}
                  >
                    Preview impact
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ flex: 1 }}
                    disabled={busy}
                    onClick={() => void submitManualEdit(false)}
                  >
                    {busy ? 'Saving...' : 'Save edit'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Generate Roster Modal */}
      {showGenerate && (
        <div className="overlay" onClick={() => setShowGenerate(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <button className="drawer-close icon-button" onClick={() => setShowGenerate(false)} aria-label="Close">
              <X size={18} />
            </button>
            <div className="eyebrow">ROSTER GENERATION</div>
            <h2>Generate monthly draft</h2>
            <p className="subheading">
              Runs the deterministic scheduling engine using active assignments, working rules, approved leaves, and holidays.
            </p>
            <label className="form-label">Target month (YYYY-MM)</label>
            <input
              type="month"
              className="text-control"
              value={genMonth}
              onChange={(e) => setGenMonth(e.target.value)}
            />
            <div className="setting-row" style={{ marginTop: 10 }}>
              <span>
                <b>Replace active draft if one exists</b>
                <small>Archives unpublished draft/validated version before generating</small>
              </span>
              <button
                type="button"
                className={`switch ${replaceDraft ? 'on' : ''}`}
                onClick={() => setReplaceDraft(!replaceDraft)}
                role="switch"
                aria-checked={replaceDraft}
              >
                <i />
              </button>
            </div>
            <button className="btn btn-primary full" disabled={busy} onClick={() => void handleGenerate()}>
              <Plus size={15} /> {busy ? 'Generating...' : `Generate draft for ${genMonth}`}
            </button>
            <p className="fine-print">
              Generated rosters always start in draft status and require explicit validation before publishing.
            </p>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction === 'publish'
            ? `Publish ${activeRoster?.month || ''} v${activeRoster?.version || ''}?`
            : confirmAction === 'clone'
              ? `Clone v${activeRoster?.version || ''} into a new draft?`
              : `Run automated gap repair on v${activeRoster?.version || ''}?`
        }
        description={
          confirmAction === 'publish'
            ? 'Published rosters become immutable and supersede any previously published version for this month.'
            : confirmAction === 'clone'
              ? 'Creates a new editable draft version copying entries from this roster.'
              : 'Recalls soft weekly offs where safe while preserving locked entries.'
        }
        confirmLabel={confirmAction === 'publish' ? 'Publish roster' : confirmAction === 'clone' ? 'Clone roster' : 'Run repair'}
        busy={busy}
        onConfirm={() => void handleConfirmLifecycleAction()}
        onCancel={() => setConfirmAction(null)}
      />
    </>
  )
}
