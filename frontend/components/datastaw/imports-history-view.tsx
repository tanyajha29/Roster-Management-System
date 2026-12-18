'use client'

import { CloudUpload, Download, FolderArchive, RefreshCw } from 'lucide-react'
import React, { useCallback, useEffect, useState } from 'react'
import { importsApi, type ImportBatchDto, type ImportJobDto } from '@/src/services/api'
import { ErrorBanner, getErrorMessage, PageHeading, StatusBadge } from './ui-primitives'

export function ImportsHistoryView({
  onOpenImport,
  refreshToken,
}: {
  onOpenImport: () => void
  refreshToken: number
}) {
  const [viewTab, setViewTab] = useState<'batches' | 'single'>('batches')
  const [batches, setBatches] = useState<ImportBatchDto[]>([])
  const [jobs, setJobs] = useState<ImportJobDto[]>([])
  const [dataTypeFilter, setDataTypeFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadJobs = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError('')
      try {
        const [batchRes, jobRes] = await Promise.all([
          importsApi.batchList({ limit: 30 }, signal),
          importsApi.list({ dataType: dataTypeFilter || undefined, limit: 50 }, signal),
        ])
        setBatches(batchRes.data)
        setJobs(jobRes.data)
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setError(getErrorMessage(err, 'Failed to load import history'))
      } finally {
        setLoading(false)
      }
    },
    [dataTypeFilter],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadJobs(controller.signal)
    return () => controller.abort()
  }, [loadJobs, refreshToken])

  return (
    <>
      <PageHeading
        eyebrow="DATA MANAGEMENT"
        title="Import history"
        description="Review past CSV/Excel bulk uploads, row counts, and downloadable error reports."
        secondary={
          <button className="btn btn-outline" onClick={() => void loadJobs()} disabled={loading}>
            <RefreshCw size={14} />
          </button>
        }
        action={onOpenImport}
        actionLabel="New import"
      />

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="panel directory-panel">
        <div className="directory-toolbar" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div className="filter-row">
            <button
              type="button"
              className={`filter-chip ${viewTab === 'batches' ? 'selected' : ''}`}
              onClick={() => setViewTab('batches')}
            >
              Workspace Batches ({batches.length})
            </button>
            <button
              type="button"
              className={`filter-chip ${viewTab === 'single' ? 'selected' : ''}`}
              onClick={() => setViewTab('single')}
            >
              Single-file Jobs ({jobs.length})
            </button>
          </div>
          {viewTab === 'single' && (
            <select
              className="filter-select"
              value={dataTypeFilter}
              onChange={(e) => setDataTypeFilter(e.target.value)}
            >
              <option value="">All data types</option>
              <option value="pods">Pods</option>
              <option value="employees">Employees</option>
              <option value="brands">Brands</option>
              <option value="processes">Processes</option>
              <option value="brand_processes">Brand-process links</option>
              <option value="assignments">Assignments</option>
              <option value="working_rules">Working rules</option>
              <option value="availability">Availability</option>
              <option value="leaves">Leaves</option>
              <option value="holidays">Holidays</option>
            </select>
          )}
        </div>

        {viewTab === 'batches' ? (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Batch ID / Source</th>
                    <th>Files</th>
                    <th>Mode</th>
                    <th>Status</th>
                    <th>Imported</th>
                    <th>Skipped / Failed</th>
                    <th>Date</th>
                    <th>Report</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="muted-cell" style={{ textAlign: 'center', padding: 28 }}>
                        {loading ? 'Loading workspace import batches...' : 'No multi-file / ZIP workspace batches yet.'}
                      </td>
                    </tr>
                  ) : (
                    batches.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <div className="file-cell">
                            <span>
                              <FolderArchive size={15} />
                            </span>
                            <div>
                              <b>{b.batchId}</b>
                              <div className="muted-cell" style={{ fontSize: 11 }}>
                                {b.archiveFileName || `${b.totals.totalFiles} file(s)`}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>{b.totals.includedFiles} / {b.totals.totalFiles}</td>
                        <td>{b.importMode || '—'}</td>
                        <td><StatusBadge value={b.status} /></td>
                        <td className="coverage-good">{b.totals.importedRows} / {b.totals.totalRows}</td>
                        <td className={b.totals.skippedRows + b.totals.failedRows > 0 ? 'coverage-bad' : 'muted-cell'}>
                          {b.totals.skippedRows + b.totals.failedRows}
                        </td>
                        <td>{new Date(b.createdAt).toLocaleString()}</td>
                        <td>
                          <button
                            className="icon-button"
                            onClick={() => void importsApi.batchDownloadErrorReport(b.id)}
                            aria-label={`Download batch error report ${b.batchId}`}
                          >
                            <Download size={15} />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="table-bottom">
              {batches.length} workspace batch(es) <span>MongoDB importBatches</span>
            </div>
          </>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>File</th>
                    <th>Data type</th>
                    <th>Uploaded by</th>
                    <th>Status</th>
                    <th>Imported</th>
                    <th>Skipped / Failed</th>
                    <th>Date</th>
                    <th>Report</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="muted-cell" style={{ textAlign: 'center', padding: 28 }}>
                        {loading ? 'Loading import jobs...' : 'No import history found.'}
                      </td>
                    </tr>
                  ) : (
                    jobs.map((j) => {
                      const id = j._id || j.id || j.importJobId
                      const uploader =
                        typeof j.uploadedBy === 'object' && j.uploadedBy
                          ? j.uploadedBy.name || j.uploadedBy.email
                          : j.uploadedBy
                      return (
                        <tr key={id}>
                          <td>
                            <div className="file-cell">
                              <span>
                                <CloudUpload size={15} />
                              </span>
                              <b>{j.originalFileName}</b>
                            </div>
                          </td>
                          <td>{j.dataType}</td>
                          <td>{uploader}</td>
                          <td>
                            <StatusBadge value={j.status} />
                          </td>
                          <td className="coverage-good">{j.importedRows} / {j.totalRows}</td>
                          <td className={j.skippedRows + j.failedRows > 0 ? 'coverage-bad' : 'muted-cell'}>
                            {j.skippedRows + j.failedRows}
                          </td>
                          <td>{new Date(j.createdAt).toLocaleString()}</td>
                          <td>
                            <button
                              className="icon-button"
                              onClick={() => void importsApi.downloadErrorReport(id)}
                              aria-label={`Download error report for ${j.originalFileName}`}
                            >
                              <Download size={15} />
                            </button>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="table-bottom">
              {jobs.length} import operation(s) <span>MongoDB importJobs</span>
            </div>
          </>
        )}
      </div>
    </>
  )
}
