import { apiRequest, buildQueryString } from './client'
import type { WorkingRuleDto } from './types'

export const rulesApi = {
  list(params?: { page?: number; limit?: number; scope?: string; brandId?: string; brandProcessId?: string; status?: string }, signal?: AbortSignal) {
    return apiRequest<WorkingRuleDto[]>(`/working-rules${buildQueryString(params)}`, { signal })
  },
  create(payload: {
    scope: 'company' | 'brand' | 'brand_process'
    brandId?: string | null
    brandProcessId?: string | null
    name: string
    rulePreset: 'ALL_365' | 'HOLIDAY_OFF' | 'SUNDAY_HOLIDAY_OFF'
    operatingWeekdays: number[]
    minStaff: number
    dateExceptions?: Array<{ date: string; isOpen: boolean; minStaff?: number | null; reason?: string }>
    effectiveFrom: string
    effectiveTo?: string | null
    priority?: number
    status?: 'active' | 'inactive'
  }) {
    return apiRequest<WorkingRuleDto>('/working-rules', { method: 'POST', body: payload })
  },
  update(id: string, payload: Record<string, unknown>) {
    return apiRequest<WorkingRuleDto>(`/working-rules/${id}`, { method: 'PATCH', body: payload })
  },
  deactivate(id: string) {
    return apiRequest<WorkingRuleDto>(`/working-rules/${id}/deactivate`, { method: 'POST' })
  },
  effective(brandProcessId: string, date: string) {
    return apiRequest<{
      date: string
      brandProcessId: string
      isOpen: boolean
      isHoliday: boolean
      requiredMinStaff: number
      applicableRule: WorkingRuleDto | null
    }>(`/working-rules/effective${buildQueryString({ brandProcessId, date })}`)
  },
}
