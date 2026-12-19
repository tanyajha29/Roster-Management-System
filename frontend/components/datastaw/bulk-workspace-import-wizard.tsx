'use client'

import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  CloudUpload,
  Download,
  FileSpreadsheet,
  FolderArchive,
  GitBranch,
  Layers,
  Loader2,
  Trash2,
  X,
} from 'lucide-react'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  importsApi,
  type BatchFileDto,
  type BatchPreviewResponseDto,
  type ImportBatchDto,
  type ImportDataType,
  type ImportMode,
} from '@/src/services/api'
import { ErrorBanner, getErrorMessage, StatusBadge } from './ui-primitives'

const DATA_TYPE_OPTIONS: Array<{ id: ImportDataType; label: string }> = [
  { id: 'pods', label: 'Pods' },
  { id: 'employees', label: 'Employees' },
  { id: 'brands', label: 'Brands' },
  { id: 'processes', label: 'Processes' },
  { id: 'brand_processes', label: 'Brand-process links' },
  { id: 'assignments', label: 'Assignments' },
  { id: 'working_rules', label: 'Working rules' },
  { id: 'availability', label: 'Availability' },
  { id: 'leaves', label: 'Leaves' },
  { id: 'holidays', label: 'Holidays' },
]

const STAGE_LABELS = [
  { num: 1, label: 'Upload' },
  { num: 2, label: 'Detect' },
  { num: 3, label: 'Mapping' },
  { num: 4, label: 'Validate' },
  { num: 5, label: 'Preview' },
  { num: 6, label: 'Progress' },
  { num: 7, label: 'Complete' },
]

export function BulkWorkspaceImportWizard({
  onClose,
  onCompleted,
  onNavigate,
  onSwitchToSingle,
  notify,
}: {
  onClose: () => void
  onCompleted: () => void
  onNavigate?: (path: string) => void
  onSwitchToSingle?: () => void
  notify: (msg: string) => void
}) {
  const [stage, setStage] = useState<1 | 2 | 3 | 4 | 5 | 6 | 7>(1)
  const [queuedFiles, setQueuedFiles] = useState<File[]>([])
  const [dragging, setDragging] = useState(false)
  const [templateType, setTemplateType] = useState<ImportDataType>('employees')
  const [schemaFieldsByType, setSchemaFieldsByType] = useState<
    Record<string, Array<{ field: string; required: boolean; description: string; example: string }>>
  >({})

  const [batch, setBatch] = useState<ImportBatchDto | null>(null)
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null)
  const [importMode, setImportMode] = useState<ImportMode>('create_only')
  const [importValidOnly, setImportValidOnly] = useState(false)
  const [confirmed, setConfirmed] = useState(false)

  const [previewData, setPreviewData] = useState<BatchPreviewResponseDto | null>(null)
  const [previewFilter, setPreviewFilter] = useState<'all' | 'valid' | 'invalid' | 'duplicate' | 'updates'>('all')
  const [previewPage, setPreviewPage] = useState(1)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const idempotencyKeyRef = useRef<string>('')

  useEffect(() => {
    importsApi
      .templates()
      .then((res) => {
        const next: Record<string, Array<{ field: string; required: boolean; description: string; example: string }>> = {}
        for (const tpl of res.data) {
          next[tpl.dataType] = tpl.fields
        }
        setSchemaFieldsByType(next)
      })
      .catch(() => {})
  }, [])

  const resetWizard = () => {
    setStage(1)
    setQueuedFiles([])
    setBatch(null)
    setSelectedFileId(null)
    setPreviewData(null)
    setConfirmed(false)
    setError('')
    idempotencyKeyRef.current = ''
  }

  const addPickedFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return
    const next = Array.from(fileList)
    const hasZip = next.some((f) => f.name.toLowerCase().endsWith('.zip'))
    if (hasZip && next.length > 1) {
      setError('Upload either one ZIP archive OR multiple CSV/XLSX files at a time.')
      return
    }
    setError('')
    if (hasZip) {
      setQueuedFiles(next)
    } else {
      setQueuedFiles((prev) => {
        const cleaned = prev.filter((f) => !f.name.toLowerCase().endsWith('.zip'))
        const existingNames = new Set(cleaned.map((f) => `${f.name}:${f.size}`))
        const merged = [...cleaned]
        for (const f of next) {
          if (!existingNames.has(`${f.name}:${f.size}`)) merged.push(f)
        }
        return merged
      })
    }
  }

  const handleUploadBatch = async () => {
    if (queuedFiles.length === 0) {
      setError('Select CSV/XLSX files or one ZIP workspace archive first.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await importsApi.batchUpload(queuedFiles)
      setBatch(res.data)
      if (res.data.files.length > 0) {
        setSelectedFileId(res.data.files[0].fileId)
      }
      idempotencyKeyRef.current =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      setStage(2)
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to upload workspace files'))
    } finally {
      setBusy(false)
    }
  }

  const updateLocalFile = (fileId: string, patch: Partial<BatchFileDto>) => {
    setBatch((prev) =>
      prev
        ? {
            ...prev,
            files: prev.files.map((f) => (f.fileId === fileId ? { ...f, ...patch } : f)),
          }
        : prev,
    )
  }

  const handleSaveDetection = async () => {
    if (!batch) return
    const included = batch.files.filter((f) => f.include)
    if (included.length === 0) {
      setError('Include at least one file to proceed.')
      return
    }
    if (included.some((f) => !f.dataType)) {
      setError('Assign a dataset type for every included file before proceeding.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await importsApi.batchMap(
        batch.id,
        batch.files.map((f) => ({
          fileId: f.fileId,
          dataType: f.dataType,
          include: f.include,
          sheetName: f.sheetName ?? undefined,
        })),
      )
      setBatch(res.data)
      const firstNeedsAttn = res.data.files.find(
        (f) => f.include && (f.missingRequiredFields.length > 0 || f.ambiguousFields.length > 0),
      )
      setSelectedFileId((firstNeedsAttn ?? res.data.files.find((f) => f.include) ?? res.data.files[0])?.fileId ?? null)
      setStage(3)
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to save file detection settings'))
    } finally {
      setBusy(false)
    }
  }

  const handleSaveMappingsAndValidate = async (modeOverride?: ImportMode) => {
    if (!batch) return
    const activeMode = modeOverride ?? importMode
    setBusy(true)
    setError('')
    try {
      const mapRes = await importsApi.batchMap(
        batch.id,
        batch.files.map((f) => ({
          fileId: f.fileId,
          dataType: f.dataType,
          include: f.include,
          columnMapping: f.columnMapping,
        })),
      )
      setBatch(mapRes.data)

      const unready = mapRes.data.files.filter(
        (f) => f.include && (f.missingRequiredFields.length > 0 || f.ambiguousFields.length > 0),
      )
      if (unready.length > 0) {
        setSelectedFileId(unready[0].fileId)
        setError(
          `Resolve required/ambiguous column mappings in ${unready.map((u) => u.originalFileName).join(', ')}.`,
        )
        setBusy(false)
        return
      }

      const valRes = await importsApi.batchValidate(mapRes.data.id, activeMode)
      setBatch(valRes.data)
      const prevRes = await importsApi.batchPreview(valRes.data.id, {
        page: 1,
        limit: 25,
        filter: 'all',
      })
      setPreviewData(prevRes.data)
      setPreviewPage(1)
      setPreviewFilter('all')
      setStage(4)
    } catch (err) {
      setError(getErrorMessage(err, 'Validation failed'))
    } finally {
      setBusy(false)
    }
  }

  const loadPreviewPage = useCallback(
    async (batchId: string, page: number, filter: typeof previewFilter) => {
      try {
        const res = await importsApi.batchPreview(batchId, { page, limit: 25, filter })
        setPreviewData(res.data)
      } catch (err) {
        setError(getErrorMessage(err, 'Failed to load batch preview'))
      }
    },
    [],
  )

  const handleGoToPreview = async () => {
    if (!batch) return
    setConfirmed(false)
    setStage(5)
    await loadPreviewPage(batch.id, 1, 'all')
    setPreviewFilter('all')
    setPreviewPage(1)
  }

  const handleCommitBatch = async () => {
    if (!batch || !confirmed) return
    setBusy(true)
    setError('')
    setStage(6)

    const pollInterval = setInterval(async () => {
      try {
        const st = await importsApi.batchStatus(batch.id)
        setBatch(st.data)
      } catch {
        // Ignore transient poll errors
      }
    }, 650)

    try {
      const committed = await importsApi.batchCommit(batch.id, {
        importMode,
        importValidOnly,
        confirmed: true,
        idempotencyKey: idempotencyKeyRef.current || undefined,
      })
      setBatch(committed.data)
      setStage(7)
      notify(`Workspace import ${committed.data.status}: ${committed.data.totals.importedRows} record(s) persisted`)
      onCompleted()
    } catch (err) {
      try {
        const latest = await importsApi.batchStatus(batch.id)
        setBatch(latest.data)
      } catch {
        // keep last
      }
      setError(getErrorMessage(err, 'Workspace batch import failed and rolled back'))
      setStage(7)
    } finally {
      clearInterval(pollInterval)
      setBusy(false)
    }
  }

  const handleDownloadReport = async () => {
    if (!batch) return
    try {
      await importsApi.batchDownloadErrorReport(batch.id)
      notify('Error report downloaded')
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to download batch error report'))
    }
  }

  const selectedFile = useMemo(
    () => batch?.files.find((f) => f.fileId === selectedFileId) ?? batch?.files.find((f) => f.include) ?? null,
    [batch, selectedFileId],
  )

  const includedFiles = useMemo(() => batch?.files.filter((f) => f.include) ?? [], [batch])

  const hasValidationErrors =
    (batch?.totals.invalidRows ?? 0) + (batch?.totals.duplicateRows ?? 0) > 0

  return (
    <div className="import-modal" style={{ width: 'min(920px, 100%)' }} onClick={(e) => e.stopPropagation()}>
      <div className="import-heading">
        <div>
          <div className="eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <FolderArchive size={12} /> ONE-CLICK WORKSPACE SETUP
          </div>
          <h2>Bulk Workspace Data Import</h2>
          <p className="subheading">
            Upload all CSV/XLSX files together or one ZIP archive with cross-file dependency resolution.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {onSwitchToSingle && stage === 1 && (
            <button type="button" className="btn btn-outline" onClick={onSwitchToSingle}>
              Single-file mode
            </button>
          )}
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close wizard">
            <X size={18} />
          </button>
        </div>
      </div>

      {/* 7-Stage Stepper */}
      <div className="stepper" style={{ marginBottom: 16 }}>
        {STAGE_LABELS.map((s) => (
          <div
            key={s.num}
            className={`step ${stage === s.num ? 'current' : stage > s.num ? 'completed' : ''}`}
          >
            <span>{stage > s.num ? <Check size={13} /> : s.num}</span>
            <small>{s.label}</small>
          </div>
        ))}
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {/* STAGE 1: UPLOAD */}
      {stage === 1 && (
        <div className="import-stage">
          <div
            className={`dropzone ${queuedFiles.length > 0 ? 'has-file' : ''}`}
            style={{
              padding: 26,
              borderColor: dragging ? 'var(--primary)' : undefined,
              background: dragging ? 'color-mix(in srgb, var(--primary) 8%, transparent)' : undefined,
            }}
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              addPickedFiles(e.dataTransfer.files)
            }}
            onClick={() => fileInputRef.current?.click()}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".csv,.xlsx,.zip"
              hidden
              onChange={(e) => addPickedFiles(e.target.files)}
            />
            <span className="drop-icon">
              <CloudUpload size={22} />
            </span>
            <b>Drop multiple CSV/XLSX files or one workspace .ZIP here</b>
            <span>
              Auto-detects Pods, Employees, Brands, Processes, Links, Assignments, Working Rules, Availability, Leaves &amp; Holidays (max 25 files).
            </span>
          </div>

          {queuedFiles.length > 0 && (
            <div className="panel" style={{ padding: 12, marginTop: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <b style={{ fontSize: 12 }}>{queuedFiles.length} file(s) staged</b>
                <button
                  type="button"
                  className="text-action"
                  onClick={() => setQueuedFiles([])}
                >
                  Clear all
                </button>
              </div>
              <div style={{ display: 'grid', gap: 6, maxHeight: 155, overflowY: 'auto' }}>
                {queuedFiles.map((f, idx) => (
                  <div
                    key={`${f.name}-${idx}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '6px 10px',
                      borderRadius: 6,
                      background: 'var(--muted)',
                      fontSize: 12,
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {f.name.toLowerCase().endsWith('.zip') ? <Archive size={14} /> : <FileSpreadsheet size={14} />}
                      <b>{f.name}</b>
                      <span className="muted-cell">({(f.size / 1024).toFixed(1)} KB)</span>
                    </span>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => setQueuedFiles((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Remove ${f.name}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div
            className="import-note"
            style={{ justifyContent: 'space-between', flexWrap: 'wrap', marginTop: 10 }}
          >
            <span>Download sample templates:</span>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={() =>
                  void importsApi.downloadAllTemplatesZip().catch((err) => setError(getErrorMessage(err)))
                }
              >
                <Archive size={13} /> All 10 CSVs (.zip)
              </button>
              <select
                className="filter-select"
                value={templateType}
                onChange={(e) => setTemplateType(e.target.value as ImportDataType)}
              >
                {DATA_TYPE_OPTIONS.map((dt) => (
                  <option key={dt.id} value={dt.id}>
                    {dt.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-outline btn-small"
                onClick={() =>
                  void importsApi.downloadTemplate(templateType, 'csv').catch((err) => setError(getErrorMessage(err)))
                }
              >
                <Download size={13} /> CSV
              </button>
              <button
                type="button"
                className="btn btn-outline btn-small"
                onClick={() =>
                  void importsApi.downloadTemplate(templateType, 'xlsx').catch((err) => setError(getErrorMessage(err)))
                }
              >
                <Download size={13} /> XLSX
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn btn-outline" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || queuedFiles.length === 0}
              onClick={() => void handleUploadBatch()}
            >
              {busy ? <Loader2 size={14} className="spin" /> : <ArrowRight size={14} />}
              {busy ? 'Uploading & inspecting...' : 'Upload & Auto-Detect'}
            </button>
          </div>
        </div>
      )}

      {/* STAGE 2: FILE DETECTION */}
      {stage === 2 && batch && (
        <div className="import-stage">
          {batch.ignoredFiles.length > 0 && (
            <div className="drawer-note" style={{ borderColor: '#D99A35', marginBottom: 10 }}>
              <AlertTriangle size={14} />
              <span>
                Ignored {batch.ignoredFiles.length} unsupported archive file(s):{' '}
                {batch.ignoredFiles.map((i) => `${i.fileName} (${i.reason})`).join(', ')}
              </span>
            </div>
          )}

          <div className="table-wrap" style={{ maxHeight: 300, overflowY: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Include</th>
                  <th>Filename</th>
                  <th>Rows</th>
                  <th>Detected Type</th>
                  <th>Confidence</th>
                  <th>Sheet</th>
                </tr>
              </thead>
              <tbody>
                {batch.files.map((file) => (
                  <tr key={file.fileId} style={{ opacity: file.include ? 1 : 0.55 }}>
                    <td>
                      <input
                        type="checkbox"
                        checked={file.include}
                        onChange={(e) => updateLocalFile(file.fileId, { include: e.target.checked })}
                      />
                    </td>
                    <td>
                      <b style={{ fontSize: 12 }}>{file.originalFileName}</b>
                      <div className="muted-cell" style={{ fontSize: 11 }}>{file.detectionReason}</div>
                    </td>
                    <td>{file.totalRows}</td>
                    <td>
                      <select
                        className="filter-select"
                        value={file.dataType ?? ''}
                        onChange={(e) =>
                          updateLocalFile(file.fileId, {
                            dataType: (e.target.value || null) as ImportDataType | null,
                          })
                        }
                      >
                        <option value="">-- Select dataset --</option>
                        {DATA_TYPE_OPTIONS.map((dt) => (
                          <option key={dt.id} value={dt.id}>
                            {dt.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <StatusBadge value={file.detectionConfidence} />
                    </td>
                    <td>
                      {file.availableSheets.length > 1 ? (
                        <select
                          className="filter-select"
                          value={file.sheetName ?? ''}
                          onChange={(e) => updateLocalFile(file.fileId, { sheetName: e.target.value })}
                        >
                          {file.availableSheets.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="muted-cell">{file.sheetName || file.fileType.toUpperCase()}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
            <button type="button" className="btn btn-outline" onClick={resetWizard} disabled={busy}>
              <ChevronLeft size={14} /> Re-upload
            </button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void handleSaveDetection()}>
              {busy ? 'Saving...' : 'Next: Column Mapping'} <ArrowRight size={14} />
            </button>
          </div>
        </div>
      )}

      {/* STAGE 3: COLUMN MAPPING */}
      {stage === 3 && batch && (
        <div className="import-stage">
          <div className="filter-row" style={{ marginBottom: 10 }}>
            {includedFiles.map((f) => {
              const issuesCount = f.missingRequiredFields.length + f.ambiguousFields.length
              const active = selectedFile?.fileId === f.fileId
              return (
                <button
                  key={f.fileId}
                  type="button"
                  className={`filter-chip ${active ? 'selected' : ''}`}
                  onClick={() => setSelectedFileId(f.fileId)}
                >
                  {f.originalFileName}
                  {issuesCount > 0 ? ` (${issuesCount})` : ''}
                </button>
              )
            })}
          </div>

          {selectedFile && selectedFile.dataType && (
            <div className="panel" style={{ padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <div>
                  <b style={{ fontSize: 13 }}>{selectedFile.originalFileName}</b>
                  <span className="muted-cell" style={{ marginLeft: 8, fontSize: 12 }}>
                    {selectedFile.dataType} · {selectedFile.totalRows} rows
                  </span>
                </div>
                {selectedFile.missingRequiredFields.length > 0 && (
                  <span style={{ color: '#C84B4B', fontSize: 11, fontWeight: 600 }}>
                    Missing required: {selectedFile.missingRequiredFields.join(', ')}
                  </span>
                )}
              </div>

              {selectedFile.ambiguousFields.map((amb) => (
                <div key={amb.field} className="drawer-note" style={{ borderColor: '#D99A35', marginBottom: 8 }}>
                  <AlertTriangle size={14} />
                  <span>{amb.message}</span>
                </div>
              ))}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, maxHeight: 220, overflowY: 'auto' }}>
                {(schemaFieldsByType[selectedFile.dataType] ?? []).map((specField) => {
                  const isMissing = specField.required && !selectedFile.columnMapping[specField.field]
                  const isAmbig = selectedFile.ambiguousFields.some((a) => a.field === specField.field)
                  return (
                    <div key={specField.field} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 11 }}>
                      <span
                        title={specField.description}
                        style={{ minWidth: 118, fontWeight: 600, color: isMissing || isAmbig ? '#C84B4B' : undefined }}
                      >
                        {specField.field}
                        {specField.required && <span style={{ color: '#C84B4B' }}> *</span>}
                      </span>
                      <select
                        className="filter-select"
                        style={{
                          flex: 1,
                          borderColor: isAmbig ? '#D99A35' : isMissing ? '#C84B4B' : undefined,
                        }}
                        value={selectedFile.columnMapping[specField.field] || ''}
                        onChange={(e) => {
                          const nextMapping = { ...selectedFile.columnMapping }
                          if (e.target.value) nextMapping[specField.field] = e.target.value
                          else delete nextMapping[specField.field]
                          updateLocalFile(selectedFile.fileId, {
                            columnMapping: nextMapping,
                            ambiguousFields: selectedFile.ambiguousFields.filter((a) => a.field !== specField.field),
                            missingRequiredFields: (schemaFieldsByType[selectedFile.dataType!] ?? [])
                              .filter((sf) => sf.required && !nextMapping[sf.field])
                              .map((sf) => sf.field),
                          })
                        }}
                      >
                        <option value="">(Unmapped)</option>
                        {selectedFile.detectedHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600 }}>Import mode:</span>
              <select
                className="filter-select"
                value={importMode}
                onChange={(e) => setImportMode(e.target.value as ImportMode)}
              >
                <option value="create_only">create_only (fail on existing)</option>
                <option value="upsert_by_natural_key">upsert_by_natural_key (update existing)</option>
              </select>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-outline" onClick={() => setStage(2)} disabled={busy}>
                <ChevronLeft size={14} /> File detection
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void handleSaveMappingsAndValidate()}
              >
                {busy ? 'Validating batch...' : 'Validate Workspace Batch'} <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STAGE 4: UNIFIED VALIDATION */}
      {stage === 4 && batch && (
        <div className="import-stage">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600 }}>Mode:</span>
              <select
                className="filter-select"
                value={importMode}
                onChange={(e) => {
                  const m = e.target.value as ImportMode
                  setImportMode(m)
                  void handleSaveMappingsAndValidate(m)
                }}
              >
                <option value="create_only">create_only</option>
                <option value="upsert_by_natural_key">upsert_by_natural_key</option>
              </select>
            </div>
            <button
              type="button"
              className="text-action"
              onClick={() => void handleDownloadReport()}
            >
              <Download size={14} /> Download error report CSV
            </button>
          </div>

          <div className="import-summary">
            <div>
              <b>{batch.totals.totalFiles} / {batch.totals.totalRows}</b>
              <span>Files / Rows</span>
            </div>
            <div className="good">
              <b>{batch.totals.validRows}</b>
              <span>Valid ({batch.totals.willCreate} new, {batch.totals.willUpdate} upd)</span>
            </div>
            <div className="warning-text">
              <b>{batch.totals.duplicateRows}</b>
              <span>Duplicates</span>
            </div>
            <div className="bad">
              <b>{batch.totals.invalidRows}</b>
              <span>Invalid ({batch.totals.missingReferenceRows} missing refs)</span>
            </div>
          </div>

          {batch.warnings.length > 0 && (
            <div className="drawer-note" style={{ borderColor: '#D99A35', marginTop: 10 }}>
              <AlertTriangle size={14} />
              <span>{batch.warnings.join(' · ')}</span>
            </div>
          )}

          {batch.errors.length > 0 ? (
            <div className="table-wrap" style={{ maxHeight: 220, overflowY: 'auto', marginTop: 10 }}>
              <table>
                <thead>
                  <tr>
                    <th>File</th>
                    <th>Row</th>
                    <th>Field</th>
                    <th>Code</th>
                    <th>Message</th>
                  </tr>
                </thead>
                <tbody>
                  {batch.errors.slice(0, 150).map((err, idx) => (
                    <tr key={idx}>
                      <td style={{ fontSize: 12 }}>{err.fileName}</td>
                      <td>{err.rowNumber}</td>
                      <td><code>{err.field}</code></td>
                      <td><StatusBadge value={err.code} /></td>
                      <td style={{ fontSize: 12 }}>{err.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="import-note" style={{ borderColor: '#25865A', marginTop: 10 }}>
              <CheckCircle2 size={16} color="#25865A" />
              <span>
                All cross-file natural keys, circular Pod ↔ Pod Lead references, dates, and schemas passed validation.
              </span>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
            <button type="button" className="btn btn-outline" onClick={() => setStage(3)}>
              <ChevronLeft size={14} /> Edit mappings
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void handleGoToPreview()}>
              Next: Unified Preview <ArrowRight size={14} />
            </button>
          </div>
        </div>
      )}

      {/* STAGE 5: UNIFIED PREVIEW & EXPLICIT CONFIRMATION */}
      {stage === 5 && batch && previewData && (
        <div className="import-stage">
          <div className="panel" style={{ padding: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, marginBottom: 8 }}>
              <GitBranch size={14} /> Staged Dependency Order &amp; Cross-File Status
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {previewData.dependencyGraph.map((node, i) => (
                <div
                  key={node.dataType}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 10px',
                    borderRadius: 6,
                    border: '1px solid var(--border)',
                    fontSize: 11,
                    background: 'var(--muted)',
                  }}
                >
                  <span>{i + 1}. <b>{node.dataType}</b></span>
                  <StatusBadge value={node.ready ? 'ready' : 'invalid'} />
                  <span>{node.validCount}/{node.rowCount}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="filter-row" style={{ justifyContent: 'space-between', marginTop: 10 }}>
            <div className="filter-row">
              {(['all', 'valid', 'updates', 'duplicate', 'invalid'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`filter-chip ${previewFilter === f ? 'selected' : ''}`}
                  onClick={() => {
                    setPreviewFilter(f)
                    setPreviewPage(1)
                    void loadPreviewPage(batch.id, 1, f)
                  }}
                >
                  {f}
                </button>
              ))}
            </div>
            <span className="muted-cell" style={{ fontSize: 12 }}>
              Page {previewData.pagination.page} of {previewData.pagination.totalPages} ({previewData.pagination.total} rows)
            </span>
          </div>

          <div className="table-wrap" style={{ maxHeight: 205, overflowY: 'auto', marginTop: 8 }}>
            <table>
              <thead>
                <tr>
                  <th>File</th>
                  <th>Dataset</th>
                  <th>Row</th>
                  <th>Natural Key</th>
                  <th>Action</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {previewData.rows.map((r, i) => (
                  <tr key={`${r.fileId}-${r.rowNumber}-${i}`}>
                    <td style={{ fontSize: 12 }}>{r.fileName}</td>
                    <td style={{ fontSize: 12 }}>{r.dataType}</td>
                    <td>{r.rowNumber}</td>
                    <td style={{ fontSize: 12 }}><code>{r.naturalKey || '—'}</code></td>
                    <td>
                      <StatusBadge value={r.action} />
                    </td>
                    <td style={{ fontSize: 12, color: r.errors.length ? '#C84B4B' : undefined }}>
                      {r.errors.length > 0 ? r.errors[0].message : 'Ready'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {previewData.pagination.totalPages > 1 && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
              <button
                type="button"
                className="btn btn-outline"
                disabled={previewPage <= 1}
                onClick={() => {
                  const next = previewPage - 1
                  setPreviewPage(next)
                  void loadPreviewPage(batch.id, next, previewFilter)
                }}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn btn-outline"
                disabled={previewPage >= previewData.pagination.totalPages}
                onClick={() => {
                  const next = previewPage + 1
                  setPreviewPage(next)
                  void loadPreviewPage(batch.id, next, previewFilter)
                }}
              >
                Next
              </button>
            </div>
          )}

          {hasValidationErrors && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginTop: 10 }}>
              <input
                type="checkbox"
                checked={importValidOnly}
                onChange={(e) => setImportValidOnly(e.target.checked)}
              />
              Skip {batch.totals.invalidRows + batch.totals.duplicateRows} invalid/duplicate row(s) and commit valid rows only
            </label>
          )}

          <label
            className="import-note"
            style={{ cursor: 'pointer', marginTop: 10 }}
          >
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>
              I confirm importing <b>{batch.totals.validRows}</b> validated row(s) in dependency order using{' '}
              <code>{importMode}</code> mode.
            </span>
          </label>

          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
            <button type="button" className="btn btn-outline" onClick={() => setStage(4)}>
              <ChevronLeft size={14} /> Validation
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!confirmed || batch.totals.validRows === 0 || (hasValidationErrors && !importValidOnly) || busy}
              onClick={() => void handleCommitBatch()}
            >
              <Layers size={14} /> Import Once ({batch.totals.validRows} rows)
            </button>
          </div>
        </div>
      )}

      {/* STAGE 6: IMPORT PROGRESS */}
      {stage === 6 && batch && (() => {
        const totalRecs = batch.progress?.totalRecords || batch.totals?.validRows || 0
        const processedRecs = batch.progress?.processedRecords ?? 0
        const totalSteps = batch.progress?.totalSteps || 0
        const stepIdx = batch.progress?.currentStepIndex ?? 0
        const rawPct =
          totalRecs > 0 && processedRecs > 0
            ? Math.round((processedRecs / totalRecs) * 100)
            : totalSteps > 0 && stepIdx > 0
              ? Math.round((stepIdx / totalSteps) * 100)
              : 10
        const pct = Math.max(5, Math.min(100, rawPct))
        const radius = 37
        const circumference = 2 * Math.PI * radius
        const dashOffset = circumference * (1 - pct / 100)

        return (
          <div className="import-stage" style={{ textAlign: 'center', padding: '26px 16px' }}>
            <div className="circular-progress-wrap" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <svg className="circular-progress-svg" viewBox="0 0 88 88">
                <circle className="circular-progress-track" cx="44" cy="44" r={radius} />
                <circle
                  className="circular-progress-arc"
                  cx="44"
                  cy="44"
                  r={radius}
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                />
              </svg>
              <div className="circular-progress-label">
                <strong>{pct}%</strong>
                <small>{totalSteps > 0 ? `Step ${Math.min(stepIdx + 1, totalSteps)}/${totalSteps}` : 'Importing'}</small>
              </div>
            </div>
            <h3 style={{ fontSize: 15, margin: 0 }}>Executing Staged Workspace Import</h3>
            <p className="muted-cell" style={{ fontSize: 11, marginTop: 6 }}>
              {batch.progress?.message || 'Resolving pods, employees, pod leads, brands, processes, and assignments atomically...'}
            </p>
            <div className="progress-meta-pills">
              {totalRecs > 0 && (
                <span className="progress-meta-pill">
                  Records: {processedRecs} / {totalRecs}
                </span>
              )}
              <span className="progress-meta-pill">
                Batch ID: <code>{batch.batchId}</code>
              </span>
            </div>
          </div>
        )
      })()}

      {/* STAGE 7: COMPLETION */}
      {stage === 7 && batch && (
        <div className="import-stage">
          <div className="drawer-note" style={{ borderColor: batch.status === 'failed' ? '#C84B4B' : '#25865A', marginBottom: 12 }}>
            {batch.status === 'failed' ? (
              <AlertTriangle size={18} color="#C84B4B" />
            ) : (
              <CheckCircle2 size={18} color="#25865A" />
            )}
            <div>
              <b>
                {batch.status === 'failed'
                  ? 'Import Rolled Back Safely — Zero Partial Writes'
                  : `Workspace Import ${batch.status === 'partially_completed' ? 'Partially Completed' : 'Completed'}`}
              </b>
              <div className="muted-cell" style={{ fontSize: 12, marginTop: 2 }}>
                {batch.progress?.message}
              </div>
            </div>
          </div>

          <div className="import-summary">
            <div className="good">
              <b>{batch.totals.importedRows}</b>
              <span>Persisted</span>
            </div>
            <div className="warning-text">
              <b>{batch.totals.skippedRows}</b>
              <span>Skipped</span>
            </div>
            <div className="bad">
              <b>{batch.totals.failedRows}</b>
              <span>Failed</span>
            </div>
          </div>

          {batch.summary?.entityCounts && typeof batch.summary.entityCounts === 'object' ? (
            <div className="panel" style={{ padding: 12, marginTop: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>Imported records by dataset</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {Object.entries(batch.summary.entityCounts as Record<string, number>).map(([k, v]) => (
                  <StatusBadge key={k} value={`${k}: ${v}`} />
                ))}
              </div>
            </div>
          ) : null}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between', marginTop: 16 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {onNavigate &&
                [
                  { label: 'Employees', path: '/employees' },
                  { label: 'Brands', path: '/brands' },
                  { label: 'Processes', path: '/processes' },
                  { label: 'Assignments', path: '/assignments' },
                  { label: 'Generate Roster', path: '/roster' },
                ].map((nav) => (
                  <button
                    key={nav.path}
                    type="button"
                    className="btn btn-outline"
                    style={{ fontSize: 12, padding: '5px 10px' }}
                    onClick={() => {
                      onClose()
                      onNavigate(nav.path)
                    }}
                  >
                    {nav.label}
                  </button>
                ))}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {(batch.totals.skippedRows > 0 || batch.totals.failedRows > 0) && (
                <button type="button" className="btn btn-outline" onClick={() => void handleDownloadReport()}>
                  <Download size={14} /> Error report
                </button>
              )}
              <button type="button" className="btn btn-primary" onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
