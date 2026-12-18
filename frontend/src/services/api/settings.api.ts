import { apiRequest, buildQueryString } from './client'
import type { AuditEventDto, SettingsDto } from './types'

export const settingsApi = {
  get(signal?: AbortSignal) {
    return apiRequest<SettingsDto>('/settings', { signal })
  },
  update(payload: Partial<Omit<SettingsDto, '_id' | 'masterDataRevision' | 'revision'>> & { expectedRevision?: number }) {
    return apiRequest<SettingsDto>('/settings', { method: 'PATCH', body: payload })
  },
}

export const auditApi = {
  list(params?: { page?: number; limit?: number; entityType?: string; action?: string }, signal?: AbortSignal) {
    return apiRequest<AuditEventDto[]>(`/audit${buildQueryString(params)}`, { signal })
  },
}
