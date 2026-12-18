import { apiRequest, setStoredToken } from './client'
import type { InvitationDto, OrganizationSummary, UserSummary } from './types'

export const organizationsApi = {
  async current(signal?: AbortSignal) {
    return apiRequest<OrganizationSummary | null>('/organizations/current', { signal })
  },
  async create(name: string) {
    const res = await apiRequest<{
      token: string
      expiresIn: string
      user: UserSummary
      organization: OrganizationSummary
    }>('/organizations/create', {
      method: 'POST',
      body: { name },
    })
    if (res.data.token) {
      setStoredToken(res.data.token, true)
    }
    return res.data
  },
  async listInvitations(signal?: AbortSignal) {
    return apiRequest<InvitationDto[]>('/organizations/invitations', { signal })
  },
  async invite(payload: {
    email?: string | null
    role?: 'employee' | 'pod_lead'
    podId?: string | null
    expiresInHours?: number
  }) {
    return apiRequest<InvitationDto>('/organizations/invite', {
      method: 'POST',
      body: payload,
    })
  },
  async revokeInvitation(id: string) {
    return apiRequest<{ id: string; code: string; status: string }>(
      `/organizations/invitations/${id}/revoke`,
      { method: 'POST' },
    )
  },
}
