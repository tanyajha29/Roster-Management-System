import { apiRequest, buildQueryString } from './client'
import type { BrandProcessDto, ProcessDto } from './types'

export const processesApi = {
  list(params?: { page?: number; limit?: number; search?: string; status?: string }, signal?: AbortSignal) {
    return apiRequest<ProcessDto[]>(`/processes${buildQueryString(params)}`, { signal })
  },
  create(payload: { code: string; name: string; description?: string; status?: 'active' | 'inactive' }) {
    return apiRequest<ProcessDto>('/processes', { method: 'POST', body: payload })
  },
  update(id: string, payload: Partial<Omit<ProcessDto, '_id' | 'code'>>) {
    return apiRequest<ProcessDto>(`/processes/${id}`, { method: 'PATCH', body: payload })
  },
  deactivate(id: string) {
    return apiRequest<ProcessDto>(`/processes/${id}/deactivate`, { method: 'POST' })
  },
  listBrandProcesses(params?: { page?: number; limit?: number; brandId?: string; processId?: string; status?: string }, signal?: AbortSignal) {
    return apiRequest<BrandProcessDto[]>(`/brand-processes${buildQueryString(params)}`, { signal })
  },
  createBrandProcess(payload: { brandId: string; processId: string; code?: string; defaultMinStaff?: number; priority?: number }) {
    return apiRequest<BrandProcessDto>('/brand-processes', { method: 'POST', body: payload })
  },
  updateBrandProcess(id: string, payload: { defaultMinStaff?: number; priority?: number; status?: 'active' | 'inactive' }) {
    return apiRequest<BrandProcessDto>(`/brand-processes/${id}`, { method: 'PATCH', body: payload })
  },
  deactivateBrandProcess(id: string) {
    return apiRequest<BrandProcessDto>(`/brand-processes/${id}/deactivate`, { method: 'POST' })
  },
}
