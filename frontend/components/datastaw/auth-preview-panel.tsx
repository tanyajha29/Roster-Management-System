'use client'

import { CalendarDays, CheckCircle2, ShieldCheck, Users } from 'lucide-react'
import React from 'react'

const PREVIEW_DAYS = [
  { label: 'M', num: '14' },
  { label: 'T', num: '15' },
  { label: 'W', num: '16' },
  { label: 'T', num: '17' },
  { label: 'F', num: '18' },
  { label: 'S', num: '19', weekend: true },
  { label: 'S', num: '20', weekend: true },
]

const PREVIEW_ROWS: Array<{
  initials: string
  name: string
  pod: string
  cells: Array<{ label: string; tone: 'work' | 'off' | 'leave' | 'accent' }>
}> = [
  {
    initials: 'AT',
    name: 'Ava Thompson',
    pod: 'POD-ALPHA',
    cells: [
      { label: 'AST', tone: 'work' },
      { label: 'AST', tone: 'work' },
      { label: 'AST', tone: 'work' },
      { label: 'AST', tone: 'work' },
      { label: 'OFF', tone: 'off' },
      { label: 'AST', tone: 'accent' },
      { label: 'OFF', tone: 'off' },
    ],
  },
  {
    initials: 'NW',
    name: 'Noah Williams',
    pod: 'POD-ALPHA',
    cells: [
      { label: 'GDF', tone: 'work' },
      { label: 'GDF', tone: 'work' },
      { label: 'OFF', tone: 'off' },
      { label: 'GDF', tone: 'work' },
      { label: 'GDF', tone: 'work' },
      { label: 'GDF', tone: 'work' },
      { label: 'OFF', tone: 'off' },
    ],
  },
  {
    initials: 'MC',
    name: 'Mia Chen',
    pod: 'POD-BETA',
    cells: [
      { label: 'MOR', tone: 'work' },
      { label: 'MOR', tone: 'work' },
      { label: 'LVE', tone: 'leave' },
      { label: 'LVE', tone: 'leave' },
      { label: 'MOR', tone: 'work' },
      { label: 'OFF', tone: 'off' },
      { label: 'OFF', tone: 'off' },
    ],
  },
  {
    initials: 'LP',
    name: 'Liam Patel',
    pod: 'POD-BETA',
    cells: [
      { label: 'AST', tone: 'work' },
      { label: 'GDF', tone: 'accent' },
      { label: 'AST', tone: 'work' },
      { label: 'AST', tone: 'work' },
      { label: 'GDF', tone: 'work' },
      { label: 'AST', tone: 'work' },
      { label: 'OFF', tone: 'off' },
    ],
  },
]

const MINI_COVERAGE = [
  { brand: 'Aster & Oak', pct: 100, status: 'good' },
  { brand: 'Goodfolk', pct: 96, status: 'good' },
  { brand: 'Morrow Supply', pct: 88, status: 'warn' },
]

export function AuthPreviewPanel() {
  return (
    <div className="auth-preview-card" aria-hidden="true">
      {/* Mini workspace header */}
      <div className="auth-preview-topbar">
        <div className="auth-preview-title">
          <CalendarDays size={14} />
          <span>Monthly Roster · Dec 2026</span>
          <span className="auth-preview-pill good">
            <CheckCircle2 size={11} /> Validated · v4
          </span>
        </div>
        <div className="auth-preview-stat">
          <span className="auth-preview-dot" />
          <b>98.4%</b> coverage
        </div>
      </div>

      {/* Mini team schedule matrix */}
      <div className="auth-preview-table">
        <div className="auth-preview-row auth-preview-head">
          <span>Specialist</span>
          {PREVIEW_DAYS.map((d) => (
            <span key={d.num} className={d.weekend ? 'wknd' : ''}>
              <small>{d.label}</small>
              <b>{d.num}</b>
            </span>
          ))}
        </div>
        {PREVIEW_ROWS.map((row) => (
          <div className="auth-preview-row" key={row.name}>
            <div className="auth-preview-emp">
              <span className="auth-preview-avatar">{row.initials}</span>
              <div>
                <b>{row.name}</b>
                <small>{row.pod}</small>
              </div>
            </div>
            {row.cells.map((cell, idx) => (
              <span key={idx} className={`auth-mini-cell ${cell.tone}`}>
                {cell.label}
              </span>
            ))}
          </div>
        ))}
      </div>

      {/* Bottom coverage & calendar summary */}
      <div className="auth-preview-bottom">
        <div className="auth-preview-subcard">
          <div className="auth-preview-subhead">
            <span>Brand Coverage</span>
            <small>Today</small>
          </div>
          <div className="auth-preview-bars">
            {MINI_COVERAGE.map((c) => (
              <div className="auth-preview-bar-row" key={c.brand}>
                <span>{c.brand}</span>
                <div className="auth-preview-track">
                  <i className={c.status} style={{ width: `${c.pct}%` }} />
                </div>
                <b>{c.pct}%</b>
              </div>
            ))}
          </div>
        </div>

        <div className="auth-preview-subcard">
          <div className="auth-preview-subhead">
            <span>Dec 2026 Calendar</span>
            <small className="good-text">0 blocking</small>
          </div>
          <div className="auth-mini-cal">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((wd, i) => (
              <span key={i} className="cal-wd">
                {wd}
              </span>
            ))}
            {[14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27].map((day) => (
              <span
                key={day}
                className={`cal-day ${day === 17 ? 'active' : ''} ${day === 25 ? 'holiday' : ''}`}
              >
                {day}
              </span>
            ))}
          </div>
          <div className="auth-preview-footmeta">
            <span>
              <Users size={11} /> 32 active staff
            </span>
            <span>
              <ShieldCheck size={11} /> Ready to publish
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
