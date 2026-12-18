'use client'

import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import React, { useCallback, useEffect, useState } from 'react'
import {
  assignmentsApi,
  brandsApi,
  employeesApi,
  isOrgAdminRole,
  podsApi,
  processesApi,
  type AssignmentDto,
  type BrandDto,
  type BrandProcessDto,
  type EmployeeDto,
  type PaginationMeta,
  type PodDto,
  type ProcessDto,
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

export function EmployeesView({
  user,
  globalSearch,
  onImport,
  notify,
  refreshToken,
}: {
  user: UserSummary
  globalSearch: string
  onImport: () => void
  notify: (msg: string) => void
  refreshToken: number
}) {
  const [rows, setRows] = useState<EmployeeDto[]>([])
  const [pods, setPods] = useState<PodDto[]>([])
  const [meta, setMeta] = useState<PaginationMeta>({ page: 1, limit: 25, total: 0, totalPages: 1 })
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [podFilter, setPodFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<EmployeeDto | null>(null)
  const [form, setForm] = useState({
    employeeCode: '',
    name: '',
    email: '',
    podId: '',
    region: 'IN-DEFAULT',
    startDate: '2026-01-01',
    skills: '',
  })
  const [busy, setBusy] = useState(false)
  const [confirmDeactivate, setConfirmDeactivate] = useState<EmployeeDto | null>(null)
  const [detailEmp, setDetailEmp] = useState<EmployeeDto | null>(null)
  const [detailData, setDetailData] = useState<{
    assignments: AssignmentDto[]
    rosterHistory: Array<{ _id: string; date: string; status: string; offReason?: string | null }>
  } | null>(null)

  const isManager = isOrgAdminRole(user.role)
  const effectiveSearch = search || globalSearch

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError('')
      try {
        const [empRes, podRes] = await Promise.all([
          employeesApi.list(
            {
              page,
              limit: 25,
              search: effectiveSearch || undefined,
              podId: podFilter || undefined,
              status: statusFilter || undefined,
            },
            signal,
          ),
          podsApi.list({ limit: 100 }, signal),
        ])
        setRows(empRes.data)
        if (empRes.meta?.pagination) setMeta(empRes.meta.pagination)
        setPods(podRes.data)
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setError(getErrorMessage(err, 'Failed to load employees'))
      } finally {
        setLoading(false)
      }
    },
    [page, effectiveSearch, podFilter, statusFilter],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadData(controller.signal)
    return () => controller.abort()
  }, [loadData, refreshToken])

  const openCreate = () => {
    setEditing(null)
    setForm({
      employeeCode: '',
      name: '',
      email: '',
      podId: pods[0]?._id || '',
      region: 'IN-DEFAULT',
      startDate: '2026-01-01',
      skills: '',
    })
    setShowModal(true)
  }

  const openEdit = (emp: EmployeeDto) => {
    setEditing(emp)
    setForm({
      employeeCode: emp.employeeCode,
      name: emp.name,
      email: emp.email,
      podId: emp.podId,
      region: emp.region,
      startDate: emp.startDate,
      skills: emp.skills.join(', '),
    })
    setShowModal(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const skills = form.skills
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      if (editing) {
        await employeesApi.update(editing._id, {
          name: form.name,
          email: form.email,
          podId: form.podId,
          region: form.region,
          startDate: form.startDate,
          skills,
        })
        notify(`Updated ${form.name}`)
      } else {
        await employeesApi.create({
          employeeCode: form.employeeCode.toUpperCase(),
          name: form.name,
          email: form.email,
          podId: form.podId,
          region: form.region,
          startDate: form.startDate,
          skills,
        })
        notify(`Created employee ${form.name}`)
      }
      setShowModal(false)
      await loadData()
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to save employee'))
    } finally {
      setBusy(false)
    }
  }

  const handleDeactivate = async () => {
    if (!confirmDeactivate) return
    setBusy(true)
    setError('')
    try {
      await employeesApi.deactivate(confirmDeactivate._id)
      notify(`Deactivated ${confirmDeactivate.name}`)
      setConfirmDeactivate(null)
      await loadData()
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to deactivate employee'))
    } finally {
      setBusy(false)
    }
  }

  const openDetail = async (emp: EmployeeDto) => {
    setDetailEmp(emp)
    setDetailData(null)
    try {
      const [asg, hist] = await Promise.all([
        employeesApi.assignments(emp._id),
        employeesApi.rosterHistory(emp._id),
      ])
      setDetailData({ assignments: asg.data, rosterHistory: hist.data })
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load employee details'))
    }
  }

  const podMap = new Map(pods.map((p) => [p._id, p]))

  return (
    <>
      <PageHeading
        eyebrow="PEOPLE DIRECTORY"
        title="Employees"
        description="Manage workforce profiles, pods, employment dates, and assignments."
        secondary={
          isManager ? (
            <button className="btn btn-outline" onClick={onImport}>
              <Upload size={15} /> Import employees
            </button>
          ) : undefined
        }
        action={isManager ? openCreate : undefined}
        actionLabel={isManager ? 'Add employee' : undefined}
      />

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="panel directory-panel">
        <div className="directory-toolbar">
          <div className="roster-search">
            <Search size={15} />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              placeholder="Search by name, code, or email..."
            />
          </div>
          {isManager && (
            <select
              className="filter-select"
              value={podFilter}
              onChange={(e) => {
                setPodFilter(e.target.value)
                setPage(1)
              }}
            >
              <option value="">All pods</option>
              {pods.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <select
            className="filter-select"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value)
              setPage(1)
            }}
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Code</th>
                <th>Pod</th>
                <th>Skills</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted-cell" style={{ textAlign: 'center', padding: 28 }}>
                    {loading ? 'Loading employees...' : 'No employees found.'}
                  </td>
                </tr>
              ) : (
                rows.map((emp) => (
                  <tr key={emp._id} onClick={() => void openDetail(emp)}>
                    <td>
                      <div className="person-cell">
                        <div className={`avatar ${avatarClassForKey(emp.employeeCode)}`}>{getInitials(emp.name)}</div>
                        <span>
                          <b>{emp.name}</b>
                          <small>{emp.email}</small>
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="code-tag">{emp.employeeCode}</span>
                    </td>
                    <td>{podMap.get(emp.podId)?.name || emp.podId}</td>
                    <td>
                      {emp.skills.slice(0, 3).map((s) => (
                        <span className="skill-tag" key={s}>
                          {s}
                        </span>
                      ))}
                    </td>
                    <td>
                      <StatusBadge value={emp.status} />
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button className="icon-button" onClick={() => void openDetail(emp)} aria-label="View employee">
                          <Eye size={14} />
                        </button>
                        {isManager && (
                          <>
                            <button className="btn btn-outline btn-small" onClick={() => openEdit(emp)}>
                              Edit
                            </button>
                            {emp.status === 'active' && (
                              <button
                                className="icon-button"
                                onClick={() => setConfirmDeactivate(emp)}
                                aria-label={`Deactivate ${emp.name}`}
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="table-bottom">
          Showing {rows.length} of {meta.total} employee(s)
          <span>
            Page {meta.page} of {meta.totalPages}
            <button
              className="icon-button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous page"
            >
              <ChevronLeft size={15} />
            </button>
            <button
              className="icon-button"
              disabled={page >= meta.totalPages}
              onClick={() => setPage((p) => Math.min(meta.totalPages, p + 1))}
              aria-label="Next page"
            >
              <ChevronRight size={15} />
            </button>
          </span>
        </div>
      </div>

      {showModal && (
        <div className="overlay" onClick={() => setShowModal(false)}>
          <form className="modal" onSubmit={handleSubmit} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="drawer-close icon-button" onClick={() => setShowModal(false)}>
              <X size={18} />
            </button>
            <div className="eyebrow">PEOPLE DIRECTORY</div>
            <h2>{editing ? `Edit ${editing.name}` : 'Add an employee'}</h2>
            {!editing && (
              <>
                <label className="form-label">Employee code</label>
                <input
                  className="text-control"
                  required
                  value={form.employeeCode}
                  onChange={(e) => setForm({ ...form, employeeCode: e.target.value })}
                  placeholder="EMP-101"
                />
              </>
            )}
            <label className="form-label">Full name</label>
            <input
              className="text-control"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Aarav Sharma"
            />
            <label className="form-label">Work email</label>
            <input
              className="text-control"
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="aarav@datastraw.local"
            />
            <label className="form-label">Pod</label>
            <select
              className="select-control"
              required
              value={form.podId}
              onChange={(e) => setForm({ ...form, podId: e.target.value })}
            >
              <option value="">Select pod...</option>
              {pods
                .filter((p) => p.status === 'active')
                .map((p) => (
                  <option key={p._id} value={p._id}>
                    {p.name} ({p.code})
                  </option>
                ))}
            </select>
            <div className="modal-row">
              <div>
                <label className="form-label">Start date</label>
                <input
                  className="text-control"
                  type="date"
                  required
                  value={form.startDate}
                  onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                />
              </div>
              <div>
                <label className="form-label">Region</label>
                <input
                  className="text-control"
                  value={form.region}
                  onChange={(e) => setForm({ ...form, region: e.target.value })}
                />
              </div>
            </div>
            <label className="form-label">Skills (comma separated)</label>
            <input
              className="text-control"
              value={form.skills}
              onChange={(e) => setForm({ ...form, skills: e.target.value })}
              placeholder="chat, email"
            />
            <button type="submit" className="btn btn-primary full" disabled={busy}>
              <Plus size={15} /> {busy ? 'Saving...' : editing ? 'Save changes' : 'Create employee'}
            </button>
          </form>
        </div>
      )}

      {detailEmp && (
        <div className="overlay" onClick={() => setDetailEmp(null)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <button className="drawer-close icon-button" onClick={() => setDetailEmp(null)}>
              <X size={18} />
            </button>
            <div className="eyebrow">{detailEmp.employeeCode}</div>
            <h2>{detailEmp.name}</h2>
            <p className="subheading">
              {detailEmp.email} · {podMap.get(detailEmp.podId)?.name || detailEmp.podId}
            </p>
            <div className="detail-section">
              <b>Active assignments ({detailData?.assignments.length ?? 0})</b>
              {detailData ? (
                detailData.assignments.length ? (
                  detailData.assignments.map((a) => {
                    const bpCode =
                      typeof a.brandProcessId === 'object' && a.brandProcessId ? a.brandProcessId.code : a.brandProcessId
                    return (
                      <p key={a._id}>
                        {bpCode} · {a.role} {a.shiftStart ? `(${a.shiftStart}–${a.shiftEnd})` : ''} · {a.status}
                      </p>
                    )
                  })
                ) : (
                  <p>No assignments yet.</p>
                )
              ) : (
                <p>Loading...</p>
              )}
            </div>
            <div className="detail-section">
              <b>Recent roster entries</b>
              {detailData ? (
                detailData.rosterHistory.slice(0, 10).map((h) => (
                  <p key={h._id}>
                    {h.date}: <b>{h.status}</b> {h.offReason ? `(${h.offReason})` : ''}
                  </p>
                ))
              ) : (
                <p>Loading...</p>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDeactivate !== null}
        title={`Deactivate ${confirmDeactivate?.name || ''}?`}
        description="Historical roster data is preserved, and affected rosters will be revalidated automatically."
        confirmLabel="Deactivate"
        busy={busy}
        onConfirm={() => void handleDeactivate()}
        onCancel={() => setConfirmDeactivate(null)}
      />
    </>
  )
}

export function BrandsView({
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
  const [brands, setBrands] = useState<BrandDto[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [form, setForm] = useState({ code: '', name: '', region: 'IN-DEFAULT', description: '' })
  const [busy, setBusy] = useState(false)
  const [confirmDeact, setConfirmDeact] = useState<BrandDto | null>(null)
  const isManager = isOrgAdminRole(user.role)

  const loadBrands = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError('')
    try {
      const res = await brandsApi.list({ limit: 100, search: search || undefined }, signal)
      setBrands(res.data)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(getErrorMessage(err, 'Failed to load brands'))
    } finally {
      setLoading(false)
    }
  }, [search])

  useEffect(() => {
    const controller = new AbortController()
    void loadBrands(controller.signal)
    return () => controller.abort()
  }, [loadBrands, refreshToken])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await brandsApi.create({
        code: form.code.toUpperCase(),
        name: form.name,
        region: form.region,
        description: form.description || undefined,
      })
      setShowModal(false)
      setForm({ code: '', name: '', region: 'IN-DEFAULT', description: '' })
      notify('Brand created')
      await loadBrands()
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to create brand'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="MASTER DATA"
        title="Brands"
        description="Manage client brands, regions, and active operational status."
        secondary={
          isManager ? (
            <button className="btn btn-outline" onClick={onImport}>
              <Upload size={15} /> Import brands
            </button>
          ) : undefined
        }
        action={isManager ? () => setShowModal(true) : undefined}
        actionLabel={isManager ? 'Add brand' : undefined}
      />
      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <div className="panel directory-panel">
        <div className="directory-toolbar">
          <div className="roster-search">
            <Search size={15} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search brands..." />
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Code</th>
                <th>Region</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {brands.length === 0 ? (
                <tr>
                  <td colSpan={5} className="muted-cell" style={{ textAlign: 'center', padding: 28 }}>
                    {loading ? 'Loading brands...' : 'No brands found.'}
                  </td>
                </tr>
              ) : (
                brands.map((b) => (
                  <tr key={b._id}>
                    <td>
                      <b>{b.name}</b>
                    </td>
                    <td>
                      <span className="code-tag">{b.code}</span>
                    </td>
                    <td>{b.region}</td>
                    <td>
                      <StatusBadge value={b.status} />
                    </td>
                    <td>
                      {isManager && b.status === 'active' && (
                        <button className="icon-button" onClick={() => setConfirmDeact(b)} aria-label="Deactivate brand">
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
            <div className="eyebrow">BRANDS</div>
            <h2>Create brand</h2>
            <label className="form-label">Code</label>
            <input className="text-control" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="BR-16" />
            <label className="form-label">Name</label>
            <input className="text-control" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Acme Retail" />
            <label className="form-label">Region</label>
            <input className="text-control" value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} />
            <button className="btn btn-primary full" type="submit" disabled={busy}>
              <Plus size={15} /> {busy ? 'Saving...' : 'Create brand'}
            </button>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirmDeact !== null}
        title={`Deactivate ${confirmDeact?.name || ''}?`}
        description="Deactivating a brand stops new demand generation while preserving historical rosters."
        confirmLabel="Deactivate"
        busy={busy}
        onConfirm={async () => {
          if (!confirmDeact) return
          setBusy(true)
          try {
            await brandsApi.deactivate(confirmDeact._id)
            notify(`Deactivated ${confirmDeact.name}`)
            setConfirmDeact(null)
            await loadBrands()
          } catch (err) {
            setError(getErrorMessage(err))
          } finally {
            setBusy(false)
          }
        }}
        onCancel={() => setConfirmDeact(null)}
      />
    </>
  )
}

export function ProcessesView({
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
  const [tab, setTab] = useState<'processes' | 'links'>('links')
  const [processes, setProcesses] = useState<ProcessDto[]>([])
  const [links, setLinks] = useState<BrandProcessDto[]>([])
  const [brands, setBrands] = useState<BrandDto[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showProcModal, setShowProcModal] = useState(false)
  const [showLinkModal, setShowLinkModal] = useState(false)
  const [procForm, setProcForm] = useState({ code: '', name: '', description: '' })
  const [linkForm, setLinkForm] = useState({ brandId: '', processId: '', defaultMinStaff: 1, priority: 100 })
  const [busy, setBusy] = useState(false)
  const isManager = isOrgAdminRole(user.role)

  const loadAll = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError('')
    try {
      const [pRes, lRes, bRes] = await Promise.all([
        processesApi.list({ limit: 100 }, signal),
        processesApi.listBrandProcesses({ limit: 200 }, signal),
        brandsApi.list({ limit: 100, status: 'active' }, signal),
      ])
      setProcesses(pRes.data)
      setLinks(lRes.data)
      setBrands(bRes.data)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(getErrorMessage(err, 'Failed to load processes'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadAll(controller.signal)
    return () => controller.abort()
  }, [loadAll, refreshToken])

  return (
    <>
      <PageHeading
        eyebrow="MASTER DATA"
        title="Processes & Brand-Process Links"
        description="Define operational queues and link them to brands with default minimum staffing."
        secondary={
          isManager ? (
            <button className="btn btn-outline" onClick={onImport}>
              <Upload size={15} /> Import
            </button>
          ) : undefined
        }
        action={
          isManager
            ? () => (tab === 'processes' ? setShowProcModal(true) : setShowLinkModal(true))
            : undefined
        }
        actionLabel={isManager ? (tab === 'processes' ? 'Add process' : 'Link brand-process') : undefined}
      />

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="scope-tabs">
        <button className={tab === 'links' ? 'selected' : ''} onClick={() => setTab('links')}>
          Brand-process links ({links.length})
        </button>
        <button className={tab === 'processes' ? 'selected' : ''} onClick={() => setTab('processes')}>
          Processes ({processes.length})
        </button>
      </div>

      <div className="panel directory-panel">
        <div className="table-wrap">
          {tab === 'links' ? (
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Brand</th>
                  <th>Process</th>
                  <th>Min staff</th>
                  <th>Priority</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {links.map((bp) => {
                  const brandName = typeof bp.brandId === 'object' && bp.brandId ? bp.brandId.name : bp.brandId
                  const procName = typeof bp.processId === 'object' && bp.processId ? bp.processId.name : bp.processId
                  return (
                    <tr key={bp._id}>
                      <td>
                        <span className="code-tag">{bp.code}</span>
                      </td>
                      <td>
                        <b>{brandName}</b>
                      </td>
                      <td>{procName}</td>
                      <td>{bp.defaultMinStaff} / day</td>
                      <td>{bp.priority}</td>
                      <td>
                        <StatusBadge value={bp.status} />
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
                  <th>Name</th>
                  <th>Code</th>
                  <th>Description</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {processes.map((p) => (
                  <tr key={p._id}>
                    <td>
                      <b>{p.name}</b>
                    </td>
                    <td>
                      <span className="code-tag">{p.code}</span>
                    </td>
                    <td className="muted-cell">{p.description || '—'}</td>
                    <td>
                      <StatusBadge value={p.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="table-bottom">
          {loading ? 'Loading...' : `${tab === 'links' ? links.length : processes.length} record(s)`}
        </div>
      </div>

      {showProcModal && (
        <div className="overlay" onClick={() => setShowProcModal(false)}>
          <form
            className="modal"
            onSubmit={async (e) => {
              e.preventDefault()
              setBusy(true)
              try {
                await processesApi.create({
                  code: procForm.code.toUpperCase(),
                  name: procForm.name,
                  description: procForm.description || undefined,
                })
                setShowProcModal(false)
                setProcForm({ code: '', name: '', description: '' })
                notify('Process created')
                await loadAll()
              } catch (err) {
                setError(getErrorMessage(err))
              } finally {
                setBusy(false)
              }
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button type="button" className="drawer-close icon-button" onClick={() => setShowProcModal(false)}>
              <X size={18} />
            </button>
            <div className="eyebrow">PROCESSES</div>
            <h2>Create process</h2>
            <label className="form-label">Code</label>
            <input className="text-control" required value={procForm.code} onChange={(e) => setProcForm({ ...procForm, code: e.target.value })} placeholder="PR-ESC" />
            <label className="form-label">Name</label>
            <input className="text-control" required value={procForm.name} onChange={(e) => setProcForm({ ...procForm, name: e.target.value })} placeholder="Escalations" />
            <button className="btn btn-primary full" type="submit" disabled={busy}>
              <Plus size={15} /> Create process
            </button>
          </form>
        </div>
      )}

      {showLinkModal && (
        <div className="overlay" onClick={() => setShowLinkModal(false)}>
          <form
            className="modal"
            onSubmit={async (e) => {
              e.preventDefault()
              setBusy(true)
              try {
                await processesApi.createBrandProcess({
                  brandId: linkForm.brandId,
                  processId: linkForm.processId,
                  defaultMinStaff: linkForm.defaultMinStaff,
                  priority: linkForm.priority,
                })
                setShowLinkModal(false)
                notify('Brand-process relationship created')
                await loadAll()
              } catch (err) {
                setError(getErrorMessage(err))
              } finally {
                setBusy(false)
              }
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button type="button" className="drawer-close icon-button" onClick={() => setShowLinkModal(false)}>
              <X size={18} />
            </button>
            <div className="eyebrow">BRAND-PROCESS</div>
            <h2>Link brand & process</h2>
            <label className="form-label">Brand</label>
            <select className="select-control" required value={linkForm.brandId} onChange={(e) => setLinkForm({ ...linkForm, brandId: e.target.value })}>
              <option value="">Select brand...</option>
              {brands.map((b) => (
                <option key={b._id} value={b._id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
            <label className="form-label">Process</label>
            <select className="select-control" required value={linkForm.processId} onChange={(e) => setLinkForm({ ...linkForm, processId: e.target.value })}>
              <option value="">Select process...</option>
              {processes
                .filter((p) => p.status === 'active')
                .map((p) => (
                  <option key={p._id} value={p._id}>
                    {p.name} ({p.code})
                  </option>
                ))}
            </select>
            <label className="form-label">Default min staff</label>
            <input className="text-control" type="number" min={0} value={linkForm.defaultMinStaff} onChange={(e) => setLinkForm({ ...linkForm, defaultMinStaff: Number(e.target.value) })} />
            <button className="btn btn-primary full" type="submit" disabled={busy}>
              <Plus size={15} /> Create link
            </button>
          </form>
        </div>
      )}
    </>
  )
}

export function AssignmentsView({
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
  const [rows, setRows] = useState<AssignmentDto[]>([])
  const [employees, setEmployees] = useState<EmployeeDto[]>([])
  const [brandProcesses, setBrandProcesses] = useState<BrandProcessDto[]>([])
  const [roleFilter, setRoleFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({
    employeeId: '',
    brandProcessId: '',
    role: 'primary' as 'primary' | 'backup',
    priority: 100,
    exclusive: false,
    shiftStart: '',
    shiftEnd: '',
    effectiveFrom: '2026-01-01',
    effectiveTo: '',
  })

  const isManager = isOrgAdminRole(user.role)

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError('')
      try {
        const [aRes, eRes, bpRes] = await Promise.all([
          assignmentsApi.list({ limit: 150, role: roleFilter || undefined }, signal),
          employeesApi.list({ limit: 150, status: 'active' }, signal),
          processesApi.listBrandProcesses({ limit: 150, status: 'active' }, signal),
        ])
        setRows(aRes.data)
        setEmployees(eRes.data)
        setBrandProcesses(bpRes.data)
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setError(getErrorMessage(err, 'Failed to load assignments'))
      } finally {
        setLoading(false)
      }
    },
    [roleFilter],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadData(controller.signal)
    return () => controller.abort()
  }, [loadData, refreshToken])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await assignmentsApi.create({
        employeeId: form.employeeId,
        brandProcessId: form.brandProcessId,
        role: form.role,
        priority: form.priority,
        exclusive: form.exclusive,
        shiftStart: form.shiftStart || null,
        shiftEnd: form.shiftEnd || null,
        effectiveFrom: form.effectiveFrom,
        effectiveTo: form.effectiveTo || null,
      })
      setShowModal(false)
      notify('Assignment created and rosters revalidated')
      await loadData()
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to create assignment'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="ELIGIBILITY & SHIFTS"
        title="Assignments"
        description="Effective-dated employee-to-brand-process eligibility, roles, exclusivity, and shift windows."
        secondary={
          isManager ? (
            <button className="btn btn-outline" onClick={onImport}>
              <Upload size={15} /> Import assignments
            </button>
          ) : undefined
        }
        action={isManager ? () => setShowModal(true) : undefined}
        actionLabel={isManager ? 'Add assignment' : undefined}
      />
      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="panel directory-panel">
        <div className="directory-toolbar">
          <select className="filter-select" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="">All roles</option>
            <option value="primary">Primary</option>
            <option value="backup">Backup</option>
          </select>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Brand-process</th>
                <th>Role</th>
                <th>Shift</th>
                <th>Effective</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="muted-cell" style={{ textAlign: 'center', padding: 28 }}>
                    {loading ? 'Loading assignments...' : 'No assignments found.'}
                  </td>
                </tr>
              ) : (
                rows.map((a) => {
                  const emp = typeof a.employeeId === 'object' && a.employeeId ? a.employeeId : null
                  const bp = typeof a.brandProcessId === 'object' && a.brandProcessId ? a.brandProcessId : null
                  return (
                    <tr key={a._id}>
                      <td>
                        <b>{emp?.name || a.employeeId.toString()}</b>{' '}
                        {emp?.employeeCode && <span className="code-tag">{emp.employeeCode}</span>}
                      </td>
                      <td>
                        <span className="code-tag">{bp?.code || a.brandProcessId.toString()}</span>
                        {a.exclusive && <span className="skill-tag">Exclusive</span>}
                      </td>
                      <td>{a.role}</td>
                      <td>{a.shiftStart && a.shiftEnd ? `${a.shiftStart}–${a.shiftEnd}` : 'Any / Unshifted'}</td>
                      <td>
                        {a.effectiveFrom} → {a.effectiveTo || '∞'}
                      </td>
                      <td>
                        <StatusBadge value={a.status} />
                      </td>
                      <td>
                        {isManager && a.status === 'active' && (
                          <button
                            className="icon-button"
                            onClick={async () => {
                              try {
                                await assignmentsApi.deactivate(a._id)
                                notify('Assignment deactivated')
                                await loadData()
                              } catch (err) {
                                setError(getErrorMessage(err))
                              }
                            }}
                            aria-label="Deactivate assignment"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })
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
            <div className="eyebrow">ASSIGNMENTS</div>
            <h2>Create assignment</h2>
            <label className="form-label">Employee</label>
            <select className="select-control" required value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}>
              <option value="">Select active employee...</option>
              {employees.map((emp) => (
                <option key={emp._id} value={emp._id}>
                  {emp.name} ({emp.employeeCode})
                </option>
              ))}
            </select>
            <label className="form-label">Brand-process</label>
            <select className="select-control" required value={form.brandProcessId} onChange={(e) => setForm({ ...form, brandProcessId: e.target.value })}>
              <option value="">Select brand-process...</option>
              {brandProcesses.map((bp) => (
                <option key={bp._id} value={bp._id}>
                  {bp.code}
                </option>
              ))}
            </select>
            <div className="modal-row">
              <div>
                <label className="form-label">Role</label>
                <select className="select-control" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'primary' | 'backup' })}>
                  <option value="primary">Primary</option>
                  <option value="backup">Backup</option>
                </select>
              </div>
              <div>
                <label className="form-label">Effective from</label>
                <input className="text-control" type="date" required value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} />
              </div>
            </div>
            <div className="modal-row">
              <div>
                <label className="form-label">Shift start (HH:mm)</label>
                <input className="text-control" value={form.shiftStart} onChange={(e) => setForm({ ...form, shiftStart: e.target.value })} placeholder="09:00" />
              </div>
              <div>
                <label className="form-label">Shift end (HH:mm)</label>
                <input className="text-control" value={form.shiftEnd} onChange={(e) => setForm({ ...form, shiftEnd: e.target.value })} placeholder="18:00" />
              </div>
            </div>
            <div className="setting-row" style={{ marginTop: 8 }}>
              <span>
                <b>Exclusive assignment</b>
                <small>Cannot coexist with other allocations on the same day</small>
              </span>
              <button type="button" className={`switch ${form.exclusive ? 'on' : ''}`} onClick={() => setForm({ ...form, exclusive: !form.exclusive })} role="switch" aria-checked={form.exclusive}>
                <i />
              </button>
            </div>
            <button className="btn btn-primary full" type="submit" disabled={busy}>
              <Plus size={15} /> {busy ? 'Saving...' : 'Create assignment'}
            </button>
          </form>
        </div>
      )}
    </>
  )
}
