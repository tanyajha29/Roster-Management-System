import { apiRequest, buildQueryString } from './client'
import type { AssignmentDto } from './types'

export const assignmentsApi = {
  list(params?: {
    page?: number
    limit?: number
    employeeId?: string
    brandId?: string
    processId?: string
    brandProcessId?: string
    podId?: string
    role?: string
    status?: string
  }, signal?: AbortSignal) {
    return apiRequest<AssignmentDto[]>(`/assignments${buildQueryString(params)}`, { signal })
  },
  create(payload: {
    employeeId: string
    brandProcessId: string
    role?: 'primary' | 'backup'
    priority?: number
    exclusive?: boolean
    shiftStart?: string | null
    shiftEnd?: string | null
    effectiveFrom: string
    effectiveTo?: string | null
    status?: 'active' | 'inactive'
  }) {
    return apiRequest<AssignmentDto>('/assignments', { method: 'POST', body: payload })
  },
  update(id: string, payload: Record<string, unknown>) {
    return apiRequest<AssignmentDto>(`/assignments/${id}`, { method: 'PATCH', body: payload })
  },
  deactivate(id: string) {
    return apiRequest<AssignmentDto>(`/assignments/${id}/deactivate`, { method: 'POST' })
  },
}
