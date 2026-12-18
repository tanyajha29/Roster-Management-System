import { apiDownloadBlob, apiRequest, buildQueryString } from './client'
import type {
  BatchPreviewResponseDto,
  ImportBatchDto,
  ImportDataType,
  ImportJobDto,
  ImportMode,
} from './types'

export const importsApi = {
  templates() {
    return apiRequest<Array<{
      dataType: ImportDataType
      dependencyOrder: number
      naturalKey: string
      fields: Array<{ field: string; required: boolean; description: string; example: string }>
    }>>('/imports/templates')
  },
  downloadTemplate(dataType: ImportDataType, format: 'csv' | 'xlsx' = 'csv') {
    return apiDownloadBlob(`/imports/templates/${dataType}?format=${format}`, `datastraw_${dataType}_template.${format}`)
  },
  downloadAllTemplatesZip() {
    return apiDownloadBlob('/imports/templates/bundle', 'datastraw_all_csv_templates.zip')
  },
  list(params?: { page?: number; limit?: number; dataType?: string; status?: string }, signal?: AbortSignal) {
    return apiRequest<ImportJobDto[]>(`/imports${buildQueryString(params)}`, { signal })
  },
  upload(file: File, dataType: ImportDataType) {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('dataType', dataType)
    return apiRequest<{
      job: ImportJobDto
      availableSheets: string[]
      suggestedMapping: Record<string, string>
      ambiguousFields?: Array<{ field: string; candidates: string[]; message: string }>
    }>(
      '/imports/upload',
      { method: 'POST', body: fd },
    )
  },
  mapColumns(id: string, columnMapping: Record<string, string>, sheetName?: string) {
    return apiRequest<{
      job: ImportJobDto
      detectedHeaders: string[]
      suggestedMappings: Record<string, string>
      ambiguousFields?: Array<{ field: string; candidates: string[]; message: string }>
      missingRequiredFields: string[]
      unsupportedColumns: string[]
      validationErrors: Array<{ field: string; message: string }>
    }>(`/imports/${id}/map-columns`, { method: 'POST', body: { columnMapping, sheetName } })
  },
  validate(id: string, importMode: ImportMode) {
    return apiRequest<{
      job: ImportJobDto
      counts: { totalRows: number; validRows: number; invalidRows: number; duplicateRows: number; willCreate: number; willUpdate: number }
      warnings: string[]
      errors: ImportJobDto['errors']
    }>(`/imports/${id}/validate`, { method: 'POST', body: { importMode } })
  },
  preview(id: string, params?: { page?: number; limit?: number; filter?: string }) {
    return apiRequest<{
      jobId: string
      importMode: ImportMode
      counts: { totalRows: number; validRows: number; invalidRows: number; duplicateRows: number; willCreate: number; willUpdate: number }
      warnings: string[]
      items: Array<{ rowNumber: number; naturalKey: string; action: string; values: Record<string, string>; errors: ImportJobDto['errors'] }>
      pagination: { page: number; limit: number; total: number; totalPages: number }
    }>(`/imports/${id}/preview${buildQueryString(params)}`)
  },
  downloadErrorReport(id: string) {
    return apiDownloadBlob(`/imports/${id}/report`, `import_errors_${id}.csv`)
  },
  commit(id: string, payload: { importMode: ImportMode; importValidOnly: boolean; confirmed: true; idempotencyKey?: string }) {
    return apiRequest<ImportJobDto>(`/imports/${id}/commit`, { method: 'POST', body: payload })
  },
  cancel(id: string) {
    return apiRequest<ImportJobDto>(`/imports/${id}/cancel`, { method: 'POST' })
  },

  // Unified One-Click Multi-File / ZIP Workspace Bulk Import APIs
  batchList(params?: { page?: number; limit?: number }, signal?: AbortSignal) {
    return apiRequest<ImportBatchDto[]>(`/imports/batch${buildQueryString(params)}`, { signal })
  },
  batchUpload(files: File[]) {
    const fd = new FormData()
    for (const f of files) {
      fd.append('files', f)
    }
    return apiRequest<ImportBatchDto>('/imports/batch/upload', { method: 'POST', body: fd })
  },
  batchMap(
    id: string,
    files: Array<{
      fileId: string
      dataType?: ImportDataType | null
      include?: boolean
      sheetName?: string
      columnMapping?: Record<string, string>
    }>,
  ) {
    return apiRequest<ImportBatchDto>(`/imports/batch/${id}/map`, {
      method: 'POST',
      body: { files },
    })
  },
  batchValidate(id: string, importMode: ImportMode) {
    return apiRequest<ImportBatchDto & { dependencyGraph?: BatchPreviewResponseDto['dependencyGraph'] }>(
      `/imports/batch/${id}/validate`,
      { method: 'POST', body: { importMode } },
    )
  },
  batchPreview(
    id: string,
    params?: { page?: number; limit?: number; filter?: string; dataType?: ImportDataType },
  ) {
    return apiRequest<BatchPreviewResponseDto>(
      `/imports/batch/${id}/preview${buildQueryString(params)}`,
    )
  },
  batchStatus(id: string) {
    return apiRequest<ImportBatchDto>(`/imports/batch/${id}/status`)
  },
  batchDownloadErrorReport(id: string) {
    return apiDownloadBlob(`/imports/batch/${id}/report`, `workspace_import_errors_${id}.csv`)
  },
  batchCommit(
    id: string,
    payload: {
      importMode: ImportMode
      importValidOnly: boolean
      confirmed: true
      idempotencyKey?: string
    },
  ) {
    return apiRequest<ImportBatchDto>(`/imports/batch/${id}/commit`, {
      method: 'POST',
      body: payload,
    })
  },
  batchCancel(id: string) {
    return apiRequest<ImportBatchDto>(`/imports/batch/${id}/cancel`, { method: 'POST' })
  },
}
