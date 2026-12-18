import { apiRequest, buildQueryString } from './client'
import type { PodDto } from './types'

export const podsApi = {
  list(params?: { page?: number; limit?: number; search?: string }, signal?: AbortSignal) {
    return apiRequest<PodDto[]>(`/pods${buildQueryString(params)}`, { signal })
  },
  get(id: string) {
    return apiRequest<PodDto>(`/pods/${id}`)
  },
  create(payload: { code: string; name: string; description?: string; podLeadEmployeeId?: string | null }) {
    return apiRequest<PodDto>('/pods', { method: 'POST', body: payload })
  },
  update(id: string, payload: { name?: string; description?: string | null; podLeadEmployeeId?: string | null; status?: 'active' | 'inactive' }) {
    return apiRequest<PodDto>(`/pods/${id}`, { method: 'PATCH', body: payload })
  },
  deactivate(id: string) {
    return apiRequest<PodDto>(`/pods/${id}/deactivate`, { method: 'POST' })
  },
  assignEmployees(id: string, employeeIds: string[]) {
    return apiRequest<{ podId: string; assignedCount: number }>(`/pods/${id}/assign-employees`, {
      method: 'POST',
      body: { employeeIds },
    })
  },
  assignLead(id: string, podLeadEmployeeId: string | null) {
    return apiRequest<PodDto>(`/pods/${id}/assign-lead`, {
      method: 'POST',
      body: { podLeadEmployeeId },
    })
  },
}
