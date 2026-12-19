'use client'

import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  MoreHorizontal,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Upload,
  Users,
} from 'lucide-react'
import Link from 'next/link'
import React, { useCallback, useEffect, useState } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  brandsApi,
  isOrgAdminRole,
  podsApi,
  reportsApi,
  type BrandDto,
  type DashboardReportDto,
  type PodDto,
  type UserSummary,
} from '@/src/services/api'
import { getConflictTitle } from './conflicts-view'
import { ErrorBanner, getErrorMessage, Kpi, PageHeading, StatusBadge } from './ui-primitives'

export function DashboardView({
  user,
  month,
  onImport,
  onAddEmployee,
  onGenerate,
}: {
  user: UserSummary
  month: string
  onImport: () => void
  onAddEmployee: () => void
  onGenerate: () => void
}) {
  const [data, setData] = useState<DashboardReportDto | null>(null)
  const [pods, setPods] = useState<PodDto[]>([])
  const [brands, setBrands] = useState<BrandDto[]>([])
  const [podId, setPodId] = useState('')
  const [brandId, setBrandId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const isManager = isOrgAdminRole(user.role)

  const loadDashboard = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError('')
      try {
        const [dashRes, podsRes, brandsRes] = await Promise.all([
          reportsApi.dashboard({ month: month || undefined, podId: podId || undefined, brandId: brandId || undefined }, signal),
          podsApi.list({ limit: 100 }, signal),
          brandsApi.list({ limit: 100 }, signal),
        ])
        setData(dashRes.data)
        setPods(podsRes.data)
        setBrands(brandsRes.data)
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setError(getErrorMessage(err, 'Failed to load dashboard metrics'))
      } finally {
        setLoading(false)
      }
    },
    [month, podId, brandId],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadDashboard(controller.signal)
    return () => controller.abort()
  }, [loadDashboard])

  const kpis = data?.kpis
  const activeRoster = data?.activeRoster
  const firstName = user.name.split(' ')[0] || 'there'

  return (
    <>
      <PageHeading
        title={`Welcome back, ${firstName}`}
        description={`Workforce metrics for ${data?.month || month} · ${activeRoster ? `Roster v${activeRoster.version} (${activeRoster.status})` : 'No roster generated yet'}`}
        secondary={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button className="btn btn-outline" onClick={() => void loadDashboard()} disabled={loading}>
              <RefreshCw size={14} /> Refresh
            </button>
            {isManager && (
              <button className="btn btn-outline" onClick={onImport}>
                <Upload size={15} /> Import data
              </button>
            )}
          </div>
        }
        action={isManager ? onGenerate : undefined}
        actionLabel={isManager ? 'Generate roster' : undefined}
      />

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {activeRoster?.stale && (
        <div className="demo-banner">
          <span className="demo-tag">STALE ROSTER</span>
          <span>Master data changed since this roster was validated. Revalidate or clone before publishing.</span>
          <Link href="/roster">
            Open roster <ArrowRight size={13} />
          </Link>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        {isManager && (
          <select className="filter-select" value={podId} onChange={(e) => setPodId(e.target.value)} aria-label="Filter dashboard by pod">
            <option value="">All pods</option>
            {pods.map((p) => (
              <option key={p._id} value={p._id}>
                {p.name} ({p.code})
              </option>
            ))}
          </select>
        )}
        <select className="filter-select" value={brandId} onChange={(e) => setBrandId(e.target.value)} aria-label="Filter dashboard by brand">
          <option value="">All brands</option>
          {brands.map((b) => (
            <option key={b._id} value={b._id}>
              {b.name} ({b.code})
            </option>
          ))}
        </select>
        <span className="muted-cell" style={{ fontSize: 11, marginLeft: 'auto' }}>
          {loading ? 'Loading live MongoDB metrics...' : `${kpis?.employeesOnLeave ?? 0} on leave · ${kpis?.upcomingWeeklyOffs ?? 0} scheduled offs`}
        </span>
      </div>

      <div className="kpi-grid">
        <Kpi
          label="Coverage this month"
          value={kpis ? `${kpis.coveragePercent}%` : '—'}
          change={activeRoster ? activeRoster.status.toUpperCase() : 'NO ROSTER'}
          detail={activeRoster ? `v${activeRoster.version} · ${data?.month}` : 'Generate a draft'}
          tone="green"
          icon={<Activity size={18} />}
        />
        <Kpi
          label="Total employees"
          value={kpis ? String(kpis.activeEmployees) : '—'}
          change={`${kpis?.podsCount ?? 0} pods`}
          detail={`${kpis?.totalEmployees ?? 0} total in directory`}
          icon={<Users size={18} />}
        />
        <Kpi
          label="Active brands"
          value={kpis ? String(kpis.activeBrands) : '—'}
          change={`${kpis?.activeProcesses ?? 0} processes`}
          detail={`${kpis?.activeBrandProcesses ?? 0} brand-process links`}
          tone="tan"
          icon={<Activity size={18} />}
        />
        <Kpi
          label="Open conflicts"
          value={kpis ? String(kpis.openConflictsTotal) : '—'}
          change={`${kpis?.openBlockingConflicts ?? 0} blocking`}
          detail={`${kpis?.openWarnings ?? 0} warnings`}
          tone={(kpis?.openBlockingConflicts ?? 0) > 0 ? 'red' : 'green'}
          icon={<AlertTriangle size={18} />}
        />
      </div>

      <div className="dashboard-grid">
        <section className="panel coverage-panel">
          <div className="panel-head">
            <div>
              <h2>Coverage overview</h2>
              <p>Daily staffing coverage vs. requirement ({data?.month || month})</p>
            </div>
            {activeRoster && <StatusBadge value={activeRoster.status} />}
          </div>
          <div className="chart-legend">
            <span>
              <i className="legend-dot brown-dot" />
              Actual coverage
            </span>
            <span>
              <i className="legend-line" />
              Target coverage (95%)
            </span>
          </div>
          <div className="coverage-chart">
            {data?.dailyCoverageTrend?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.dailyCoverageTrend} margin={{ top: 8, right: 8, left: -22, bottom: 0 }}>
                  <defs>
                    <linearGradient id="coverageFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#805638" stopOpacity={0.18} />
                      <stop offset="100%" stopColor="#805638" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 5" vertical={false} stroke="var(--grid)" />
                  <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: 'var(--muted-text)' }} dy={10} />
                  <YAxis domain={[0, 100]} axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--muted-text)' }} tickFormatter={(v) => `${v}%`} />
                  <Tooltip contentStyle={{ borderRadius: 10, border: '1px solid var(--line)', background: 'var(--card)', fontSize: 12 }} />
                  <Area type="monotone" dataKey="coverage" stroke="#805638" strokeWidth={2.5} fill="url(#coverageFill)" />
                  <Area type="monotone" dataKey="target" stroke="#B28A68" strokeWidth={1.4} strokeDasharray="5 5" fill="transparent" />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="empty-detail" style={{ minHeight: 170 }}>
                <span>No roster coverage data for {data?.month || month}.</span>
              </div>
            )}
          </div>
          <div className="chart-summary">
            <div>
              <span className={`status-dot ${(kpis?.coveragePercent ?? 0) >= 95 ? 'success' : 'warning'}`} />
              Coverage is <b>{(kpis?.coveragePercent ?? 0) >= 95 ? 'on track' : 'below target'}</b>
            </div>
            <span>
              {kpis?.coveragePercent ?? 0}% avg. <span className="muted-cell">· Target 95%</span>
            </span>
          </div>
        </section>

        <section className="panel brand-panel">
          <div className="panel-head">
            <div>
              <h2>Coverage by brand</h2>
              <p>Scheduled vs. minimum required</p>
            </div>
            <Link href="/brands" className="icon-link" aria-label="View brands">
              <ArrowRight size={17} />
            </Link>
          </div>
          <div className="brand-chart">
            {data?.brandCoverage?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.brandCoverage.slice(0, 6)} layout="vertical" margin={{ top: 2, right: 8, left: 0, bottom: 0 }}>
                  <XAxis type="number" domain={[0, 100]} hide />
                  <YAxis type="category" dataKey="code" axisLine={false} tickLine={false} width={60} tick={{ fontSize: 11, fill: 'var(--muted-text)' }} />
                  <Tooltip formatter={(v) => `${v}%`} />
                  <Bar dataKey="coverage" fill="#9A7353" radius={[0, 5, 5, 0]} barSize={11} background={{ fill: 'var(--bar-bg)', radius: 5 }} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="empty-detail" style={{ minHeight: 150 }}>
                <span>No brand coverage metrics yet.</span>
              </div>
            )}
          </div>
          <Link href="/reports" className="panel-link">
            View coverage report <ArrowRight size={14} />
          </Link>
        </section>

        <section className="panel conflict-panel">
          <div className="panel-head">
            <div>
              <h2>Needs attention</h2>
              <p>Open conflicts in active roster</p>
            </div>
            <Link href="/conflicts" className="count-badge">
              {kpis?.openConflictsTotal ?? 0} open
            </Link>
          </div>
          <div className="conflict-list">
            {data?.openConflicts?.length ? (
              data.openConflicts.slice(0, 4).map((c) => {
                const brandName = typeof c.brandId === 'object' && c.brandId ? c.brandId.name : 'Brand'
                return (
                  <Link href="/conflicts" className="conflict-row" key={c._id}>
                    <span className={`conflict-symbol ${c.severity === 'blocking' ? 'blocking' : 'warning'}`}>
                      <AlertTriangle size={15} />
                    </span>
                    <span className="conflict-copy">
                      <b>{getConflictTitle(c)}</b>
                      <small>
                        {brandName} · {c.date}
                      </small>
                    </span>
                    <span className={`severity-dot ${c.severity === 'blocking' ? 'red' : 'amber'}`} />
                    <ArrowRight size={14} className="row-arrow" />
                  </Link>
                )
              })
            ) : (
              <div className="empty-detail" style={{ minHeight: 150 }}>
                <span>No open conflicts in this roster.</span>
              </div>
            )}
          </div>
          <Link href="/conflicts" className="panel-link">
            Open conflict center <ArrowRight size={14} />
          </Link>
        </section>

        <section className="panel activity-panel">
          <div className="panel-head">
            <div>
              <h2>Recent activity</h2>
              <p>Latest backend audit events</p>
            </div>
            <Link href="/reports" className="icon-link" aria-label="View audit log">
              <MoreHorizontal size={18} />
            </Link>
          </div>
          <div className="activity-list">
            {data?.recentActivity?.length ? (
              data.recentActivity.slice(0, 5).map((item, i) => (
                <div className="activity-row" key={item.id}>
                  <span className={`activity-icon activity-${i % 4}`}>
                    <Activity size={14} />
                  </span>
                  <span>
                    <b>{item.action}</b>
                    <small>{item.summary}</small>
                  </span>
                  <time>{new Date(item.createdAt).toLocaleDateString()}</time>
                </div>
              ))
            ) : (
              <div className="empty-detail" style={{ minHeight: 150 }}>
                <span>No recent activity logged.</span>
              </div>
            )}
          </div>
        </section>
      </div>

      {isManager && (
        <>
          <section className="setup-progress panel">
            <div className="setup-icon">
              <SlidersHorizontal size={19} />
            </div>
            <div className="setup-copy">
              <b>Workspace readiness</b>
              <span>Configure pods, employees, brands, working rules, and holidays before publishing rosters.</span>
            </div>
            <div className="progress-wrap">
              <div className="progress-track">
                <span
                  style={{
                    width: `${kpis ? Math.round((kpis.setupCompletedSteps / kpis.setupTotalSteps) * 100) : 0}%`,
                  }}
                />
              </div>
              <small>
                {kpis?.setupCompletedSteps ?? 0} of {kpis?.setupTotalSteps ?? 7} steps
              </small>
            </div>
            <Link href="/setup" className="btn btn-outline">
              Open setup <ArrowRight size={15} />
            </Link>
          </section>

          <section className="quick-actions">
            <div>
              <b>Quick actions</b>
              <span>Common workforce tasks</span>
            </div>
            <button onClick={onImport}>
              <Upload size={17} /> Import data
            </button>
            <button onClick={onAddEmployee}>
              <Plus size={17} /> Add employee
            </button>
            <Link href="/availability">
              <CalendarDays size={17} /> Manage leaves
            </Link>
            <Link href="/conflicts">
              <AlertTriangle size={17} /> View conflicts
            </Link>
          </section>
        </>
      )}
    </>
  )
}
