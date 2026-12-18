import { apiRequest, setStoredToken } from './client'
import type {
  OrganizationSummary,
  RegistrationAccountType,
  UserSummary,
} from './types'

export interface AuthSessionResponse {
  token: string
  expiresIn: string
  user: UserSummary
  organization?: OrganizationSummary | null
}

export interface RegisterPayload {
  fullName: string
  email: string
  password: string
  confirmPassword?: string
  accountType: RegistrationAccountType
  companyName?: string
  invitationCode?: string
  organizationCode?: string
}

export interface VerifiedInvitationDto {
  valid: true
  code: string
  organizationId: string
  organizationCode: string
  organizationName: string
  role: 'employee' | 'pod_lead'
  emailRestricted: boolean
  email: string | null
  expiresAt: string
}

export const authApi = {
  async login(email: string, password: string, remember = true) {
    const res = await apiRequest<AuthSessionResponse>('/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuth: true,
    })
    setStoredToken(res.data.token, remember)
    return res.data
  },
  async register(payload: RegisterPayload, remember = true) {
    const res = await apiRequest<AuthSessionResponse>('/auth/register', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    })
    setStoredToken(res.data.token, remember)
    return res.data
  },
  async verifyInvitation(code: string, organizationCode?: string) {
    const res = await apiRequest<VerifiedInvitationDto>('/auth/verify-invitation', {
      method: 'POST',
      body: {
        code: code.trim(),
        ...(organizationCode?.trim() ? { organizationCode: organizationCode.trim() } : {}),
      },
      skipAuth: true,
    })
    return res.data
  },
  async me(signal?: AbortSignal) {
    const res = await apiRequest<{ user?: UserSummary; organization?: OrganizationSummary | null } & Partial<UserSummary>>(
      '/auth/me',
      { signal },
    )
    const user = (res.data.user ?? res.data) as UserSummary
    return { user, organization: res.data.organization ?? null }
  },
  async logout() {
    try {
      await apiRequest<{ loggedOut: boolean }>('/auth/logout', { method: 'POST' })
    } finally {
      setStoredToken(null)
    }
  },
}
