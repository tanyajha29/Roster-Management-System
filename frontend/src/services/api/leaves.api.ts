import { apiRequest, buildQueryString } from './client'
import type { LeaveDto, LeaveType } from './types'

export const leavesApi = {
  list(params?: { page?: number; limit?: number; employeeId?: string; status?: string; leaveType?: string }, signal?: AbortSignal) {
    return apiRequest<LeaveDto[]>(`/leaves${buildQueryString(params)}`, { signal })
  },
  create(payload: {
    employeeId: string
    leaveType: LeaveType
    startDate: string
    endDate: string
    status?: 'pending' | 'approved' | 'rejected' | 'cancelled'
    reason?: string
  }) {
    return apiRequest<LeaveDto>('/leaves', { method: 'POST', body: payload })
  },
  approve(id: string) {
    return apiRequest<LeaveDto>(`/leaves/${id}/approve`, { method: 'POST' })
  },
  reject(id: string) {
    return apiRequest<LeaveDto>(`/leaves/${id}/reject`, { method: 'POST' })
  },
}
