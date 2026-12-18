import { activity, brands, conflicts, employees, processes } from '@/lib/datastaw-data'

export type ApiResult<T> = { data: T; source: 'demo' }
export type PageQuery = { page?: number; pageSize?: number; search?: string; status?: string }
export type ImportRequest = { dataType: string; fileName: string; mode: 'create' | 'upsert'; rowCount: number }
export type ImportResult = { imported: number; skipped: number; failed: number; reportId: string }
export type RosterStatus = 'Draft' | 'Validated' | 'Published' | 'Superseded' | 'Archived'
export type RosterCellUpdate = { employeeCode: string; date: string; status: 'WORK' | 'WEEKLY OFF' | 'LEAVE' | 'COMP-OFF' | 'HOLIDAY'; allocations: string[] }
export type ValidationResult = { valid: boolean; blocking: number; warnings: number; messages: string[] }

const demo = async <T>(data: T): Promise<ApiResult<T>> => ({ data, source: 'demo' })
export const authService = { me: () => demo({ id: 'u-1001', name: 'Jordan Davis', role: 'Administrator' }) }
export const employeeService = { list: async ({ search = '', status }: PageQuery = {}) => demo(employees.filter(e => (`${e.name} ${e.code} ${e.pod}`).toLowerCase().includes(search.toLowerCase()) && (!status || e.status === status))) }
export const podService = { list: () => demo([{ name: 'Northstar', lead: 'Ava Thompson' }, { name: 'Daybreak', lead: 'Liam Patel' }, { name: 'Evergreen', lead: 'Isabella Garcia' }]) }
export const brandService = { list: () => demo(brands) }
export const processService = { list: () => demo(processes) }
export const assignmentService = { list: () => demo(employees.slice(0, 12).map((employee, index) => ({ employee, brand: brands[index % brands.length], process: processes[index % processes.length] }))) }
export const ruleService = { list: () => demo(processes.map((process, index) => ({ process, weekdays: index === 5 ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], minimumStaff: Number.parseInt(process.staffing, 10) || 1 }))) }
export const availabilityService = { list: () => demo([{ employeeCode: 'DS-2043', type: 'Annual leave', start: '2025-06-18', end: '2025-06-20', status: 'Approved' }]) }
export const leaveService = { list: () => availabilityService.list() }
export const holidayService = { list: () => demo([{ name: 'Juneteenth', date: '2025-06-19', region: 'Company-wide' }]) }
export const importService = {
  template: (dataType: string) => demo({ dataType, format: 'csv', columns: ['employee_code', 'first_name', 'email', 'pod'] }),
  validate: (fileName: string) => demo({ fileName, total: 5, valid: 2, invalid: 2, duplicates: 1, existing: 0, missingReferences: 0 }),
  confirm: async (request: ImportRequest): Promise<ApiResult<ImportResult>> => demo({ imported: request.rowCount, skipped: 0, failed: 0, reportId: `demo-${Date.now()}` }),
  history: () => demo(activity),
}
export const rosterService = {
  getMonth: (month: string) => demo({ month, status: 'Draft' as RosterStatus, version: 4 }),
  updateCell: (update: RosterCellUpdate) => demo({ ...update, saved: true }),
  validate: (): Promise<ApiResult<ValidationResult>> => demo({ valid: false, blocking: 2, warnings: 2, messages: ['2 blocking coverage gaps remain', '2 warnings require review'] }),
  publish: (validation: ValidationResult) => validation.valid ? demo({ status: 'Published' as RosterStatus }) : Promise.reject(new Error('Resolve blocking conflicts before publishing.')),
}
export const conflictService = { list: () => demo(conflicts), previewResolution: (conflictId: string) => demo({ conflictId, status: 'preview', impact: 'Coverage improves for one brand-process date.' }) }
