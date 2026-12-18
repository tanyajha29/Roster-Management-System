import { createHash } from 'crypto';
import { ENGINE_VERSION, EngineInput, EngineRosterEntry } from '../types';

function canonicalize(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      const v = obj[key];
      if (v !== undefined) {
        sorted[key] = canonicalize(v);
      }
    }
    return sorted;
  }
  return value;
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function sha256Hex(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

export function hashInput(input: EngineInput): string {
  const normalized = {
    engineVersion: input.engineVersion ?? ENGINE_VERSION,
    month: input.month,
    settings: input.settings,
    employees: [...input.employees].sort((a, b) => a.id.localeCompare(b.id)),
    brands: [...input.brands].sort((a, b) => a.id.localeCompare(b.id)),
    processes: [...input.processes].sort((a, b) => a.id.localeCompare(b.id)),
    brandProcesses: [...input.brandProcesses].sort((a, b) => a.id.localeCompare(b.id)),
    assignments: [...input.assignments].sort((a, b) => a.id.localeCompare(b.id)),
    workingRules: [...input.workingRules].sort((a, b) => a.id.localeCompare(b.id)),
    availability: [...input.availability].sort((a, b) => a.id.localeCompare(b.id)),
    leaves: [...input.leaves].sort((a, b) => a.id.localeCompare(b.id)),
    holidays: [...input.holidays].sort((a, b) => a.id.localeCompare(b.id)),
  };
  return sha256Hex(normalized);
}

export function hashRosterContent(entries: EngineRosterEntry[]): string {
  const normalized = [...entries]
    .sort((a, b) => a.date.localeCompare(b.date) || a.employeeId.localeCompare(b.employeeId))
    .map((e) => ({
      employeeId: e.employeeId,
      podId: e.podId,
      date: e.date,
      status: e.status,
      offReason: e.offReason ?? null,
      locked: e.locked,
      allocations: [...e.allocations]
        .sort(
          (a, b) =>
            a.brandProcessId.localeCompare(b.brandProcessId) ||
            (a.shiftStart ?? '').localeCompare(b.shiftStart ?? ''),
        )
        .map((a) => ({
          brandProcessId: a.brandProcessId,
          brandId: a.brandId,
          processId: a.processId,
          allocationType: a.allocationType,
          role: a.role,
          shiftStart: a.shiftStart ?? null,
          shiftEnd: a.shiftEnd ?? null,
        })),
    }));
  return sha256Hex(normalized);
}
