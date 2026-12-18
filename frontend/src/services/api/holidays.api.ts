import { apiRequest, buildQueryString } from './client'
import type { HolidayDto, HolidayScope } from './types'

export const holidaysApi = {
  list(params?: { page?: number; limit?: number; scope?: string; status?: string; month?: string }, signal?: AbortSignal) {
    return apiRequest<HolidayDto[]>(`/holidays${buildQueryString(params)}`, { signal })
  },
  create(payload: {
    date: string
    name: string
    scope: HolidayScope
    brandId?: string | null
    region?: string | null
    status?: 'active' | 'inactive'
  }) {
    return apiRequest<HolidayDto>('/holidays', { method: 'POST', body: payload })
  },
  deactivate(id: string) {
    return apiRequest<HolidayDto>(`/holidays/${id}/deactivate`, { method: 'POST' })
  },
}
