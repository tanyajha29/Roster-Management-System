'use client'

import {
  AlertCircle,
  ArrowRight,
  Building2,
  CalendarCheck2,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
  User,
  UserCheck,
  Users,
} from 'lucide-react'
import React, { useMemo, useState } from 'react'
import { authApi, type VerifiedInvitationDto } from '@/src/services/api'
import type { OrganizationSummary, RegistrationAccountType, UserSummary } from '@/src/services/api'
import { AuthPreviewPanel } from './auth-preview-panel'
import { getErrorMessage } from './ui-primitives'

type AuthMode = 'login' | 'signup'

function evaluatePasswordStrength(pw: string): {
  score: 0 | 1 | 2 | 3 | 4
  label: string
  tone: 'weak' | 'fair' | 'good' | 'strong'
} {
  if (!pw) return { score: 0, label: 'Enter a password', tone: 'weak' }
  let points = 0
  if (pw.length >= 8) points++
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) points++
  if (/\d/.test(pw)) points++
  if (/[^A-Za-z0-9]/.test(pw)) points++
  if (points <= 1) return { score: 1, label: 'Weak · Use 8+ chars with mixed case & numbers', tone: 'weak' }
  if (points === 2) return { score: 2, label: 'Fair · Add a number or symbol', tone: 'fair' }
  if (points === 3) return { score: 3, label: 'Good · Almost there', tone: 'good' }
  return { score: 4, label: 'Strong password', tone: 'strong' }
}

function isValidEmail(val: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim())
}

export function LoginScreen({
  dark,
  onToggleDark,
  onSuccess,
}: {
  dark: boolean
  onToggleDark: () => void
  onSuccess: (user: UserSummary, organization?: OrganizationSummary | null) => void
}) {
  const [mode, setMode] = useState<AuthMode>('login')

  // Login state
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [emailTouched, setEmailTouched] = useState(false)

  // Open self-registration state
  const [accountType, setAccountType] = useState<RegistrationAccountType>('company_owner')
  const [fullName, setFullName] = useState('')
  const [signupEmail, setSignupEmail] = useState('')
  const [companyName, setCompanyName] = useState('')
  const [invitationCode, setInvitationCode] = useState('')
  const [organizationCode, setOrganizationCode] = useState('')
  const [signupPassword, setSignupPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showSignupPw, setShowSignupPw] = useState(false)
  const [showConfirmPw, setShowConfirmPw] = useState(false)
  const [signupTouched, setSignupTouched] = useState(false)

  const [verifyingCode, setVerifyingCode] = useState(false)
  const [verifiedInvite, setVerifiedInvite] = useState<VerifiedInvitationDto | null>(null)
  const [inviteVerifyError, setInviteVerifyError] = useState('')

  const strength = useMemo(() => evaluatePasswordStrength(signupPassword), [signupPassword])
  const loginEmailError = emailTouched && email.trim() && !isValidEmail(email) ? 'Enter a valid work email address' : ''

  const signupNameError =
    signupTouched && fullName.trim().length < 2 ? 'Full name must be at least 2 characters' : ''
  const signupEmailError =
    signupTouched && !isValidEmail(signupEmail) ? 'Enter a valid work email address' : ''
  const companyNameError =
    signupTouched && accountType === 'company_owner' && companyName.trim().length < 2
      ? 'Company name must be at least 2 characters'
      : ''
  const invitationCodeError =
    signupTouched && accountType === 'employee' && invitationCode.trim().length < 4
      ? 'Enter a valid company invitation code'
      : ''
  const signupPasswordError =
    signupTouched && signupPassword.length < 8 ? 'Password must be at least 8 characters' : ''
  const signupMismatchError =
    (signupTouched || confirmPassword.length > 0) &&
    confirmPassword.length > 0 &&
    signupPassword !== confirmPassword
      ? 'Passwords do not match'
      : ''

  const switchMode = (next: AuthMode) => {
    setMode(next)
    setError('')
    setInviteVerifyError('')
  }

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setEmailTouched(true)

    const trimmedEmail = email.trim()
    if (!trimmedEmail || !isValidEmail(trimmedEmail)) {
      setError('Please enter a valid work email address.')
      return
    }
    if (!password) {
      setError('Please enter your password.')
      return
    }

    setSubmitting(true)
    setError('')
    try {
      const result = await authApi.login(trimmedEmail, password, rememberMe)
      onSuccess(result.user, result.organization ?? null)
    } catch (err) {
      setError(getErrorMessage(err, 'Invalid work email or password'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleVerifyInvitation = async () => {
    const code = invitationCode.trim()
    if (code.length < 4) {
      setInviteVerifyError('Enter at least 4 characters of your invitation code.')
      setVerifiedInvite(null)
      return
    }
    setVerifyingCode(true)
    setInviteVerifyError('')
    setVerifiedInvite(null)
    try {
      const verified = await authApi.verifyInvitation(code, organizationCode)
      setVerifiedInvite(verified)
      if (verified.email && !signupEmail.trim()) {
        setSignupEmail(verified.email)
      }
    } catch (err) {
      setInviteVerifyError(getErrorMessage(err, 'Invitation code could not be verified'))
    } finally {
      setVerifyingCode(false)
    }
  }

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setSignupTouched(true)
    setError('')

    if (
      fullName.trim().length < 2 ||
      !isValidEmail(signupEmail) ||
      signupPassword.length < 8 ||
      signupPassword !== confirmPassword ||
      (accountType === 'company_owner' && companyName.trim().length < 2) ||
      (accountType === 'employee' && invitationCode.trim().length < 4)
    ) {
      return
    }

    setSubmitting(true)
    try {
      const result = await authApi.register(
        {
          fullName: fullName.trim(),
          email: signupEmail.trim(),
          password: signupPassword,
          confirmPassword,
          accountType,
          ...(accountType === 'company_owner' ? { companyName: companyName.trim() } : {}),
          ...(accountType === 'employee'
            ? {
                invitationCode: invitationCode.trim(),
                ...(organizationCode.trim() ? { organizationCode: organizationCode.trim() } : {}),
              }
            : {}),
        },
        rememberMe,
      )
      onSuccess(result.user, result.organization ?? null)
    } catch (err) {
      setError(getErrorMessage(err, 'Could not complete registration. Please check your details.'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className={`auth-shell ${dark ? 'dark' : ''}`}>
      {/* Left section (~55%): Brand & Product Presentation */}
      <section className="auth-hero" aria-label="DataStraw platform overview">
        <div className="auth-hero-inner">
          <div className="auth-brand-row">
            <div className="brand-lockup" style={{ padding: 0 }}>
              <span className="brand-mark">
                <span />
                <span />
                <span />
              </span>
              <span className="brand-word" style={{ color: '#F7F2EC' }}>
                Data<span>Straw</span>
                <small>WORKFORCE OS</small>
              </span>
            </div>
            <span className="auth-env-badge">Multi-Tenant Workforce OS</span>
          </div>

          <div className="auth-hero-copy">
            <h1>Smarter Workforce. Better Operations.</h1>
            <p>
              Launch your company workspace in seconds, invite team members securely, and automate reliable monthly rosters.
            </p>
          </div>

          <AuthPreviewPanel />

          <div className="auth-highlights">
            <div className="auth-highlight-item">
              <span className="auth-highlight-icon">
                <CalendarCheck2 size={16} />
              </span>
              <div>
                <b>Intelligent Roster Planning</b>
                <small>Deterministic monthly allocation across single- and multi-brand teams.</small>
              </div>
            </div>
            <div className="auth-highlight-item">
              <span className="auth-highlight-icon">
                <ShieldCheck size={16} />
              </span>
              <div>
                <b>Real-Time Coverage Monitoring</b>
                <small>Instant conflict root-cause detection and dry-run edit validation.</small>
              </div>
            </div>
            <div className="auth-highlight-item">
              <span className="auth-highlight-icon">
                <Users size={16} />
              </span>
              <div>
                <b>Workforce &amp; Leave Management</b>
                <small>Isolated company organizations, invite codes, leaves, and bulk CSV/Excel imports.</small>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Right section (~45%): Authentication Panel */}
      <main className="auth-panel-wrap">
        <div className="auth-panel-topbar">
          <div className="auth-mobile-brand">
            <span className="brand-mark" style={{ width: 28, height: 28, borderRadius: 8 }}>
              <span />
              <span />
              <span />
            </span>
            <span>
              Data<b>Straw</b>
            </span>
          </div>

          <button
            type="button"
            className="auth-theme-btn"
            onClick={onToggleDark}
            aria-label={`Switch to ${dark ? 'light' : 'dark'} theme`}
            title={`Switch to ${dark ? 'light' : 'dark'} theme`}
          >
            {dark ? <Sun size={16} /> : <Moon size={16} />}
            <span>{dark ? 'Light' : 'Dark'}</span>
          </button>
        </div>

        <div className="auth-card" key={mode}>
          {/* Mode Toggle */}
          <div className="auth-mode-tabs" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={`auth-mode-tab ${mode === 'login' ? 'active' : ''}`}
              onClick={() => switchMode('login')}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              className={`auth-mode-tab ${mode === 'signup' ? 'active' : ''}`}
              onClick={() => switchMode('signup')}
            >
              Create account
            </button>
          </div>

          {mode === 'login' ? (
            <form onSubmit={handleLoginSubmit} noValidate>
              <div className="auth-card-header">
                <span className="auth-eyebrow">WORKSPACE SIGN IN</span>
                <h2>Welcome back</h2>
                <p>Sign in with your work credentials to access schedules, coverage, and conflicts.</p>
              </div>

              {error && (
                <div className="auth-alert error" role="alert">
                  <AlertCircle size={16} />
                  <span>{error}</span>
                </div>
              )}

              <div className="auth-field">
                <label htmlFor="login-email">Work email</label>
                <div className={`auth-input-wrap ${loginEmailError ? 'has-error' : ''}`}>
                  <Mail size={16} className="auth-input-icon" />
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="email"
                    placeholder="name@company.com"
                    value={email}
                    onBlur={() => setEmailTouched(true)}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      if (error) setError('')
                    }}
                    aria-invalid={Boolean(loginEmailError)}
                    required
                  />
                </div>
                {loginEmailError && <span className="auth-field-error">{loginEmailError}</span>}
              </div>

              <div className="auth-field">
                <label htmlFor="login-password">Password</label>
                <div className="auth-input-wrap">
                  <Lock size={16} className="auth-input-icon" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      if (error) setError('')
                    }}
                    required
                  />
                  <button
                    type="button"
                    className="auth-pw-toggle"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="auth-options-row">
                <label className="auth-checkbox">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                  />
                  <span>Keep me signed in on this browser</span>
                </label>
              </div>

              <button type="submit" className="auth-submit-btn" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 size={16} className="auth-spin" />
                    <span>Signing in...</span>
                  </>
                ) : (
                  <>
                    <span>Sign in to workspace</span>
                    <ArrowRight size={16} />
                  </>
                )}
              </button>

              <div className="auth-switch-foot">
                <span>Need a new workspace or invited to a team?</span>
                <button type="button" onClick={() => switchMode('signup')}>
                  Create account
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSignupSubmit} noValidate>
              <div className="auth-card-header">
                <span className="auth-eyebrow">OPEN SELF-REGISTRATION</span>
                <h2>Create your DataStraw account</h2>
                <p>Register a new organization as an owner, join a company with an invitation code, or start as an individual user.</p>
              </div>

              {error && (
                <div className="auth-alert error" role="alert">
                  <AlertCircle size={16} />
                  <span>{error}</span>
                </div>
              )}

              <div className="auth-field" style={{ marginBottom: 4 }}>
                <label>Account type</label>
              </div>
              <div className="auth-account-types" role="radiogroup" aria-label="Account type">
                <button
                  type="button"
                  role="radio"
                  aria-checked={accountType === 'company_owner'}
                  className={`auth-type-btn ${accountType === 'company_owner' ? 'active' : ''}`}
                  onClick={() => {
                    setAccountType('company_owner')
                    setError('')
                  }}
                >
                  <Building2 size={15} />
                  <b>Company Owner</b>
                  <small>Create new company</small>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={accountType === 'employee'}
                  className={`auth-type-btn ${accountType === 'employee' ? 'active' : ''}`}
                  onClick={() => {
                    setAccountType('employee')
                    setError('')
                  }}
                >
                  <KeyRound size={15} />
                  <b>Employee</b>
                  <small>Join with invite code</small>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={accountType === 'individual'}
                  className={`auth-type-btn ${accountType === 'individual' ? 'active' : ''}`}
                  onClick={() => {
                    setAccountType('individual')
                    setError('')
                  }}
                >
                  <UserCheck size={15} />
                  <b>Individual</b>
                  <small>Personal account</small>
                </button>
              </div>

              {accountType === 'company_owner' && (
                <div className="auth-field">
                  <label htmlFor="signup-company">Company / organization name</label>
                  <div className={`auth-input-wrap ${companyNameError ? 'has-error' : ''}`}>
                    <Building2 size={16} className="auth-input-icon" />
                    <input
                      id="signup-company"
                      type="text"
                      placeholder="e.g. Acme Operations Pvt Ltd"
                      value={companyName}
                      onChange={(e) => {
                        setCompanyName(e.target.value)
                        if (error) setError('')
                      }}
                      aria-invalid={Boolean(companyNameError)}
                      required
                    />
                  </div>
                  {companyNameError && <span className="auth-field-error">{companyNameError}</span>}
                </div>
              )}

              {accountType === 'employee' && (
                <>
                  <div className="auth-field">
                    <label htmlFor="signup-invite-code">Company invitation code</label>
                    <div className="auth-verify-row">
                      <div className={`auth-input-wrap ${invitationCodeError || inviteVerifyError ? 'has-error' : ''}`}>
                        <KeyRound size={16} className="auth-input-icon" />
                        <input
                          id="signup-invite-code"
                          type="text"
                          placeholder="e.g. DS-4A9F-B21C"
                          value={invitationCode}
                          onChange={(e) => {
                            setInvitationCode(e.target.value.toUpperCase())
                            setVerifiedInvite(null)
                            setInviteVerifyError('')
                            if (error) setError('')
                          }}
                          aria-invalid={Boolean(invitationCodeError)}
                          required
                        />
                      </div>
                      <button
                        type="button"
                        className="auth-verify-btn"
                        disabled={verifyingCode || invitationCode.trim().length < 4}
                        onClick={() => void handleVerifyInvitation()}
                      >
                        {verifyingCode ? 'Checking...' : 'Verify code'}
                      </button>
                    </div>
                    {invitationCodeError && <span className="auth-field-error">{invitationCodeError}</span>}
                    {inviteVerifyError && <span className="auth-field-error">{inviteVerifyError}</span>}
                    {verifiedInvite && (
                      <div className="auth-alert success" style={{ marginTop: 8, marginBottom: 0 }}>
                        <CheckCircle2 size={15} />
                        <span>
                          Valid invitation for <b>{verifiedInvite.organizationName}</b> ({verifiedInvite.organizationCode}) · Role: <b>{verifiedInvite.role === 'pod_lead' ? 'Pod Lead' : 'Employee'}</b>
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="auth-field">
                    <label htmlFor="signup-org-code">Organization ID / code (optional check)</label>
                    <div className="auth-input-wrap">
                      <Building2 size={16} className="auth-input-icon" />
                      <input
                        id="signup-org-code"
                        type="text"
                        placeholder="e.g. ORG-A1B2C3"
                        value={organizationCode}
                        onChange={(e) => {
                          setOrganizationCode(e.target.value.toUpperCase())
                          setVerifiedInvite(null)
                        }}
                      />
                    </div>
                  </div>
                </>
              )}

              <div className="auth-field">
                <label htmlFor="signup-name">Full name</label>
                <div className={`auth-input-wrap ${signupNameError ? 'has-error' : ''}`}>
                  <User size={16} className="auth-input-icon" />
                  <input
                    id="signup-name"
                    type="text"
                    autoComplete="name"
                    placeholder="e.g. Ananya Verma"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    aria-invalid={Boolean(signupNameError)}
                    required
                  />
                </div>
                {signupNameError && <span className="auth-field-error">{signupNameError}</span>}
              </div>

              <div className="auth-field">
                <label htmlFor="signup-email">Work email</label>
                <div className={`auth-input-wrap ${signupEmailError ? 'has-error' : ''}`}>
                  <Mail size={16} className="auth-input-icon" />
                  <input
                    id="signup-email"
                    type="email"
                    autoComplete="email"
                    placeholder="name@company.com"
                    value={signupEmail}
                    onChange={(e) => {
                      setSignupEmail(e.target.value)
                      if (error) setError('')
                    }}
                    aria-invalid={Boolean(signupEmailError)}
                    required
                  />
                </div>
                {signupEmailError && <span className="auth-field-error">{signupEmailError}</span>}
              </div>

              <div className="auth-field">
                <label htmlFor="signup-password">Password</label>
                <div className={`auth-input-wrap ${signupPasswordError ? 'has-error' : ''}`}>
                  <Lock size={16} className="auth-input-icon" />
                  <input
                    id="signup-password"
                    type={showSignupPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Minimum 8 characters"
                    value={signupPassword}
                    onChange={(e) => setSignupPassword(e.target.value)}
                    aria-invalid={Boolean(signupPasswordError)}
                    required
                  />
                  <button
                    type="button"
                    className="auth-pw-toggle"
                    onClick={() => setShowSignupPw((v) => !v)}
                    aria-label={showSignupPw ? 'Hide password' : 'Show password'}
                  >
                    {showSignupPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {signupPassword.length > 0 && (
                  <div className="auth-strength">
                    <div className="auth-strength-bars">
                      {[1, 2, 3, 4].map((seg) => (
                        <span
                          key={seg}
                          className={strength.score >= seg ? `filled ${strength.tone}` : ''}
                        />
                      ))}
                    </div>
                    <small className={`strength-label ${strength.tone}`}>{strength.label}</small>
                  </div>
                )}
                {signupPasswordError && <span className="auth-field-error">{signupPasswordError}</span>}
              </div>

              <div className="auth-field">
                <label htmlFor="signup-confirm">Confirm password</label>
                <div className={`auth-input-wrap ${signupMismatchError ? 'has-error' : ''}`}>
                  <Lock size={16} className="auth-input-icon" />
                  <input
                    id="signup-confirm"
                    type={showConfirmPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Re-enter your password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    aria-invalid={Boolean(signupMismatchError)}
                    required
                  />
                  <button
                    type="button"
                    className="auth-pw-toggle"
                    onClick={() => setShowConfirmPw((v) => !v)}
                    aria-label={showConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                  >
                    {showConfirmPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {signupMismatchError ? (
                  <span className="auth-field-error">{signupMismatchError}</span>
                ) : confirmPassword.length > 0 && signupPassword === confirmPassword ? (
                  <span className="auth-field-ok">
                    <CheckCircle2 size={12} /> Passwords match
                  </span>
                ) : null}
              </div>

              <button type="submit" className="auth-submit-btn" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 size={16} className="auth-spin" />
                    <span>Creating account...</span>
                  </>
                ) : (
                  <>
                    <span>
                      {accountType === 'company_owner'
                        ? 'Create organization & account'
                        : accountType === 'employee'
                          ? 'Join organization'
                          : 'Create individual account'}
                    </span>
                    <ArrowRight size={16} />
                  </>
                )}
              </button>

              <div className="auth-switch-foot">
                <span>Already have an account?</span>
                <button type="button" onClick={() => switchMode('login')}>
                  Return to sign in
                </button>
              </div>
            </form>
          )}

          <div className="auth-security-foot">
            <ShieldCheck size={13} />
            <span>Multi-tenant JWT isolation · Organization RBAC enforced by API</span>
          </div>
        </div>
      </main>
    </div>
  )
}
