'use client'

import {
  ArrowDownRight,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  CloudUpload,
  Download,
  Users,
  X,
} from 'lucide-react'
import React, { useEffect, useState } from 'react'
import {
  importsApi,
  type ImportDataType,
  type ImportJobDto,
  type ImportMode,
} from '@/src/services/api'
import { BulkWorkspaceImportWizard } from './bulk-workspace-import-wizard'
import { ConfirmDialog, ErrorBanner, getErrorMessage, StatusBadge } from './ui-primitives'

const DATA_TYPES: Array<{ id: ImportDataType; label: string; order: number }> = [
  { id: 'pods', label: 'Pods', order: 1 },
  { id: 'employees', label: 'Employees', order: 2 },
  { id: 'brands', label: 'Brands', order: 3 },
  { id: 'processes', label: 'Processes', order: 4 },
  { id: 'brand_processes', label: 'Brand-process links', order: 5 },
  { id: 'assignments', label: 'Assignments', order: 6 },
  { id: 'working_rules', label: 'Working rules', order: 7 },
  { id: 'availability', label: 'Availability', order: 8 },
  { id: 'leaves', label: 'Leaves', order: 8 },
  { id: 'holidays', label: 'Holidays', order: 9 },
]

export function ImportWizardModal({
  open,
  onClose,
  onCompleted,
  onNavigate,
  notify,
}: {
  open: boolean
  onClose: () => void
  onCompleted: () => void
  onNavigate?: (path: string) => void
  notify: (msg: string) => void
}) {
  const [wizardMode, setWizardMode] = useState<'workspace' | 'single'>('workspace')
  const [step, setStep] = useState(1)
  const [dataType, setDataType] = useState<ImportDataType>('employees')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [job, setJob] = useState<ImportJobDto | null>(null)
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [missingRequired, setMissingRequired] = useState<string[]>([])
  const [ambiguousFields, setAmbiguousFields] = useState<
    Array<{ field: string; candidates: string[]; message: string }>
  >([])
  const [schemaFieldsByType, setSchemaFieldsByType] = useState<
    Record<string, Array<{ field: string; required: boolean; description: string; example: string }>>
  >({})
  const [importMode, setImportMode] = useState<ImportMode>('create_only')
  const [importValidOnly, setImportValidOnly] = useState(false)
  const [previewFilter, setPreviewFilter] = useState<'all' | 'valid' | 'invalid' | 'duplicate' | 'updates'>('all')
  const [previewItems, setPreviewItems] = useState<
    Array<{ rowNumber: number; naturalKey: string; action: string; values: Record<string, string>; errors: ImportJobDto['errors'] }>
  >([])
  const [counts, setCounts] = useState<{
    totalRows: number
    validRows: number
    invalidRows: number
    duplicateRows: number
    willCreate: number
    willUpdate: number
  } | null>(null)
  const [committedJob, setCommittedJob] = useState<ImportJobDto | null>(null)
  const [confirmCommitOpen, setConfirmCommitOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open || Object.keys(schemaFieldsByType).length > 0) return
    importsApi
      .templates()
      .then((res) => {
        const next: Record<string, Array<{ field: string; required: boolean; description: string; example: string }>> = {}
        for (const tpl of res.data) {
          next[tpl.dataType] = tpl.fields
        }
        setSchemaFieldsByType(next)
      })
      .catch(() => undefined)
  }, [open, schemaFieldsByType])

  if (!open) return null

  const resetAndClose = () => {
    setStep(1)
    setSelectedFile(null)
    setJob(null)
    setMapping({})
    setMissingRequired([])
    setAmbiguousFields([])
    setPreviewItems([])
    setCounts(null)
    setCommittedJob(null)
    setError('')
    onClose()
  }

  const jobId = job?._id || job?.id || ''

  const handleDownloadTemplate = async (format: 'csv' | 'xlsx') => {
    try {
      await importsApi.downloadTemplate(dataType, format)
      notify(`Downloaded ${dataType} ${format.toUpperCase()} template`)
    } catch (err) {
      setError(getErrorMessage(err, 'Template download failed'))
    }
  }

  const handleUploadFile = async (file: File) => {
    setSelectedFile(file)
    setBusy(true)
    setError('')
    try {
      const res = await importsApi.upload(file, dataType)
      setJob(res.data.job)
      setMapping(res.data.suggestedMapping)
      const mapRes = await importsApi.mapColumns(res.data.job.id || res.data.job._id || '', res.data.suggestedMapping)
      setMissingRequired(mapRes.data.missingRequiredFields)
      setAmbiguousFields(mapRes.data.ambiguousFields ?? res.data.ambiguousFields ?? [])
      notify(`Parsed ${res.data.job.totalRows} row(s) from ${file.name}`)
    } catch (err) {
      setSelectedFile(null)
      setJob(null)
      setError(getErrorMessage(err, 'Upload failed'))
    } finally {
      setBusy(false)
    }
  }

  const handleMappingFieldChange = (targetField: string, sourceHeader: string) => {
    const next = { ...mapping }
    if (sourceHeader) next[targetField] = sourceHeader
    else delete next[targetField]
    setMapping(next)
    setError('')
    if (sourceHeader) {
      setMissingRequired((prev) => prev.filter((f) => f !== targetField))
      setAmbiguousFields((prev) => prev.filter((a) => a.field !== targetField))
    }
  }

  const handleValidate = async (modeOverride?: ImportMode) => {
    if (!jobId) return
    const targetMode = modeOverride ?? importMode
    setBusy(true)
    setError('')
    try {
      const mapRes = await importsApi.mapColumns(jobId, mapping)
      setMissingRequired(mapRes.data.missingRequiredFields)
      setAmbiguousFields(mapRes.data.ambiguousFields ?? [])
      const valRes = await importsApi.validate(jobId, targetMode)
      setCounts(valRes.data.counts)
      const prevRes = await importsApi.preview(jobId, { page: 1, limit: 25, filter: previewFilter })
      setPreviewItems(prevRes.data.items)
      setStep(4)
    } catch (err) {
      setError(getErrorMessage(err, 'Validation failed'))
    } finally {
      setBusy(false)
    }
  }

  const handleRefreshPreview = async (filter: typeof previewFilter) => {
    setPreviewFilter(filter)
    if (!jobId) return
    try {
      const prevRes = await importsApi.preview(jobId, { page: 1, limit: 25, filter })
      setPreviewItems(prevRes.data.items)
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load preview'))
    }
  }

  const handleCommit = async () => {
    if (!jobId) return
    setBusy(true)
    setError('')
    try {
      const res = await importsApi.commit(jobId, {
        importMode,
        importValidOnly,
        confirmed: true,
        idempotencyKey: `ui-${jobId}-${Date.now()}`,
      })
      setCommittedJob(res.data)
      setConfirmCommitOpen(false)
      setStep(5)
      notify(`Imported ${res.data.importedRows} row(s)`)
      onCompleted()
    } catch (err) {
      setConfirmCommitOpen(false)
      setError(getErrorMessage(err, 'Import commit failed'))
    } finally {
      setBusy(false)
    }
  }

  if (wizardMode === 'workspace') {
    return (
      <div className="overlay" onClick={resetAndClose}>
        <BulkWorkspaceImportWizard
          onClose={resetAndClose}
          onCompleted={onCompleted}
          onNavigate={onNavigate}
          onSwitchToSingle={() => setWizardMode('single')}
          notify={notify}
        />
      </div>
    )
  }

  return (
    <>
    <div className="overlay" onClick={resetAndClose}>
      <div className="import-modal" onClick={(e) => e.stopPropagation()}>
        <div className="import-heading">
          <div>
            <div className="eyebrow">DATA MANAGEMENT</div>
            <h2>Single-Dataset CSV / Excel Import</h2>
            <p className="subheading">Server-validated import pipeline with dependency checking and audit logging.</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setWizardMode('workspace')}
            >
              One-Click Workspace Setup
            </button>
            <button className="icon-button" onClick={resetAndClose} aria-label="Close import">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="stepper">
          {['Choose data', 'Template', 'Upload & map', 'Validate & preview', 'Results'].map((s, i) => (
            <div className={`step ${step === i + 1 ? 'current' : step > i + 1 ? 'completed' : ''}`} key={s}>
              <span>{step > i + 1 ? <Check size={13} /> : i + 1}</span>
              <small>{s}</small>
            </div>
          ))}
        </div>

        <ErrorBanner message={error} onDismiss={() => setError('')} />

        {step === 1 && (
          <div className="import-stage">
            <label className="form-label">Select dataset to import</label>
            <div className="data-type-grid">
              {DATA_TYPES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDataType(t.id)}
                  className={`type-option ${dataType === t.id ? 'selected' : ''}`}
                >
                  <span className="type-icon">
                    <Users size={16} />
                  </span>
                  <span>
                    {t.order}. {t.label}
                  </span>
                  {dataType === t.id && <CheckCircle2 size={16} />}
                </button>
              ))}
            </div>
            <div className="import-note">
              <ArrowDownRight size={16} />
              <span>
                Recommended dependency order: Pods → Employees → Brands → Processes → Brand-process links → Assignments →
                Working rules → Availability & Leaves → Holidays.
              </span>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="import-stage">
            <div className="template-card">
              <div className="template-icon">
                <Download size={20} />
              </div>
              <div>
                <b>{dataType} import templates</b>
                <p>Schema-accurate columns, example rows, and field guidance.</p>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button className="btn btn-outline" onClick={() => void handleDownloadTemplate('csv')}>
                  <Download size={14} /> CSV
                </button>
                <button className="btn btn-outline" onClick={() => void handleDownloadTemplate('xlsx')}>
                  <Download size={14} /> XLSX
                </button>
                <button
                  className="btn btn-outline"
                  onClick={() =>
                    void importsApi.downloadAllTemplatesZip().catch((err) => setError(getErrorMessage(err)))
                  }
                >
                  <Download size={14} /> All 10 (.zip)
                </button>
              </div>
            </div>
            <div className="template-fields">
              <b>Formats</b>
              <p>Business dates must use YYYY-MM-DD. Status values: active, inactive (or pending/approved for leaves/availability).</p>
              <b>Dependency check</b>
              <p>Referenced pods, employees, brands, and processes must already exist in MongoDB before committing.</p>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="import-stage">
            <label className={`dropzone ${selectedFile ? 'has-file' : ''}`}>
              <input
                type="file"
                accept=".csv,.xlsx"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void handleUploadFile(f)
                }}
              />
              {selectedFile && job ? (
                <>
                  <span className="drop-icon">
                    <CheckCircle2 size={22} />
                  </span>
                  <b>
                    {selectedFile.name} ({job.totalRows} rows detected)
                  </b>
                  <span>Click to replace file</span>
                </>
              ) : (
                <>
                  <span className="drop-icon">
                    <CloudUpload size={22} />
                  </span>
                  <b>{busy ? 'Uploading & parsing...' : 'Drop your .csv or .xlsx file here, or browse'}</b>
                  <span>Max 5 MB · Verified by magic bytes</span>
                </>
              )}
            </label>

            {job && (() => {
              const templateFields = schemaFieldsByType[dataType] ?? []
              const fieldNames = templateFields.length > 0
                ? templateFields.map((f) => f.field)
                : Array.from(new Set([...Object.keys(mapping), ...missingRequired, ...ambiguousFields.map((a) => a.field)]))
              const requiredSet = new Set(templateFields.filter((f) => f.required).map((f) => f.field))
              const ambigMap = new Map(ambiguousFields.map((a) => [a.field, a]))

              return (
                <div style={{ marginTop: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <b style={{ fontSize: 14 }}>Column mapping</b>
                    {missingRequired.length > 0 && (
                      <span style={{ color: '#AC5D50', fontSize: 13 }}>
                        Missing required: {missingRequired.join(', ')}
                      </span>
                    )}
                  </div>
                  {ambiguousFields.length > 0 && (
                    <div
                      style={{
                        background: '#F8F1E6',
                        border: '1px solid #E3C9A3',
                        color: '#875F2A',
                        borderRadius: 7,
                        padding: '8px 10px',
                        fontSize: 13,
                        marginBottom: 8,
                      }}
                    >
                      <b>Ambiguous column detected:</b>{' '}
                      {ambiguousFields.map((a) => a.message).join(' ')}
                    </div>
                  )}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, maxHeight: 190, overflow: 'auto' }}>
                    {fieldNames.map((targetField) => {
                      const sourceHeader = mapping[targetField] ?? ''
                      const amb = ambigMap.get(targetField)
                      const isMissing = missingRequired.includes(targetField)
                      return (
                        <div key={targetField} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
                            <span style={{ minWidth: 112, fontWeight: 600 }}>
                              {targetField}
                              {requiredSet.has(targetField) && <span style={{ color: '#C84B4B' }}> *</span>}
                            </span>
                            <select
                              className="filter-select"
                              style={{
                                flex: 1,
                                borderColor: amb ? '#D99A35' : isMissing ? '#C84B4B' : undefined,
                              }}
                              value={sourceHeader}
                              onChange={(e) => handleMappingFieldChange(targetField, e.target.value)}
                            >
                              <option value="">(Unmapped)</option>
                              {job.detectedHeaders.map((h) => (
                                <option key={h} value={h}>
                                  {h}{amb?.candidates.includes(h) ? ' (match)' : ''}
                                </option>
                              ))}
                            </select>
                          </div>
                          {amb && (
                            <span style={{ fontSize: 12, color: '#9B7431', paddingLeft: 118 }}>
                              Choose between: {amb.candidates.join(' or ')}
                            </span>
                          )}
                        </div>
                      )
                    })}
                  </div>

                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10 }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>Import mode:</span>
                    <select
                      className="filter-select"
                      value={importMode}
                      onChange={(e) => setImportMode(e.target.value as ImportMode)}
                    >
                      <option value="create_only">create_only (fail on existing)</option>
                      <option value="upsert_by_natural_key">upsert_by_natural_key (update existing)</option>
                    </select>
                  </div>
                </div>
              )
            })()}
          </div>
        )}

        {step === 4 && counts && (
          <div className="import-stage">
            <div className="import-summary">
              <div>
                <b>{counts.totalRows}</b>
                <span>Total rows</span>
              </div>
              <div className="good">
                <b>{counts.validRows}</b>
                <span>Valid ({counts.willCreate} new, {counts.willUpdate} update)</span>
              </div>
              <div className="warning-text">
                <b>{counts.duplicateRows}</b>
                <span>Duplicate</span>
              </div>
              <div className="bad">
                <b>{counts.invalidRows}</b>
                <span>Invalid</span>
              </div>
            </div>

            <div className="filter-row" style={{ justifyContent: 'space-between' }}>
              <div className="filter-row">
                {(['all', 'valid', 'invalid', 'duplicate', 'updates'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={`filter-chip ${previewFilter === f ? 'selected' : ''}`}
                    onClick={() => void handleRefreshPreview(f)}
                  >
                    {f}
                  </button>
                ))}
              </div>
              {jobId && (
                <button
                  type="button"
                  className="text-action"
                  onClick={() => void importsApi.downloadErrorReport(jobId)}
                >
                  <Download size={14} /> Error report CSV
                </button>
              )}
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Natural key</th>
                    <th>Action</th>
                    <th>Validation</th>
                  </tr>
                </thead>
                <tbody>
                  {previewItems.map((r) => (
                    <tr key={r.rowNumber}>
                      <td>{r.rowNumber}</td>
                      <td>{r.naturalKey || '—'}</td>
                      <td>
                        <StatusBadge value={r.action} />
                      </td>
                      <td className="muted-cell">
                        {r.errors.length ? r.errors.map((e) => `${e.field}: ${e.message}`).join(' · ') : 'Valid'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {(counts.invalidRows > 0 || counts.duplicateRows > 0) && (
              <div className="setting-row" style={{ marginTop: 8, borderBottom: 0 }}>
                <span>
                  <b>Import valid rows only</b>
                  <small>Skip {counts.invalidRows + counts.duplicateRows} invalid/duplicate row(s) instead of aborting all-or-nothing</small>
                </span>
                <button
                  type="button"
                  className={`switch ${importValidOnly ? 'on' : ''}`}
                  onClick={() => setImportValidOnly(!importValidOnly)}
                  role="switch"
                  aria-checked={importValidOnly}
                >
                  <i />
                </button>
              </div>
            )}
          </div>
        )}

        {step === 5 && committedJob && (
          <div className="import-stage import-result">
            <div className="result-icon">
              <CheckCircle2 size={28} />
            </div>
            <h3>Import {committedJob.status.replaceAll('_', ' ')}</h3>
            <p>
              Imported <b>{committedJob.importedRows}</b> row(s), skipped <b>{committedJob.skippedRows}</b> row(s), failed{' '}
              <b>{committedJob.failedRows}</b> row(s). Affected rosters have been revalidated.
            </p>
            {committedJob.errors?.length > 0 && jobId && (
              <button className="btn btn-outline" onClick={() => void importsApi.downloadErrorReport(jobId)}>
                <Download size={15} /> Download error report CSV
              </button>
            )}
          </div>
        )}

        <div className="import-footer">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => (step === 1 || step === 5 ? resetAndClose() : setStep(step - 1))}
            disabled={busy}
          >
            {step === 1 || step === 5 ? 'Close' : <><ChevronLeft size={15} /> Back</>}
          </button>

          {step < 3 && (
            <button type="button" className="btn btn-primary" onClick={() => setStep(step + 1)}>
              Continue <ArrowRight size={15} />
            </button>
          )}
          {step === 3 && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!job || busy}
              onClick={() => void handleValidate()}
            >
              {busy ? 'Validating...' : 'Validate rows'} <ArrowRight size={15} />
            </button>
          )}
          {step === 4 && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !counts || counts.validRows === 0}
              onClick={() => setConfirmCommitOpen(true)}
            >
              Confirm import <Check size={15} />
            </button>
          )}
          {step === 5 && (
            <button type="button" className="btn btn-primary" onClick={resetAndClose}>
              Done <Check size={15} />
            </button>
          )}
        </div>
      </div>
    </div>

    <ConfirmDialog
      open={confirmCommitOpen}
      title="Confirm bulk import commit"
      description={`Commit ${counts?.validRows ?? 0} valid ${dataType} row(s) using "${importMode}" mode? This updates MongoDB, increments masterDataRevision, and revalidates affected rosters.`}
      confirmLabel="Commit import"
      busy={busy}
      onConfirm={() => void handleCommit()}
      onCancel={() => setConfirmCommitOpen(false)}
    />
    </>
  )
}
