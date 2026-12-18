import { apiRequest, buildQueryString } from './client'
import type { AvailabilityDto } from './types'

export const availabilityApi = {
  list(params?: { page?: number; limit?: number; employeeId?: string; status?: string }, signal?: AbortSignal) {
    return apiRequest<AvailabilityDto[]>(`/availability${buildQueryString(params)}`, { signal })
  },
  create(payload: {
    employeeId: string
    fixedWeeklyOffs: number[]
    preferredWeeklyOffs: number[]
    unavailableDates: string[]
    effectiveFrom: string
    effectiveTo?: string | null
    status?: 'pending' | 'approved' | 'rejected' | 'cancelled'
    notes?: string
  }) {
    return apiRequest<AvailabilityDto>('/availability', { method: 'POST', body: payload })
  },
  approve(id: string) {
    return apiRequest<AvailabilityDto>(`/availability/${id}/approve`, { method: 'POST' })
  },
  reject(id: string) {
    return apiRequest<AvailabilityDto>(`/availability/${id}/reject`, { method: 'POST' })
  },
}
