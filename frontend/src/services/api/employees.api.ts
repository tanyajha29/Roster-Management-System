import { apiRequest, buildQueryString } from './client'
import type { AssignmentDto, AvailabilityDto, EmployeeDto, LeaveDto } from './types'

export const employeesApi = {
  list(params?: { page?: number; limit?: number; search?: string; podId?: string; status?: string }, signal?: AbortSignal) {
    return apiRequest<EmployeeDto[]>(`/employees${buildQueryString(params)}`, { signal })
  },
  get(id: string, signal?: AbortSignal) {
    return apiRequest<EmployeeDto>(`/employees/${id}`, { signal })
  },
  create(payload: {
    employeeCode: string
    name: string
    email: string
    podId: string
    region?: string
    startDate: string
    endDate?: string | null
    skills?: string[]
    maxAssignmentsPerDay?: number | null
    status?: 'active' | 'inactive'
  }) {
    return apiRequest<EmployeeDto>('/employees', { method: 'POST', body: payload })
  },
  update(id: string, payload: Partial<Omit<EmployeeDto, '_id' | 'employeeCode'>>) {
    return apiRequest<EmployeeDto>(`/employees/${id}`, { method: 'PATCH', body: payload })
  },
  deactivate(id: string) {
    return apiRequest<EmployeeDto>(`/employees/${id}/deactivate`, { method: 'POST' })
  },
  assignments(id: string) {
    return apiRequest<AssignmentDto[]>(`/employees/${id}/assignments`)
  },
  availability(id: string) {
    return apiRequest<{ availability: AvailabilityDto[]; leaves: LeaveDto[] }>(`/employees/${id}/availability`)
  },
  rosterHistory(id: string) {
    return apiRequest<Array<{ _id: string; date: string; status: string; offReason?: string | null; allocations: unknown[] }>>(
      `/employees/${id}/roster-history`,
    )
  },
}
