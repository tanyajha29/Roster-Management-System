'use client'

import {
  Activity,
  AlertTriangle,
  Bell,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  CircleHelp,
  Clock3,
  CloudUpload,
  LayoutDashboard,
  ListFilter,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  Users,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  authApi,
  getStoredToken,
  isOrgAdminRole,
  onUnauthorized,
  organizationsApi,
  reportsApi,
  type OrganizationSummary,
  type UserRole,
  type UserSummary,
} from '@/src/services/api'
import { ConflictsView } from './conflicts-view'
import { DashboardView } from './dashboard-view'
import { AssignmentsView, BrandsView, EmployeesView, ProcessesView } from './directory-views'
import { ImportWizardModal } from './import-wizard-modal'
import { ImportsHistoryView } from './imports-history-view'
import { LoginScreen } from './login-screen'
import { AvailabilityLeavesView, HolidaysView, RulesView } from './planning-views'
import { ReportsView, SettingsView, SetupWizardView } from './reports-settings-views'
import { RosterView } from './roster-view'
import { avatarClassForKey, getInitials } from './ui-primitives'

const ADMIN_ROLES: UserRole[] = ['owner', 'admin', 'manager']

const NAV_GROUPS: Array<{
  label: string
  items: Array<{ title: string; path: string; roles: UserRole[] }>
}> = [
  {
    label: 'Workspace',
    items: [
      { title: 'Dashboard', path: '/', roles: [...ADMIN_ROLES, 'pod_lead', 'employee'] },
      { title: 'Roster', path: '/roster', roles: [...ADMIN_ROLES, 'pod_lead', 'employee'] },
      { title: 'Conflicts', path: '/conflicts', roles: [...ADMIN_ROLES, 'pod_lead'] },
    ],
  },
  {
    label: 'People & work',
    items: [
      { title: 'Employees', path: '/employees', roles: [...ADMIN_ROLES, 'pod_lead'] },
      { title: 'Brands', path: '/brands', roles: [...ADMIN_ROLES, 'pod_lead'] },
      { title: 'Processes', path: '/processes', roles: [...ADMIN_ROLES, 'pod_lead'] },
      { title: 'Assignments', path: '/assignments', roles: [...ADMIN_ROLES, 'pod_lead'] },
    ],
  },
  {
    label: 'Planning',
    items: [
      { title: 'Rules & Calendar', path: '/rules', roles: [...ADMIN_ROLES, 'pod_lead'] },
      { title: 'Availability & Leaves', path: '/availability', roles: [...ADMIN_ROLES, 'pod_lead', 'employee'] },
      { title: 'Holidays', path: '/holidays', roles: [...ADMIN_ROLES, 'pod_lead', 'employee'] },
      { title: 'Reports', path: '/reports', roles: [...ADMIN_ROLES, 'pod_lead'] },
    ],
  },
  {
    label: 'Company',
    items: [
      { title: 'Initial setup', path: '/setup', roles: [...ADMIN_ROLES] },
      { title: 'Import history', path: '/imports', roles: [...ADMIN_ROLES] },
      { title: 'Settings', path: '/settings', roles: [...ADMIN_ROLES, 'pod_lead', 'employee', 'individual'] },
    ],
  },
]

const navIcons: Record<string, React.ElementType> = {
  Dashboard: LayoutDashboard,
  Roster: CalendarDays,
  Conflicts: AlertTriangle,
  Employees: Users,
  Brands: Activity,
  Processes: ListFilter,
  Assignments: CheckCircle2,
  'Rules & Calendar': CalendarDays,
  'Availability & Leaves': Clock3,
  Holidays: CalendarDays,
  Reports: Activity,
  'Initial setup': SlidersHorizontal,
  'Import history': CloudUpload,
  Settings,
}

const titleMap: Record<string, string> = Object.fromEntries(
  NAV_GROUPS.flatMap((g) => g.items.map((item) => [item.path, item.title])),
)

export function AppShell() {
  const pathname = usePathname() || '/'
  const router = useRouter()

  const [dark, setDark] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [toast, setToast] = useState('')
  const [notifications, setNotifications] = useState(false)
  const [orgMenuOpen, setOrgMenuOpen] = useState(false)
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [tooltipItem, setTooltipItem] = useState<{ label: string; top: number } | null>(null)
  const sidebarRef = useRef<HTMLElement | null>(null)
  const [showImport, setShowImport] = useState(false)
  const [refreshToken, setRefreshToken] = useState(0)

  const [month, setMonth] = useState('2026-12')
  const [user, setUser] = useState<UserSummary | null>(null)
  const [organization, setOrganization] = useState<OrganizationSummary | null>(null)
  const [newOrgName, setNewOrgName] = useState('')
  const [creatingOrg, setCreatingOrg] = useState(false)
  const [orgCreateError, setOrgCreateError] = useState('')
  const [authChecking, setAuthChecking] = useState(true)
  const [openConflictCount, setOpenConflictCount] = useState(0)

  const notify = useCallback((message: string) => {
    setToast(message)
    window.setTimeout(() => setToast(''), 3200)
  }, [])

  const toggleDark = useCallback(() => {
    setDark((prev) => {
      const next = !prev
      document.documentElement.classList.toggle('dark', next)
      document.documentElement.classList.toggle('light', !next)
      localStorage.setItem('datastraw-theme', next ? 'dark' : 'light')
      return next
    })
  }, [])

  useEffect(() => {
    const saved = localStorage.getItem('datastraw-theme')
    if (saved === 'dark') {
      setDark(true)
      document.documentElement.classList.add('dark')
      document.documentElement.classList.remove('light')
    }
    const openImport = () => setShowImport(true)
    document.addEventListener('open-datastaw-import', openImport)
    const handleOutside = (e: MouseEvent) => {
      if (sidebarRef.current && !sidebarRef.current.contains(e.target as Node)) {
        setOrgMenuOpen(false)
        setProfileMenuOpen(false)
      }
    }
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOrgMenuOpen(false)
        setProfileMenuOpen(false)
        setMobileOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleEscape)
    const unsub = onUnauthorized(() => {
      setUser(null)
    })
    return () => {
      document.removeEventListener('open-datastaw-import', openImport)
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleEscape)
      unsub()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const token = getStoredToken()
    if (!token) {
      setAuthChecking(false)
      return
    }
    authApi
      .me(controller.signal)
      .then((res) => {
        setUser(res.user)
        setOrganization(res.organization)
      })
      .catch(() => {
        setUser(null)
        setOrganization(null)
      })
      .finally(() => setAuthChecking(false))
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!user || user.role === 'individual') return
    const controller = new AbortController()
    reportsApi
      .dashboard({ month }, controller.signal)
      .then((res) => setOpenConflictCount(res.data.kpis.openConflictsTotal))
      .catch(() => undefined)
    return () => controller.abort()
  }, [user, month, refreshToken])

  const handleLogout = async () => {
    await authApi.logout()
    setUser(null)
    setOrganization(null)
    notify('Signed out')
  }

  const handleCreateOrgForIndividual = async (e: React.FormEvent) => {
    e.preventDefault()
    if (newOrgName.trim().length < 2 || creatingOrg) return
    setCreatingOrg(true)
    setOrgCreateError('')
    try {
      const res = await organizationsApi.create(newOrgName.trim())
      setUser(res.user)
      setOrganization(res.organization)
      setNewOrgName('')
      notify(`Created organization ${res.organization.name}`)
    } catch (err) {
      setOrgCreateError(err instanceof Error ? err.message : 'Failed to create organization')
    } finally {
      setCreatingOrg(false)
    }
  }

  const visibleNavGroups = useMemo(() => {
    if (!user) return []
    return NAV_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter((i) => i.roles.includes(user.role)),
    })).filter((g) => g.items.length > 0)
  }, [user])

  if (authChecking) {
    return (
      <div className={`app-frame ${dark ? 'dark' : ''}`} style={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}>
        <div className="panel" style={{ padding: 24 }}>
          <b>Restoring DataStraw session...</b>
        </div>
      </div>
    )
  }

  if (!user) {
    return (
      <LoginScreen
        dark={dark}
        onToggleDark={toggleDark}
        onSuccess={(loggedInUser, org) => {
          setUser(loggedInUser)
          setOrganization(org ?? null)
          notify(`Signed in as ${loggedInUser.name}`)
        }}
      />
    )
  }

  const currentTitle = titleMap[pathname] || 'Dashboard'
  const roleLabel =
    user.role === 'owner'
      ? 'Owner'
      : user.role === 'admin'
        ? 'Admin'
        : user.role === 'manager'
          ? 'Manager'
          : user.role === 'pod_lead'
            ? 'Pod Lead'
            : user.role === 'individual'
              ? 'Individual'
              : 'Employee'

  const renderPage = () => {
    if (user.role === 'individual') {
      return (
        <div className="panel" style={{ padding: 28, maxWidth: 640 }}>
          <span className="eyebrow">INDIVIDUAL WORKSPACE</span>
          <h2 style={{ margin: '6px 0 8px' }}>Welcome, {user.name}</h2>
          <p className="subheading" style={{ marginBottom: 18 }}>
            You are signed in with a personal DataStraw account ({user.email}). Create an organization to become an Owner and invite team members, or sign out to register using a company invitation code.
          </p>
          <form onSubmit={handleCreateOrgForIndividual} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label className="form-label" htmlFor="individual-org-name">Create your organization</label>
            <input
              id="individual-org-name"
              className="text-control"
              placeholder="e.g. Studio North Operations"
              value={newOrgName}
              onChange={(e) => setNewOrgName(e.target.value)}
              minLength={2}
              required
            />
            {orgCreateError && (
              <div style={{ color: '#C84B4B', fontSize: 12 }}>{orgCreateError}</div>
            )}
            <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
              <button className="btn btn-primary" type="submit" disabled={creatingOrg || newOrgName.trim().length < 2}>
                {creatingOrg ? 'Creating organization...' : 'Launch organization workspace'}
              </button>
              <button className="btn btn-secondary" type="button" onClick={() => void handleLogout()}>
                Sign out
              </button>
            </div>
          </form>
        </div>
      )
    }
    if (pathname === '/roster') {
      return <RosterView user={user} month={month} onChangeMonth={setMonth} notify={notify} />
    }
    if (pathname === '/conflicts') {
      return <ConflictsView user={user} month={month} notify={notify} />
    }
    if (pathname === '/employees') {
      return (
        <EmployeesView
          user={user}
          globalSearch={search}
          onImport={() => setShowImport(true)}
          notify={notify}
          refreshToken={refreshToken}
        />
      )
    }
    if (pathname === '/brands') {
      return (
        <BrandsView
          user={user}
          onImport={() => setShowImport(true)}
          notify={notify}
          refreshToken={refreshToken}
        />
      )
    }
    if (pathname === '/processes') {
      return (
        <ProcessesView
          user={user}
          onImport={() => setShowImport(true)}
          notify={notify}
          refreshToken={refreshToken}
        />
      )
    }
    if (pathname === '/assignments') {
      return (
        <AssignmentsView
          user={user}
          onImport={() => setShowImport(true)}
          notify={notify}
          refreshToken={refreshToken}
        />
      )
    }
    if (pathname === '/rules') {
      return (
        <RulesView
          user={user}
          onImport={() => setShowImport(true)}
          notify={notify}
          refreshToken={refreshToken}
        />
      )
    }
    if (pathname === '/availability') {
      return (
        <AvailabilityLeavesView
          user={user}
          onImport={() => setShowImport(true)}
          notify={notify}
          refreshToken={refreshToken}
        />
      )
    }
    if (pathname === '/holidays') {
      return (
        <HolidaysView
          user={user}
          month={month}
          onChangeMonth={setMonth}
          onImport={() => setShowImport(true)}
          notify={notify}
          refreshToken={refreshToken}
        />
      )
    }
    if (pathname === '/reports') {
      return <ReportsView user={user} month={month} />
    }
    if (pathname === '/setup' && isOrgAdminRole(user.role)) {
      return <SetupWizardView onImport={() => setShowImport(true)} notify={notify} />
    }
    if (pathname === '/imports' && isOrgAdminRole(user.role)) {
      return <ImportsHistoryView onOpenImport={() => setShowImport(true)} refreshToken={refreshToken} />
    }
    if (pathname === '/settings') {
      return <SettingsView user={user} dark={dark} onToggleDark={toggleDark} notify={notify} />
    }
    return (
      <DashboardView
        user={user}
        month={month}
        onImport={() => setShowImport(true)}
        onAddEmployee={() => router.push('/employees')}
        onGenerate={() => router.push('/roster')}
      />
    )
  }

  return (
    <div className={`app-frame ${dark ? 'dark' : ''}`}>
      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        ref={sidebarRef}
        className={`sidebar ${collapsed ? 'sidebar-collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}
      >
        {/* Brand Header */}
        <div className="sidebar-header">
          <Link href="/" className="brand-lockup" onClick={() => setMobileOpen(false)}>
            <span className="brand-mark">
              <span />
              <span />
              <span />
            </span>
            <span className="brand-word">
              Data<span>Straw</span>
              <small>WORKFORCE OS</small>
            </span>
          </Link>
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={() => {
              setCollapsed((prev) => !prev)
              setOrgMenuOpen(false)
              setProfileMenuOpen(false)
              setTooltipItem(null)
            }}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>

        {/* Compact Organization Switcher */}
        <div className="workspace-wrap">
          <button
            type="button"
            className="workspace-select"
            aria-expanded={orgMenuOpen}
            aria-haspopup="menu"
            title={collapsed ? organization?.name ?? 'DataStraw Ops' : undefined}
            onClick={() => {
              setOrgMenuOpen((prev) => !prev)
              setProfileMenuOpen(false)
            }}
          >
            <span className="workspace-dot">
              {(organization?.name ?? 'DataStraw').slice(0, 1).toUpperCase()}
            </span>
            <span className="workspace-name">
              <strong>{organization?.name ?? 'DataStraw Ops'}</strong>
              <small>
                {organization ? `${organization.organizationCode} · ${month}` : `${month} planning`}
              </small>
            </span>
            <ChevronsUpDown size={14} className="workspace-chevron" />
          </button>

          {orgMenuOpen && (
            <div className="sidebar-popover org-popover" role="menu">
              <div className="sidebar-popover-head">
                <b>{organization?.name ?? 'DataStraw Ops'}</b>
                <small>
                  {organization ? `ID: ${organization.organizationCode}` : 'Active organization'}
                </small>
              </div>
              <div style={{ padding: '4px 8px 6px' }}>
                <label
                  htmlFor="sidebar-month-picker"
                  style={{ fontSize: 10.5, color: '#C9B9AC', fontWeight: 500 }}
                >
                  Planning month
                </label>
                <input
                  id="sidebar-month-picker"
                  type="month"
                  className="sidebar-month-input"
                  value={month}
                  onChange={(e) => {
                    if (e.target.value) setMonth(e.target.value)
                  }}
                />
              </div>
              {isOrgAdminRole(user.role) && (
                <>
                  <div className="sidebar-popover-sep" />
                  <button
                    type="button"
                    className="sidebar-popover-item"
                    role="menuitem"
                    onClick={() => {
                      setOrgMenuOpen(false)
                      setMobileOpen(false)
                      router.push('/setup')
                    }}
                  >
                    <Building2 size={15} /> Initial setup &amp; Pods
                  </button>
                  <button
                    type="button"
                    className="sidebar-popover-item"
                    role="menuitem"
                    onClick={() => {
                      setOrgMenuOpen(false)
                      setMobileOpen(false)
                      router.push('/settings')
                    }}
                  >
                    <Settings size={15} /> Organization &amp; Invites
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* Navigation Groups */}
        <nav className="side-nav" aria-label="Primary sidebar navigation">
          {visibleNavGroups.map((group) => (
            <section key={group.label} className="nav-group">
              <div className="nav-group-label">{group.label}</div>
              {group.items.map((item) => {
                const Icon = navIcons[item.title] || Activity
                const active = pathname === item.path
                const badgeText =
                  item.title === 'Conflicts' && openConflictCount > 0
                    ? openConflictCount > 999
                      ? '999+'
                      : String(openConflictCount)
                    : null

                return (
                  <Link
                    key={item.path}
                    href={item.path}
                    onClick={() => {
                      setMobileOpen(false)
                      setOrgMenuOpen(false)
                      setProfileMenuOpen(false)
                    }}
                    onMouseEnter={(e) => {
                      if (!collapsed) return
                      const rect = e.currentTarget.getBoundingClientRect()
                      setTooltipItem({
                        label: badgeText ? `${item.title} (${badgeText})` : item.title,
                        top: rect.top + rect.height / 2 - 14,
                      })
                    }}
                    onMouseLeave={() => setTooltipItem(null)}
                    className={`nav-link ${active ? 'active' : ''}`}
                    title={collapsed ? item.title : undefined}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon size={18} strokeWidth={1.85} />
                    <span>{item.title}</span>
                    {badgeText && <b className="nav-count">{badgeText}</b>}
                    {collapsed && badgeText && <span className="nav-dot-badge" aria-hidden="true" />}
                  </Link>
                )
              })}
            </section>
          ))}
        </nav>

        {/* Bottom Profile Area */}
        <div className="sidebar-footer">
          {profileMenuOpen && (
            <div className="sidebar-popover profile-popover" role="menu">
              <div className="sidebar-popover-head">
                <b>{user.name}</b>
                <small>{user.email}</small>
              </div>
              <button
                type="button"
                className="sidebar-popover-item"
                role="menuitem"
                onClick={() => {
                  setProfileMenuOpen(false)
                  setMobileOpen(false)
                  router.push('/settings')
                }}
              >
                <Settings size={15} /> Profile &amp; Settings
              </button>
              <button
                type="button"
                className="sidebar-popover-item"
                role="menuitem"
                onClick={() => {
                  toggleDark()
                  setProfileMenuOpen(false)
                }}
              >
                {dark ? <Sun size={15} /> : <Moon size={15} />}
                {dark ? 'Switch to light theme' : 'Switch to dark theme'}
              </button>
              <div className="sidebar-popover-sep" />
              <button
                type="button"
                className="sidebar-popover-item danger"
                role="menuitem"
                onClick={() => {
                  setProfileMenuOpen(false)
                  void handleLogout()
                }}
              >
                <LogOut size={15} /> Sign out
              </button>
            </div>
          )}

          <div className="sidebar-user-row">
            <button
              type="button"
              className="sidebar-user-trigger"
              aria-expanded={profileMenuOpen}
              aria-haspopup="menu"
              title={collapsed ? `${user.name} (${roleLabel})` : undefined}
              onClick={() => {
                setProfileMenuOpen((prev) => !prev)
                setOrgMenuOpen(false)
              }}
            >
              <div className={`avatar ${avatarClassForKey(user.email)}`}>{getInitials(user.name)}</div>
              <div className="user-meta">
                <b>{user.name}</b>
                <span>{roleLabel}</span>
              </div>
              <ChevronUp size={14} className="profile-chevron" style={{ color: '#B39C89', flexShrink: 0 }} />
            </button>
            <button
              type="button"
              className="sidebar-help-btn"
              aria-label="Help and workspace setup"
              title="Workspace help & setup"
              onClick={() => {
                setProfileMenuOpen(false)
                if (isOrgAdminRole(user.role)) router.push('/setup')
                else notify('Need access or shift updates? Contact your Organization Manager.')
              }}
            >
              <CircleHelp size={16} />
            </button>
          </div>
        </div>
      </aside>

      {collapsed && tooltipItem && (
        <div className="sidebar-tooltip" style={{ top: tooltipItem.top }} role="tooltip">
          {tooltipItem.label}
        </div>
      )}

      <main className={`main-column ${collapsed ? 'main-expanded' : ''}`}>
        <header className="topbar">
          <button
            className="icon-button mobile-menu sidebar-toggle"
            aria-label={mobileOpen ? 'Close navigation' : collapsed ? 'Expand navigation' : 'Collapse navigation'}
            onClick={() => {
              if (window.innerWidth <= 760) setMobileOpen(!mobileOpen)
              else setCollapsed(!collapsed)
            }}
          >
            <Menu size={19} />
          </button>

          <div className="crumb">
            <span>DataStraw</span>
            <span className="crumb-slash">/</span>
            <b>{currentTitle}</b>
          </div>

          <div className="top-actions">
            <label className="global-search">
              <Search size={16} />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search employees..." />
              <kbd>⌘ K</kbd>
            </label>

            <button
              className="icon-button theme-toggle"
              onClick={toggleDark}
              aria-label={`Switch to ${dark ? 'light' : 'dark'} theme`}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>

            <div className="notification-wrap">
              <button className="icon-button" aria-label="Notifications" onClick={() => setNotifications(!notifications)}>
                <Bell size={18} />
                {openConflictCount > 0 && <i />}
              </button>
              {notifications && (
                <div className="notification-pop">
                  <b>Workspace status</b>
                  <p>
                    <span className={`status-dot ${openConflictCount > 0 ? 'warning' : 'success'}`} />
                    {openConflictCount > 0
                      ? `${openConflictCount} open conflict(s) in ${month}`
                      : `No open conflicts in ${month}`}
                  </p>
                  <button onClick={() => setNotifications(false)}>Dismiss</button>
                </div>
              )}
            </div>

            <div className="top-profile">
              <div className={`avatar ${avatarClassForKey(user.email)}`}>{getInitials(user.name)}</div>
              <span>
                {user.name}
                <small>{roleLabel}</small>
              </span>
              <ChevronDown size={14} />
            </div>
          </div>
        </header>

        <div className="page-content">{renderPage()}</div>
      </main>

      <ImportWizardModal
        open={showImport}
        onClose={() => setShowImport(false)}
        onCompleted={() => setRefreshToken((n) => n + 1)}
        onNavigate={(p) => router.push(p)}
        notify={notify}
      />

      {toast && (
        <div className="toast">
          <CheckCircle2 size={17} />
          {toast}
        </div>
      )}
    </div>
  )
}
