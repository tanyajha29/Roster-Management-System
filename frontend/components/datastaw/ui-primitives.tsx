'use client'

import { AlertTriangle, ArrowUpRight, Plus, X } from 'lucide-react'
import React from 'react'
import { ApiClientError } from '@/src/services/api'

export const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function getInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((p) => p[0] || '')
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'DS'
}

const AVATAR_CLASSES = [
  'avatar-sand',
  'avatar-sage',
  'avatar-rose',
  'avatar-blue',
  'avatar-lilac',
  'avatar-peach',
  'avatar-mint',
  'avatar-gold',
]

export function avatarClassForKey(key: string): string {
  let sum = 0
  for (let i = 0; i < key.length; i++) sum += key.charCodeAt(i)
  return AVATAR_CLASSES[sum % AVATAR_CLASSES.length]
}

export function getErrorMessage(err: unknown, fallback = 'Operation failed'): string {
  if (err instanceof ApiClientError) {
    if (err.details?.length) {
      return `${err.message} (${err.details.map((d) => d.message).slice(0, 2).join('; ')})`
    }
    return err.message
  }
  if (err instanceof Error) return err.message
  return fallback
}

export function PageHeading({
  eyebrow,
  title,
  description,
  action,
  actionLabel,
  secondary,
}: {
  eyebrow?: string
  title: string
  description: string
  action?: () => void
  actionLabel?: string
  secondary?: React.ReactNode
}) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow || 'WORKFORCE OVERVIEW'}</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="heading-actions">
        {secondary}
        {action && (
          <button className="btn btn-primary" onClick={action}>
            <Plus size={16} />
            {actionLabel}
          </button>
        )}
      </div>
    </div>
  )
}

export function Kpi({
  label,
  value,
  change,
  icon,
  tone = 'brown',
  detail,
}: {
  label: string
  value: string
  change: string
  icon: React.ReactNode
  tone?: string
  detail: string
}) {
  return (
    <article className="kpi-card">
      <div className="kpi-top">
        <span>{label}</span>
        <span className={`kpi-icon ${tone}`}>{icon}</span>
      </div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-foot">
        <span className="trend">
          <ArrowUpRight size={14} />
          {change}
        </span>
        <span>{detail}</span>
      </div>
    </article>
  )
}

export function StatusBadge({ value }: { value: string }) {
  const normalized = value.toLowerCase().replace(/\s+/g, '-')
  const mappedClass =
    normalized === 'rejected' ||
    normalized === 'cancelled' ||
    normalized === 'understaffed' ||
    normalized === 'failed' ||
    normalized === 'rolled_back' ||
    normalized === 'low' ||
    normalized === 'unknown' ||
    normalized === 'invalid' ||
    normalized === 'skip_duplicate'
      ? 'invalid'
      : normalized === 'draft' || normalized === 'stale'
        ? 'pending'
        : normalized === 'validated' ||
            normalized === 'published' ||
            normalized === 'met' ||
            normalized === 'completed' ||
            normalized === 'resolved' ||
            normalized === 'high' ||
            normalized === 'ready' ||
            normalized === 'create'
          ? 'active'
          : normalized === 'partially_completed' ||
              normalized === 'acknowledged' ||
              normalized === 'medium' ||
              normalized === 'update'
            ? 'warning'
            : normalized
  return (
    <span className={`status-badge ${mappedClass}`}>
      <i />
      {value}
    </span>
  )
}

export function ErrorBanner({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  if (!message) return null
  return (
    <div
      className="drawer-note"
      role="alert"
      style={{
        background: 'var(--card)',
        border: '1px solid #C87B6C',
        color: '#AC5D50',
        marginBottom: 14,
        alignItems: 'center',
      }}
    >
      <AlertTriangle size={16} />
      <span style={{ flex: 1 }}>{message}</span>
      {onDismiss && (
        <button className="icon-button" onClick={onDismiss} aria-label="Dismiss error">
          <X size={14} />
        </button>
      )}
    </div>
  )
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  description: string
  confirmLabel?: string
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  if (!open) return null
  return (
    <div className="overlay" style={{ zIndex: 65 }} onClick={onCancel}>
      <div className="modal" style={{ zIndex: 66 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <button type="button" className="drawer-close icon-button" onClick={onCancel} aria-label="Close">
          <X size={18} />
        </button>
        <div className="eyebrow">CONFIRM ACTION</div>
        <h2>{title}</h2>
        <p className="subheading">{description}</p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
          <button type="button" className="btn btn-outline" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={onConfirm} disabled={busy}>
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
