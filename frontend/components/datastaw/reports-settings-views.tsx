'use client'

import {
  Activity,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  CloudUpload,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
} from 'lucide-react'
import Link from 'next/link'
import React, { useCallback, useEffect, useState } from 'react'
import {
  auditApi,
  employeesApi,
  isOrgAdminRole,
  organizationsApi,
  podsApi,
  reportsApi,
  settingsApi,
  type AuditEventDto,
  type DashboardReportDto,
  type EmployeeDto,
  type InvitationDto,
  type OrganizationSummary,
  type PodDto,
  type RosterSummaryDto,
  type SettingsDto,
  type UserSummary,
} from '@/src/services/api'
import { ErrorBanner, getErrorMessage, PageHeading, StatusBadge } from './ui-primitives'

export function ReportsView({
  user,
  month,
}: {
  user: UserSummary
  month: string
}) {
  const [summary, setSummary] = useState<{
    month: string
    averageCoverage: number
    brandStaffingReport: Array<{ brandId: string; brandName: string; brandCode: string; processName: string; requiredSlots: number; actualSlots: number; coveragePercent: number }>
    workloadDistribution: { balanced: number; highLoad: number; lowLoad: number }
    employeeWorkload: Array<{ employeeId: string; employeeCode: string; name: string; workDays: number; offDays: number; leaveDays: number; holidayDays: number }>
    rosterHistory: RosterSummaryDto[]
  } | null>(null)
  const [audits, setAudits] = useState<AuditEventDto[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadReports = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError('')
    try {
      const [sumRes, auditRes] = await Promise.all([
        reportsApi.summary({ month }, signal),
        user.role !== 'employee' ? auditApi.list({ limit: 25 }, signal) : Promise.resolve({ data: [] as AuditEventDto[] }),
      ])
      setSummary(sumRes.data)
      setAudits(auditRes.data)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(getErrorMessage(err, 'Failed to load reports'))
    } finally {
      setLoading(false)
    }
  }, [month, user.role])

  useEffect(() => {
    const controller = new AbortController()
    void loadReports(controller.signal)
    return () => controller.abort()
  }, [loadReports])

  return (
    <>
      <PageHeading
        eyebrow="ANALYTICS & AUDIT"
        title="Reports"
        description="Backend-aggregated coverage, workload distribution, roster lifecycle history, and append-only audit log."
        secondary={
          <button className="btn btn-outline" onClick={() => void loadReports()} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        }
      />

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="dashboard-grid report-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Brand-process staffing report</h2>
              <p>Month {summary?.month || month} · Avg coverage {summary?.averageCoverage ?? 0}%</p>
            </div>
          </div>
          {summary?.brandStaffingReport?.length ? (
            summary.brandStaffingReport.slice(0, 10).map((b, i) => (
              <div className="report-brand" key={`${b.brandId}-${i}`}>
                <span>
                  {b.brandCode} · {b.processName}
                </span>
                <div className="progress-track">
                  <i style={{ width: `${b.coveragePercent}%` }} />
                </div>
                <b>{b.coveragePercent}%</b>
              </div>
            ))
          ) : (
            <p className="subheading">No roster coverage report available for {month}.</p>
          )}
        </section>

        <section className="panel workload-panel">
          <div className="panel-head">
            <div>
              <h2>Workload distribution</h2>
              <p>Scheduled work days across active employees</p>
            </div>
          </div>
          <div className="workload">
            <div>
              <b>{summary?.workloadDistribution.balanced ?? 0}</b>
              <span>Balanced</span>
            </div>
            <div>
              <b>{summary?.workloadDistribution.highLoad ?? 0}</b>
              <span>High load</span>
            </div>
            <div>
              <b>{summary?.workloadDistribution.lowLoad ?? 0}</b>
              <span>Low load</span>
            </div>
          </div>
          <div className="workload-list">
            {summary?.employeeWorkload?.length ? (
              summary.employeeWorkload.map((w) => (
                <div className="history-row" key={w.employeeId}>
                  <span>
                    <b>{w.name}</b>
                    <small>{w.employeeCode}</small>
                  </span>
                  <time>
                    {w.workDays}W · {w.offDays}O · {w.leaveDays}L
                  </time>
                </div>
              ))
            ) : (
              <div className="empty-detail" style={{ minHeight: 160 }}>
                <span>No active employee workload records for {summary?.month || month}.</span>
              </div>
            )}
          </div>
          {summary?.employeeWorkload?.length ? (
            <div className="workload-foot">
              <span>Showing {summary.employeeWorkload.length} active employee(s)</span>
              <span>Work · Off · Leave</span>
            </div>
          ) : null}
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Roster version history</h2>
              <p>Draft, validated, published, superseded, archived</p>
            </div>
          </div>
          {summary?.rosterHistory?.map((r) => (
            <div className="history-row" key={r._id}>
              <span>
                <b>
                  {r.month} · v{r.version}
                </b>
                <small>
                  blocking: {r.blockingConflictCount} · warnings: {r.warningCount}
                </small>
              </span>
              <StatusBadge value={r.status} />
            </div>
          ))}
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Audit log (append-only)</h2>
              <p>Recent system mutations</p>
            </div>
          </div>
          <div style={{ maxHeight: 260, overflow: 'auto' }}>
            {audits.length ? (
              audits.map((a) => (
                <div className="history-row" key={a._id}>
                  <span>
                    <b>
                      {a.action} · {a.entityType}
                    </b>
                    <small>{a.summary}</small>
                  </span>
                  <time>{new Date(a.createdAt).toLocaleDateString()}</time>
                </div>
              ))
            ) : (
              <p className="subheading">Audit events are visible to Managers and Pod Leads.</p>
            )}
          </div>
        </section>
      </div>
    </>
  )
}

export function SettingsView({
  user,
  dark,
  onToggleDark,
  notify,
}: {
  user: UserSummary
  dark: boolean
  onToggleDark: () => void
  notify: (msg: string) => void
}) {
  const [settings, setSettings] = useState<SettingsDto | null>(null)
  const [timezone, setTimezone] = useState('Asia/Kolkata')
  const [weekStartsOn, setWeekStartsOn] = useState(0)
  const [offsPerWeek, setOffsPerWeek] = useState(1)
  const [quotaCountsHoliday, setQuotaCountsHoliday] = useState(false)
  const [maxConsecutiveWorkDays, setMaxConsecutiveWorkDays] = useState(6)
  const [maxAssignmentsPerEmployeePerDay, setMaxAssignmentsPerEmployeePerDay] = useState(3)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isManager = isOrgAdminRole(user.role)

  const [organization, setOrganization] = useState<OrganizationSummary | null>(null)
  const [invitations, setInvitations] = useState<InvitationDto[]>([])
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<'employee' | 'pod_lead'>('employee')
  const [inviteHours, setInviteHours] = useState(72)
  const [inviteBusy, setInviteBusy] = useState(false)
  const [lastCreatedCode, setLastCreatedCode] = useState('')

  const loadSettings = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await settingsApi.get(signal)
      const s = res.data
      setSettings(s)
      setTimezone(s.timezone)
      setWeekStartsOn(s.weekStartsOn)
      setOffsPerWeek(s.offsPerWeek)
      setQuotaCountsHoliday(s.quotaCountsHoliday)
      setMaxConsecutiveWorkDays(s.maxConsecutiveWorkDays ?? 6)
      setMaxAssignmentsPerEmployeePerDay(s.maxAssignmentsPerEmployeePerDay)

      const orgRes = await organizationsApi.current(signal).catch(() => null)
      if (orgRes?.data) setOrganization(orgRes.data)
      if (isManager) {
        const invRes = await organizationsApi.listInvitations(signal).catch(() => null)
        if (invRes?.data) setInvitations(invRes.data)
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(getErrorMessage(err, 'Failed to load settings'))
    }
  }, [isManager])

  useEffect(() => {
    const controller = new AbortController()
    void loadSettings(controller.signal)
    return () => controller.abort()
  }, [loadSettings])

  const handleSave = async () => {
    if (!isManager || !settings) return
    setBusy(true)
    setError('')
    try {
      const res = await settingsApi.update({
        timezone,
        weekStartsOn,
        offsPerWeek,
        quotaCountsHoliday,
        maxConsecutiveWorkDays,
        maxAssignmentsPerEmployeePerDay,
        expectedRevision: settings.revision,
      })
      setSettings(res.data)
      notify('Company scheduling settings saved')
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to save settings'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="WORKSPACE PREFERENCES"
        title="Settings"
        description="Configure scheduling guardrails, weekly-off quotas, timezone, and workspace appearance."
      />

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="settings-grid">
        <section className="panel settings-section">
          <h2>Company scheduling policy</h2>
          <p>
            Revision: {settings?.revision ?? '—'} · Master data revision: {settings?.masterDataRevision ?? '—'}
          </p>
          <label className="form-label">Company timezone</label>
          <input className="text-control" value={timezone} onChange={(e) => setTimezone(e.target.value)} disabled={!isManager} />

          <label className="form-label">Week starts on</label>
          <select className="select-control" value={weekStartsOn} onChange={(e) => setWeekStartsOn(Number(e.target.value))} disabled={!isManager}>
            <option value={0}>Sunday</option>
            <option value={1}>Monday</option>
          </select>

          <label className="form-label">Offs per week (month-clipped quota)</label>
          <input
            type="number"
            min={0}
            max={6}
            className="text-control"
            value={offsPerWeek}
            onChange={(e) => setOffsPerWeek(Number(e.target.value))}
            disabled={!isManager}
          />

          <div className="setting-row" style={{ marginTop: 10 }}>
            <span>
              <b>Holidays count toward weekly-off quota</b>
              <small>quotaCountsHoliday policy</small>
            </span>
            <button
              type="button"
              className={`switch ${quotaCountsHoliday ? 'on' : ''}`}
              onClick={() => isManager && setQuotaCountsHoliday(!quotaCountsHoliday)}
              role="switch"
              aria-checked={quotaCountsHoliday}
            >
              <i />
            </button>
          </div>
        </section>

        <section className="panel settings-section">
          <h2>Appearance</h2>
          <p>Personalize your DataStraw workspace.</p>
          <div className="setting-row">
            <span>
              <b>Dark theme</b>
              <small>Use a low-light workspace palette</small>
            </span>
            <button className={`switch ${dark ? 'on' : ''}`} onClick={onToggleDark} role="switch" aria-checked={dark}>
              <i />
            </button>
          </div>

          <h2 style={{ marginTop: 18 }}>Scheduling guardrails</h2>
          <label className="form-label">Max consecutive work days</label>
          <input
            type="number"
            min={1}
            max={31}
            className="text-control"
            value={maxConsecutiveWorkDays}
            onChange={(e) => setMaxConsecutiveWorkDays(Number(e.target.value))}
            disabled={!isManager}
          />
          <label className="form-label">Max assignments per employee per day</label>
          <input
            type="number"
            min={1}
            max={10}
            className="text-control"
            value={maxAssignmentsPerEmployeePerDay}
            onChange={(e) => setMaxAssignmentsPerEmployeePerDay(Number(e.target.value))}
            disabled={!isManager}
          />

          {isManager && (
            <button className="btn btn-primary full" onClick={() => void handleSave()} disabled={busy}>
              <ShieldCheck size={15} /> {busy ? 'Saving...' : 'Save settings'}
            </button>
          )}
        </section>
      </div>

      {organization && (
        <section className="panel" style={{ marginTop: 18, padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
            <div>
              <h2 style={{ margin: 0 }}>Organization &amp; Team Invitations</h2>
              <p className="subheading" style={{ margin: '4px 0 0' }}>
                Organization: <b>{organization.name}</b> · Code: <code style={{ fontWeight: 700 }}>{organization.organizationCode}</code>
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                void navigator.clipboard.writeText(organization.organizationCode)
                notify(`Copied organization code ${organization.organizationCode}`)
              }}
            >
              <Copy size={14} /> Copy Org Code
            </button>
          </div>

          {isManager && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, alignItems: 'end', marginBottom: 14 }}>
                <div>
                  <label className="form-label">Invitee email (optional lock)</label>
                  <input
                    className="text-control"
                    type="email"
                    placeholder="employee@company.com"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                  />
                </div>
                <div>
                  <label className="form-label">Assigned role</label>
                  <select
                    className="select-control"
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as 'employee' | 'pod_lead')}
                  >
                    <option value="employee">Employee (read-only + self leave)</option>
                    <option value="pod_lead">Pod Lead</option>
                  </select>
                </div>
                <div>
                  <label className="form-label">Expires in (hours)</label>
                  <input
                    className="text-control"
                    type="number"
                    min={1}
                    max={720}
                    value={inviteHours}
                    onChange={(e) => setInviteHours(Number(e.target.value) || 72)}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={inviteBusy}
                  onClick={async () => {
                    setInviteBusy(true)
                    setError('')
                    try {
                      const res = await organizationsApi.invite({
                        ...(inviteEmail.trim() ? { email: inviteEmail.trim() } : {}),
                        role: inviteRole,
                        expiresInHours: inviteHours,
                      })
                      setLastCreatedCode(res.data.code)
                      setInviteEmail('')
                      setInvitations((prev) => [res.data, ...prev])
                      notify(`Created single-use invitation code ${res.data.code}`)
                    } catch (err) {
                      setError(getErrorMessage(err, 'Failed to create invitation'))
                    } finally {
                      setInviteBusy(false)
                    }
                  }}
                >
                  <KeyRound size={14} /> {inviteBusy ? 'Generating...' : 'Generate invite code'}
                </button>
              </div>

              {lastCreatedCode && (
                <div className="panel" style={{ padding: 12, marginBottom: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <span>
                    Latest single-use invite code: <b style={{ fontFamily: 'monospace' }}>{lastCreatedCode}</b> (Share with organization code <b>{organization.organizationCode}</b>)
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      void navigator.clipboard.writeText(lastCreatedCode)
                      notify(`Copied invite code ${lastCreatedCode}`)
                    }}
                  >
                    <Copy size={13} /> Copy Code
                  </button>
                </div>
              )}

              {invitations.length > 0 && (
                <div style={{ overflowX: 'auto' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Code</th>
                        <th>Email</th>
                        <th>Role</th>
                        <th>Status</th>
                        <th>Expires</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invitations.map((inv) => (
                        <tr key={inv.id}>
                          <td style={{ fontFamily: 'monospace', fontWeight: 600 }}>{inv.code}</td>
                          <td>{inv.email ?? 'Any email (single-use)'}</td>
                          <td>{inv.role === 'pod_lead' ? 'Pod Lead' : 'Employee'}</td>
                          <td><StatusBadge value={inv.status} /></td>
                          <td>{inv.expiresAt.slice(0, 10)}</td>
                          <td style={{ display: 'flex', gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() => {
                                void navigator.clipboard.writeText(inv.code)
                                notify(`Copied ${inv.code}`)
                              }}
                            >
                              <Copy size={13} />
                            </button>
                            {inv.status === 'pending' && (
                              <button
                                type="button"
                                className="btn btn-secondary"
                                title="Revoke invitation"
                                onClick={async () => {
                                  try {
                                    await organizationsApi.revokeInvitation(inv.id)
                                    setInvitations((prev) =>
                                      prev.map((x) => (x.id === inv.id ? { ...x, status: 'revoked' } : x)),
                                    )
                                    notify(`Revoked ${inv.code}`)
                                  } catch (err) {
                                    setError(getErrorMessage(err, 'Failed to revoke invitation'))
                                  }
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </>
  )
}

export function SetupWizardView({
  onImport,
  notify,
}: {
  onImport: () => void
  notify: (msg: string) => void
}) {
  const [step, setStep] = useState(1)
  const [dash, setDash] = useState<DashboardReportDto | null>(null)
  const [pods, setPods] = useState<PodDto[]>([])
  const [employees, setEmployees] = useState<EmployeeDto[]>([])
  const [podForm, setPodForm] = useState({ code: '', name: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const loadState = useCallback(async () => {
    try {
      const [dRes, pRes, eRes] = await Promise.all([
        reportsApi.dashboard(),
        podsApi.list({ limit: 100 }),
        employeesApi.list({ limit: 150, status: 'active' }),
      ])
      setDash(dRes.data)
      setPods(pRes.data)
      setEmployees(eRes.data)
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load setup state'))
    }
  }, [])

  useEffect(() => {
    void loadState()
  }, [loadState])

  const steps = [
    { label: 'Company settings', link: '/settings', count: dash ? 1 : 0 },
    { label: 'Pods & leads', link: '/setup', count: pods.length },
    { label: 'Employees', link: '/employees', count: dash?.kpis.activeEmployees ?? 0 },
    { label: 'Brands', link: '/brands', count: dash?.kpis.activeBrands ?? 0 },
    { label: 'Processes & links', link: '/processes', count: dash?.kpis.activeBrandProcesses ?? 0 },
    { label: 'Assignments', link: '/assignments', count: 1 },
    { label: 'Working rules', link: '/rules', count: 1 },
    { label: 'Availability & leaves', link: '/availability', count: 1 },
    { label: 'Holidays', link: '/holidays', count: 1 },
    { label: 'Generate roster', link: '/roster', count: dash?.activeRoster ? 1 : 0 },
  ]

  return (
    <>
      <PageHeading
        eyebrow="WORKSPACE ONBOARDING"
        title="Initial setup & Pods"
        description="Configure pods, assign pod leads, or upload all workspace CSV/XLSX files in one step."
        action={onImport}
        actionLabel="Bulk workspace import"
      />

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="setup-layout">
        <aside className="panel setup-steps">
          <div className="setup-step-title">
            <b>Setup progress</b>
            <span>Step {step} of {steps.length}</span>
          </div>
          <div className="progress-track">
            <span style={{ width: `${Math.round((step / steps.length) * 100)}%` }} />
          </div>
          {steps.map((s, i) => (
            <button
              key={s.label}
              className={`wizard-step ${step === i + 1 ? 'active' : ''} ${s.count > 0 ? 'complete' : ''}`}
              onClick={() => setStep(i + 1)}
            >
              <span>{s.count > 0 ? <Check size={13} /> : i + 1}</span>
              {s.label}
              {s.count > 0 && <CheckCircle2 size={14} />}
            </button>
          ))}
        </aside>

        <section className="panel setup-form-panel">
          <div className="eyebrow">STEP {step} OF {steps.length}</div>
          <h2>{steps[step - 1].label}</h2>

          {step === 2 ? (
            <div style={{ marginTop: 14 }}>
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  setBusy(true)
                  setError('')
                  try {
                    await podsApi.create({ code: podForm.code.toUpperCase(), name: podForm.name })
                    setPodForm({ code: '', name: '' })
                    notify('Pod created')
                    await loadState()
                  } catch (err) {
                    setError(getErrorMessage(err))
                  } finally {
                    setBusy(false)
                  }
                }}
                style={{ display: 'flex', gap: 8, marginBottom: 16 }}
              >
                <input
                  className="text-control"
                  required
                  value={podForm.code}
                  onChange={(e) => setPodForm({ ...podForm, code: e.target.value })}
                  placeholder="POD-EPSILON"
                />
                <input
                  className="text-control"
                  required
                  style={{ flex: 1 }}
                  value={podForm.name}
                  onChange={(e) => setPodForm({ ...podForm, name: e.target.value })}
                  placeholder="Pod display name"
                />
                <button className="btn btn-primary" type="submit" disabled={busy}>
                  <Plus size={14} /> Add pod
                </button>
              </form>

              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Pod</th>
                      <th>Code</th>
                      <th>Pod lead (active pod member)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pods.map((p) => {
                      const podMembers = employees.filter((e) => e.podId === p._id)
                      return (
                        <tr key={p._id}>
                          <td>
                            <b>{p.name}</b>
                          </td>
                          <td>
                            <span className="code-tag">{p.code}</span>
                          </td>
                          <td>
                            <select
                              className="filter-select"
                              value={p.podLeadEmployeeId || ''}
                              onChange={async (e) => {
                                try {
                                  await podsApi.assignLead(p._id, e.target.value || null)
                                  notify(`Updated pod lead for ${p.name}`)
                                  await loadState()
                                } catch (err) {
                                  setError(getErrorMessage(err))
                                }
                              }}
                            >
                              <option value="">No lead assigned</option>
                              {podMembers.map((m) => (
                                <option key={m._id} value={m._id}>
                                  {m.name} ({m.employeeCode})
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="setup-empty">
              <span className="setup-empty-icon">
                {step === 3 ? <Users size={22} /> : step === 10 ? <CalendarDays size={22} /> : <CloudUpload size={22} />}
              </span>
              <b>
                {steps[step - 1].label} · Live MongoDB records ready
              </b>
              <p>Import spreadsheets or manage records directly in the dedicated module.</p>
              <div>
                <button className="btn btn-outline" onClick={onImport}>
                  <Upload size={15} /> Bulk import
                </button>
                <Link href={steps[step - 1].link} className="btn btn-primary">
                  Open {steps[step - 1].label} <ArrowRight size={15} />
                </Link>
              </div>
            </div>
          )}

          <div className="setup-footer">
            <button className="btn btn-ghost" onClick={() => setStep(Math.max(1, step - 1))}>
              <ChevronLeft size={15} /> Previous
            </button>
            <button className="btn btn-primary" onClick={() => setStep(Math.min(steps.length, step + 1))}>
              Next step <ArrowRight size={15} />
            </button>
          </div>
        </section>
      </div>
    </>
  )
}
