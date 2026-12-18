import { apiRequest, buildQueryString } from './client'
import type { ActionPreviewDto, ConflictDto, RosterSummaryDto } from './types'

export const conflictsApi = {
  list(params?: {
    page?: number
    limit?: number
    rosterId?: string
    date?: string
    brandId?: string
    severity?: string
    rootCause?: string
    status?: string
  }, signal?: AbortSignal) {
    return apiRequest<ConflictDto[]>(`/conflicts${buildQueryString(params)}`, { signal })
  },
  resolve(id: string, status: 'resolved' | 'acknowledged', resolutionNote?: string) {
    return apiRequest<ConflictDto>(`/conflicts/${id}/resolve`, {
      method: 'POST',
      body: { status, resolutionNote },
    })
  },
  previewAction(
    rosterId: string,
    payload: { expectedRevision: number; actionType: string; params: Record<string, unknown> },
  ) {
    return apiRequest<ActionPreviewDto>(`/conflicts/rosters/${rosterId}/actions/preview`, {
      method: 'POST',
      body: payload,
    })
  },
  applyAction(
    rosterId: string,
    payload: { expectedRevision: number; actionType: string; params: Record<string, unknown>; confirmed: true },
  ) {
    return apiRequest<RosterSummaryDto>(`/conflicts/rosters/${rosterId}/actions/apply`, {
      method: 'POST',
      body: payload,
    })
  },
}
