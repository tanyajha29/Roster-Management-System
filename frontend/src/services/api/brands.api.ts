import { apiRequest, buildQueryString } from './client'
import type { BrandDto } from './types'

export const brandsApi = {
  list(params?: { page?: number; limit?: number; search?: string; status?: string }, signal?: AbortSignal) {
    return apiRequest<BrandDto[]>(`/brands${buildQueryString(params)}`, { signal })
  },
  create(payload: { code: string; name: string; region?: string; description?: string; status?: 'active' | 'inactive' }) {
    return apiRequest<BrandDto>('/brands', { method: 'POST', body: payload })
  },
  update(id: string, payload: Partial<Omit<BrandDto, '_id' | 'code'>>) {
    return apiRequest<BrandDto>(`/brands/${id}`, { method: 'PATCH', body: payload })
  },
  deactivate(id: string) {
    return apiRequest<BrandDto>(`/brands/${id}/deactivate`, { method: 'POST' })
  },
  processes(id: string) {
    return apiRequest<unknown[]>(`/brands/${id}/processes`)
  },
}
