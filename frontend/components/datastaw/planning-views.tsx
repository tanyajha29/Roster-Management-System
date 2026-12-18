'use client'

import {
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import React, { useCallback, useEffect, useState } from 'react'
import {
  availabilityApi,
  brandsApi,
  employeesApi,
  holidaysApi,
  isOrgAdminRole,
  leavesApi,
  processesApi,
  rulesApi,
  type AvailabilityDto,
  type BrandDto,
  type BrandProcessDto,
  type EmployeeDto,
  type HolidayDto,
  type LeaveDto,
  type LeaveType,
  type RulePreset,
  type UserSummary,
  type WorkingRuleDto,
  type WorkingRuleScope,
} from '@/src/services/api'
import { ErrorBanner, getErrorMessage, PageHeading, StatusBadge, WEEKDAY_NAMES } from './ui-primitives'

export function RulesView({
  user,
  onImport,
  notify,
  refreshToken,
}: {
  user: UserSummary
  onImport: () => void
  notify: (msg: string) => void
  refreshToken: number
}) {
  const [rules, setRules] = useState<WorkingRuleDto[]>([])
  const [brands, setBrands] = useState<BrandDto[]>([])
  const [brandProcesses, setBrandProcesses] = useState<BrandProcessDto[]>([])
  const [scopeTab, setScopeTab] = useState<'all' | WorkingRuleScope>('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [busy, setBusy] = useState(false)

  // Authoritative backend effective-rule checker
  const [checkBpId, setCheckBpId] = useState('')
  const [checkDate, setCheckDate] = useState('2026-12-15')
  const [effectiveResult, setEffectiveResult] = useState<{
    isOpen: boolean
    isHoliday: boolean
    requiredMinStaff: number
    applicableRule: WorkingRuleDto | null
  } | null>(null)

  const [form, setForm] = useState({
    scope: 'company' as WorkingRuleScope,
    brandId: '',
    brandProcessId: '',
    name: '',
    rulePreset: 'SUNDAY_HOLIDAY_OFF' as RulePreset,
    operatingWeekdays: [1, 2, 3, 4, 5, 6],
    minStaff: 1,
    effectiveFrom: '2026-01-01',
    priority: 100,
    exceptionDate: '',
    exceptionOpen: false,
    exceptionMinStaff: '',
  })

  const isManager = isOrgAdminRole(user.role)

  const loadRules = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError('')
    try {
      const [rRes, bRes, bpRes] = await Promise.all([
        rulesApi.list({ limit: 150 }, signal),
        brandsApi.list({ limit: 100 }, signal),
        processesApi.listBrandProcesses({ limit: 150 }, signal),
      ])
      setRules(rRes.data)
      setBrands(bRes.data)
      setBrandProcesses(bpRes.data)
      if (!checkBpId && bpRes.data[0]?._id) setCheckBpId(bpRes.data[0]._id)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(getErrorMessage(err, 'Failed to load working rules'))
    } finally {
      setLoading(false)
    }
  }, [checkBpId])

  useEffect(() => {
    const controller = new AbortController()
    void loadRules(controller.signal)
    return () => controller.abort()
  }, [loadRules, refreshToken])

  const handleCheckEffective = async () => {
    if (!checkBpId || !checkDate) return
    setError('')
    try {
      const res = await rulesApi.effective(checkBpId, checkDate)
      setEffectiveResult(res.data)
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to evaluate effective rule'))
    }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await rulesApi.create({
        scope: form.scope,
        brandId: form.scope === 'brand' ? form.brandId : null,
        brandProcessId: form.scope === 'brand_process' ? form.brandProcessId : null,
        name: form.name,
        rulePreset: form.rulePreset,
        operatingWeekdays: form.operatingWeekdays,
        minStaff: form.minStaff,
        dateExceptions: form.exceptionDate
          ? [
              {
                date: form.exceptionDate,
                isOpen: form.exceptionOpen,
                minStaff: form.exceptionMinStaff ? Number(form.exceptionMinStaff) : null,
              },
            ]
          : [],
        effectiveFrom: form.effectiveFrom,
        priority: form.priority,
      })
      setShowModal(false)
      notify('Working rule created')
      await loadRules()
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to create working rule'))
    } finally {
      setBusy(false)
    }
  }

  const visibleRules = rules.filter((r) => scopeTab === 'all' || r.scope === scopeTab)

  return (
    <>
      <PageHeading
        eyebrow="SCHEDULING POLICY"
        title="Rules & calendar"
        description="Whole-rule precedence: brand-process → brand → company. The backend is authoritative for effective rule evaluation."
        secondary={
          isManager ? (
            <button className="btn btn-outline" onClick={onImport}>
              <Upload size={15} /> Import rules
            </button>
          ) : undefined
        }
        action={isManager ? () => setShowModal(true) : undefined}
        actionLabel={isManager ? 'Add rule' : undefined}
      />

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {/* Authoritative backend precedence evaluator */}
      <section className="panel" style={{ marginBottom: 14, padding: 14 }}>
        <div className="panel-head">
          <div>
            <h2>Check effective rule for date (backend-authoritative)</h2>
            <p>Verify which working rule applies after precedence, holidays, and date exceptions</p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select className="filter-select" value={checkBpId} onChange={(e) => setCheckBpId(e.target.value)}>
              {brandProcesses.map((bp) => (
                <option key={bp._id} value={bp._id}>
                  {bp.code}
                </option>
              ))}
            </select>
            <input type="date" className="text-control" style={{ height: 30 }} value={checkDate} onChange={(e) => setCheckDate(e.target.value)} />
            <button className="btn btn-outline btn-small" onClick={() => void handleCheckEffective()}>
              Evaluate
            </button>
          </div>
        </div>
        {effectiveResult && (
          <div className="drawer-note" style={{ marginTop: 10 }}>
            <span>
              <b>{effectiveResult.isOpen ? 'OPEN' : 'CLOSED'}</b> · Min staff: <b>{effectiveResult.requiredMinStaff}</b> ·{' '}
              Holiday: <b>{effectiveResult.isHoliday ? 'Yes' : 'No'}</b> · Winning rule:{' '}
              <b>
                {effectiveResult.applicableRule
                  ? `${effectiveResult.applicableRule.name} (${effectiveResult.applicableRule.scope}, priority ${effectiveResult.applicableRule.priority})`
                  : 'Default policy'}
              </b>
            </span>
          </div>
        )}
      </section>

      <div className="scope-tabs">
        {(['all', 'company', 'brand', 'brand_process'] as const).map((s) => (
          <button key={s} className={scopeTab === s ? 'selected' : ''} onClick={() => setScopeTab(s)}>
            {s === 'all' ? 'All scopes' : s.replace('_', ' ')}
          </button>
        ))}
      </div>

      <div className="panel directory-panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Rule name</th>
                <th>Scope</th>
                <th>Preset & weekdays</th>
                <th>Min staff</th>
                <th>Effective from</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleRules.length === 0 ? (
                <tr>
                  <td colSpan={7} className="muted-cell" style={{ textAlign: 'center', padding: 28 }}>
                    {loading ? 'Loading rules...' : 'No working rules found.'}
                  </td>
                </tr>
              ) : (
                visibleRules.map((r) => (
                  <tr key={r._id}>
                    <td>
                      <b>{r.name}</b>
                      {r.dateExceptions?.length > 0 && (
                        <small className="subcell">{r.dateExceptions.length} date exception(s)</small>
                      )}
                    </td>
                    <td>
                      <span className="code-tag">{r.scope}</span>
                    </td>
                    <td>
                      <b>{r.rulePreset}</b>
                      <small className="subcell">{r.operatingWeekdays.map((d) => WEEKDAY_NAMES[d]).join(', ')}</small>
                    </td>
                    <td>{r.minStaff}</td>
                    <td>
                      {r.effectiveFrom} (prio {r.priority})
                    </td>
                    <td>
                      <StatusBadge value={r.status} />
                    </td>
                    <td>
                      {isManager && r.status === 'active' && (
                        <button
                          className="icon-button"
                          onClick={async () => {
                            try {
                              await rulesApi.deactivate(r._id)
                              notify('Rule deactivated')
                              await loadRules()
                            } catch (err) {
                              setError(getErrorMessage(err))
                            }
                          }}
                          aria-label="Deactivate rule"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showModal && (
        <div className="overlay" onClick={() => setShowModal(false)}>
          <form className="modal" onSubmit={handleCreate} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="drawer-close icon-button" onClick={() => setShowModal(false)}>
              <X size={18} />
            </button>
            <div className="eyebrow">WORKING RULES</div>
            <h2>Create working rule</h2>
            <label className="form-label">Scope</label>
            <select className="select-control" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value as WorkingRuleScope })}>
              <option value="company">Company</option>
              <option value="brand">Brand</option>
              <option value="brand_process">Brand-process</option>
            </select>
            {form.scope === 'brand' && (
              <>
                <label className="form-label">Brand</label>
                <select className="select-control" required value={form.brandId} onChange={(e) => setForm({ ...form, brandId: e.target.value })}>
                  <option value="">Select brand...</option>
                  {brands.map((b) => (
                    <option key={b._id} value={b._id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </>
            )}
            {form.scope === 'brand_process' && (
              <>
                <label className="form-label">Brand-process</label>
                <select className="select-control" required value={form.brandProcessId} onChange={(e) => setForm({ ...form, brandProcessId: e.target.value })}>
                  <option value="">Select brand-process...</option>
                  {brandProcesses.map((bp) => (
                    <option key={bp._id} value={bp._id}>
                      {bp.code}
                    </option>
                  ))}
                </select>
              </>
            )}
            <label className="form-label">Rule name</label>
            <input className="text-control" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Holiday Off Override" />
            <div className="modal-row">
              <div>
                <label className="form-label">Preset</label>
                <select
                  className="select-control"
                  value={form.rulePreset}
                  onChange={(e) => {
                    const preset = e.target.value as RulePreset
                    setForm({
                      ...form,
                      rulePreset: preset,
                      operatingWeekdays: preset === 'ALL_365' ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6],
                    })
                  }}
                >
                  <option value="SUNDAY_HOLIDAY_OFF">SUNDAY_HOLIDAY_OFF</option>
                  <option value="HOLIDAY_OFF">HOLIDAY_OFF</option>
                  <option value="ALL_365">ALL_365</option>
                </select>
              </div>
              <div>
                <label className="form-label">Min staff</label>
                <input className="text-control" type="number" min={0} value={form.minStaff} onChange={(e) => setForm({ ...form, minStaff: Number(e.target.value) })} />
              </div>
            </div>
            <div className="modal-row">
              <div>
                <label className="form-label">Effective from</label>
                <input className="text-control" type="date" required value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} />
              </div>
              <div>
                <label className="form-label">Priority</label>
                <input className="text-control" type="number" min={1} value={form.priority} onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })} />
              </div>
            </div>
            <label className="form-label">Optional date exception (YYYY-MM-DD)</label>
            <div className="modal-row">
              <input className="text-control" type="date" value={form.exceptionDate} onChange={(e) => setForm({ ...form, exceptionDate: e.target.value })} />
              <select className="select-control" value={form.exceptionOpen ? 'open' : 'closed'} onChange={(e) => setForm({ ...form, exceptionOpen: e.target.value === 'open' })}>
                <option value="closed">Closed exception</option>
                <option value="open">Open exception</option>
              </select>
            </div>
            <button className="btn btn-primary full" type="submit" disabled={busy}>
              <Plus size={15} /> Create rule
            </button>
          </form>
        </div>
      )}
    </>
  )
}

export function AvailabilityLeavesView({
  user,
  onImport,
  notify,
  refreshToken,
}: {
  user: UserSummary
  onImport: () => void
  notify: (msg: string) => void
  refreshToken: number
}) {
  const [tab, setTab] = useState<'leaves' | 'availability'>('leaves')
  const [leaves, setLeaves] = useState<LeaveDto[]>([])
  const [availability, setAvailability] = useState<AvailabilityDto[]>([])
  const [employees, setEmployees] = useState<EmployeeDto[]>([])
  const [statusFilter, setStatusFilter] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [busy, setBusy] = useState(false)

  const [leaveForm, setLeaveForm] = useState({
    employeeId: user.employeeId || '',
    leaveType: 'planned' as LeaveType,
    startDate: '2026-12-20',
    endDate: '2026-12-20',
    status: 'pending' as 'pending' | 'approved',
    reason: '',
  })

  const [availForm, setAvailForm] = useState({
    employeeId: '',
    fixedWeeklyOffs: [0] as number[],
    preferredWeeklyOffs: [6] as number[],
    unavailableDates: '',
    effectiveFrom: '2026-12-01',
    status: 'approved' as 'pending' | 'approved',
    notes: '',
  })

  const isManager = isOrgAdminRole(user.role)
  const canCreateLeave = isManager || user.role === 'employee'

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError('')
      try {
        const [lRes, aRes, eRes] = await Promise.all([
          leavesApi.list({ limit: 150, status: statusFilter || undefined }, signal),
          availabilityApi.list({ limit: 150, status: statusFilter || undefined }, signal),
          employeesApi.list({ limit: 150, status: 'active' }, signal),
        ])
        setLeaves(lRes.data)
        setAvailability(aRes.data)
        setEmployees(eRes.data)
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setError(getErrorMessage(err, 'Failed to load availability and leaves'))
      } finally {
        setLoading(false)
      }
    },
    [statusFilter],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadData(controller.signal)
    return () => controller.abort()
  }, [loadData, refreshToken])

  return (
    <>
      <PageHeading
        eyebrow="PEOPLE PLANNING"
        title="Availability & leaves"
        description="Only backend-approved leaves, unavailable dates, and fixed weekly offs act as hard scheduling blocks."
        secondary={
          isManager ? (
            <button className="btn btn-outline" onClick={onImport}>
              <Upload size={15} /> Import data
            </button>
          ) : undefined
        }
        action={
          tab === 'leaves'
            ? canCreateLeave
              ? () => setShowModal(true)
              : undefined
            : isManager
              ? () => setShowModal(true)
              : undefined
        }
        actionLabel={tab === 'leaves' ? 'Add leave' : 'Add availability'}
      />

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="scope-tabs">
        <button className={tab === 'leaves' ? 'selected' : ''} onClick={() => setTab('leaves')}>
          Leaves ({leaves.length})
        </button>
        <button className={tab === 'availability' ? 'selected' : ''} onClick={() => setTab('availability')}>
          Weekly offs & availability ({availability.length})
        </button>
      </div>

      <div className="panel directory-panel">
        <div className="directory-toolbar">
          <div className="roster-search">
            <Search size={15} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search employee..." />
          </div>
          <select className="filter-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            <option value="pending">Pending (informational)</option>
            <option value="approved">Approved (hard block)</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>

        <div className="table-wrap">
          {tab === 'leaves' ? (
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Leave type</th>
                  <th>Start date</th>
                  <th>End date</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {leaves
                  .filter((l) => {
                    const empName = typeof l.employeeId === 'object' && l.employeeId ? `${l.employeeId.name} ${l.employeeId.employeeCode}` : String(l.employeeId)
                    return empName.toLowerCase().includes(search.toLowerCase())
                  })
                  .map((l) => {
                    const emp = typeof l.employeeId === 'object' && l.employeeId ? l.employeeId : null
                    return (
                      <tr key={l._id}>
                        <td>
                          <b>{emp?.name || String(l.employeeId)}</b>{' '}
                          {emp?.employeeCode && <span className="code-tag">{emp.employeeCode}</span>}
                        </td>
                        <td>{l.leaveType}</td>
                        <td>{l.startDate}</td>
                        <td>{l.endDate}</td>
                        <td>
                          <StatusBadge value={l.status} />
                        </td>
                        <td>
                          {isManager && l.status === 'pending' && (
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button
                                className="btn btn-outline btn-small"
                                onClick={async () => {
                                  try {
                                    await leavesApi.approve(l._id)
                                    notify('Leave approved & rosters revalidated')
                                    await loadData()
                                  } catch (err) {
                                    setError(getErrorMessage(err))
                                  }
                                }}
                              >
                                <Check size={13} /> Approve
                              </button>
                              <button
                                className="btn btn-ghost btn-small"
                                onClick={async () => {
                                  try {
                                    await leavesApi.reject(l._id)
                                    notify('Leave rejected')
                                    await loadData()
                                  } catch (err) {
                                    setError(getErrorMessage(err))
                                  }
                                }}
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
              </tbody>
            </table>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Fixed weekly offs</th>
                  <th>Preferred offs</th>
                  <th>Unavailable dates</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {availability.map((av) => {
                  const emp = typeof av.employeeId === 'object' && av.employeeId ? av.employeeId : null
                  return (
                    <tr key={av._id}>
                      <td>
                        <b>{emp?.name || String(av.employeeId)}</b>
                      </td>
                      <td>{av.fixedWeeklyOffs.map((d) => WEEKDAY_NAMES[d]).join(', ') || 'None'}</td>
                      <td>{av.preferredWeeklyOffs.map((d) => WEEKDAY_NAMES[d]).join(', ') || 'None'}</td>
                      <td>{av.unavailableDates.join(', ') || 'None'}</td>
                      <td>
                        <StatusBadge value={av.status} />
                      </td>
                      <td>
                        {isManager && av.status === 'pending' && (
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              className="btn btn-outline btn-small"
                              onClick={async () => {
                                await availabilityApi.approve(av._id)
                                notify('Availability approved')
                                await loadData()
                              }}
                            >
                              Approve
                            </button>
                            <button
                              className="btn btn-ghost btn-small"
                              onClick={async () => {
                                await availabilityApi.reject(av._id)
                                notify('Availability rejected')
                                await loadData()
                              }}
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
        <div className="table-bottom">{loading ? 'Loading...' : 'Synchronized with MongoDB'}</div>
      </div>

      {showModal && tab === 'leaves' && (
        <div className="overlay" onClick={() => setShowModal(false)}>
          <form
            className="modal"
            onSubmit={async (e) => {
              e.preventDefault()
              setBusy(true)
              try {
                await leavesApi.create({
                  employeeId: user.role === 'employee' && user.employeeId ? user.employeeId : leaveForm.employeeId,
                  leaveType: leaveForm.leaveType,
                  startDate: leaveForm.startDate,
                  endDate: leaveForm.endDate,
                  status: isManager ? leaveForm.status : 'pending',
                  reason: leaveForm.reason || undefined,
                })
                setShowModal(false)
                notify('Leave request saved')
                await loadData()
              } catch (err) {
                setError(getErrorMessage(err))
              } finally {
                setBusy(false)
              }
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button type="button" className="drawer-close icon-button" onClick={() => setShowModal(false)}>
              <X size={18} />
            </button>
            <div className="eyebrow">LEAVES</div>
            <h2>Create leave request</h2>
            {isManager && (
              <>
                <label className="form-label">Employee</label>
                <select className="select-control" required value={leaveForm.employeeId} onChange={(e) => setLeaveForm({ ...leaveForm, employeeId: e.target.value })}>
                  <option value="">Select employee...</option>
                  {employees.map((emp) => (
                    <option key={emp._id} value={emp._id}>
                      {emp.name} ({emp.employeeCode})
                    </option>
                  ))}
                </select>
              </>
            )}
            <div className="modal-row">
              <div>
                <label className="form-label">Leave type</label>
                <select className="select-control" value={leaveForm.leaveType} onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value as LeaveType })}>
                  <option value="planned">planned</option>
                  <option value="sick">sick</option>
                  <option value="casual">casual</option>
                  <option value="comp_off">comp_off</option>
                  <option value="other">other</option>
                </select>
              </div>
              {isManager && (
                <div>
                  <label className="form-label">Initial status</label>
                  <select className="select-control" value={leaveForm.status} onChange={(e) => setLeaveForm({ ...leaveForm, status: e.target.value as 'pending' | 'approved' })}>
                    <option value="pending">Pending</option>
                    <option value="approved">Approved</option>
                  </select>
                </div>
              )}
            </div>
            <div className="modal-row">
              <div>
                <label className="form-label">Start date</label>
                <input className="text-control" type="date" required value={leaveForm.startDate} onChange={(e) => setLeaveForm({ ...leaveForm, startDate: e.target.value })} />
              </div>
              <div>
                <label className="form-label">End date</label>
                <input className="text-control" type="date" required value={leaveForm.endDate} onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })} />
              </div>
            </div>
            <label className="form-label">Reason</label>
            <input className="text-control" value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} placeholder="Optional notes" />
            <button className="btn btn-primary full" type="submit" disabled={busy}>
              <Plus size={15} /> Submit leave
            </button>
          </form>
        </div>
      )}

      {showModal && tab === 'availability' && (
        <div className="overlay" onClick={() => setShowModal(false)}>
          <form
            className="modal"
            onSubmit={async (e) => {
              e.preventDefault()
              setBusy(true)
              try {
                await availabilityApi.create({
                  employeeId: availForm.employeeId,
                  fixedWeeklyOffs: availForm.fixedWeeklyOffs,
                  preferredWeeklyOffs: availForm.preferredWeeklyOffs,
                  unavailableDates: availForm.unavailableDates
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                  effectiveFrom: availForm.effectiveFrom,
                  status: availForm.status,
                  notes: availForm.notes || undefined,
                })
                setShowModal(false)
                notify('Availability record saved')
                await loadData()
              } catch (err) {
                setError(getErrorMessage(err))
              } finally {
                setBusy(false)
              }
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button type="button" className="drawer-close icon-button" onClick={() => setShowModal(false)}>
              <X size={18} />
            </button>
            <div className="eyebrow">AVAILABILITY</div>
            <h2>Set weekly offs & unavailability</h2>
            <label className="form-label">Employee</label>
            <select className="select-control" required value={availForm.employeeId} onChange={(e) => setAvailForm({ ...availForm, employeeId: e.target.value })}>
              <option value="">Select employee...</option>
              {employees.map((emp) => (
                <option key={emp._id} value={emp._id}>
                  {emp.name} ({emp.employeeCode})
                </option>
              ))}
            </select>
            <label className="form-label">Unavailable dates (comma separated YYYY-MM-DD)</label>
            <input className="text-control" value={availForm.unavailableDates} onChange={(e) => setAvailForm({ ...availForm, unavailableDates: e.target.value })} placeholder="2026-12-24, 2026-12-26" />
            <label className="form-label">Effective from</label>
            <input className="text-control" type="date" required value={availForm.effectiveFrom} onChange={(e) => setAvailForm({ ...availForm, effectiveFrom: e.target.value })} />
            <button className="btn btn-primary full" type="submit" disabled={busy}>
              <Plus size={15} /> Save availability
            </button>
          </form>
        </div>
      )}
    </>
  )
}

export function HolidaysView({
  user,
  month,
  onChangeMonth,
  onImport,
  notify,
  refreshToken,
}: {
  user: UserSummary
  month: string
  onChangeMonth: (m: string) => void
  onImport: () => void
  notify: (msg: string) => void
  refreshToken: number
}) {
  const [holidays, setHolidays] = useState<HolidayDto[]>([])
  const [brands, setBrands] = useState<BrandDto[]>([])
  const [error, setError] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ date: `${month}-25`, name: '', scope: 'company' as 'company' | 'brand' | 'region', brandId: '', region: '' })

  const isManager = isOrgAdminRole(user.role)

  const loadHolidays = useCallback(async (signal?: AbortSignal) => {
    setError('')
    try {
      const [hRes, bRes] = await Promise.all([
        holidaysApi.list({ limit: 150, status: 'active' }, signal),
        brandsApi.list({ limit: 100 }, signal),
      ])
      setHolidays(hRes.data)
      setBrands(bRes.data)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(getErrorMessage(err, 'Failed to load holidays'))
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadHolidays(controller.signal)
    return () => controller.abort()
  }, [loadHolidays, refreshToken])

  const [y, m] = month.split('-').map(Number)
  const firstDayWd = new Date(Date.UTC(y, m - 1, 1)).getUTCDay()
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const monthHolidays = new Map(holidays.filter((h) => h.date.startsWith(month)).map((h) => [Number(h.date.slice(8, 10)), h]))

  const shiftM = (delta: number) => {
    const dt = new Date(Date.UTC(y, m - 1 + delta, 1))
    onChangeMonth(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`)
  }

  return (
    <>
      <PageHeading
        eyebrow="CALENDAR"
        title="Holidays"
        description="Company-wide, brand-specific, and regional public holidays."
        secondary={
          isManager ? (
            <button className="btn btn-outline" onClick={onImport}>
              <Upload size={15} /> Import holidays
            </button>
          ) : undefined
        }
        action={isManager ? () => setShowModal(true) : undefined}
        actionLabel={isManager ? 'Add holiday' : undefined}
      />

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="holiday-layout">
        <section className="panel holiday-calendar">
          <div className="panel-head">
            <div>
              <h2>{month}</h2>
              <p>Sunday = column 1</p>
            </div>
            <div>
              <button className="icon-button" onClick={() => shiftM(-1)} aria-label="Previous month">
                <ChevronLeft size={16} />
              </button>
              <button className="icon-button" onClick={() => shiftM(1)} aria-label="Next month">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
          <div className="calendar-grid">
            {WEEKDAY_NAMES.map((d) => (
              <b key={d}>{d}</b>
            ))}
            {Array.from({ length: 42 }, (_, i) => {
              const day = i - firstDayWd + 1
              const inMonth = day >= 1 && day <= daysInMonth
              const hol = inMonth ? monthHolidays.get(day) : undefined
              return (
                <span key={i} className={`${inMonth ? '' : 'outside'} ${hol ? 'holiday-date' : ''}`} title={hol?.name}>
                  {inMonth ? day : ''}
                  {hol && <i />}
                </span>
              )
            })}
          </div>
          <div className="roster-legend">
            <span>
              <i className="cell-swatch holiday" />
              Active holiday
            </span>
          </div>
        </section>

        <section className="panel upcoming-holidays">
          <div className="panel-head">
            <div>
              <h2>Configured holidays ({holidays.length})</h2>
              <p>Active non-working dates</p>
            </div>
          </div>
          {holidays.map((h) => (
            <div className="holiday-row" key={h._id}>
              <div className={`holiday-datebox ${h.date.startsWith(month) ? 'today' : ''}`}>
                <b>{h.date.slice(8, 10)}</b>
                <small>{h.date.slice(0, 7)}</small>
              </div>
              <span>
                <b>{h.name}</b>
                <small>
                  {h.scope} {h.region ? `· ${h.region}` : ''}
                </small>
              </span>
              {isManager && (
                <button
                  className="icon-button"
                  onClick={async () => {
                    await holidaysApi.deactivate(h._id)
                    notify(`Deactivated ${h.name}`)
                    await loadHolidays()
                  }}
                  aria-label={`Deactivate ${h.name}`}
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          ))}
        </section>
      </div>

      {showModal && (
        <div className="overlay" onClick={() => setShowModal(false)}>
          <form
            className="modal"
            onSubmit={async (e) => {
              e.preventDefault()
              setBusy(true)
              try {
                await holidaysApi.create({
                  date: form.date,
                  name: form.name,
                  scope: form.scope,
                  brandId: form.scope === 'brand' ? form.brandId : null,
                  region: form.scope === 'region' ? form.region : null,
                })
                setShowModal(false)
                notify('Holiday created')
                await loadHolidays()
              } catch (err) {
                setError(getErrorMessage(err))
              } finally {
                setBusy(false)
              }
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button type="button" className="drawer-close icon-button" onClick={() => setShowModal(false)}>
              <X size={18} />
            </button>
            <div className="eyebrow">HOLIDAYS</div>
            <h2>Add holiday</h2>
            <label className="form-label">Date</label>
            <input className="text-control" type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            <label className="form-label">Holiday name</label>
            <input className="text-control" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Republic Day" />
            <label className="form-label">Scope</label>
            <select className="select-control" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value as 'company' | 'brand' | 'region' })}>
              <option value="company">Company-wide</option>
              <option value="brand">Brand-specific</option>
              <option value="region">Region-specific</option>
            </select>
            {form.scope === 'brand' && (
              <>
                <label className="form-label">Brand</label>
                <select className="select-control" required value={form.brandId} onChange={(e) => setForm({ ...form, brandId: e.target.value })}>
                  <option value="">Select brand...</option>
                  {brands.map((b) => (
                    <option key={b._id} value={b._id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </>
            )}
            {form.scope === 'region' && (
              <>
                <label className="form-label">Region</label>
                <input className="text-control" required value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} placeholder="IN-BLR" />
              </>
            )}
            <button className="btn btn-primary full" type="submit" disabled={busy}>
              <Plus size={15} /> Create holiday
            </button>
          </form>
        </div>
      )}
    </>
  )
}
