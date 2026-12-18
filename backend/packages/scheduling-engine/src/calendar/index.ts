import {
  EngineBrand,
  EngineBrandProcess,
  EngineHoliday,
  EngineSettings,
  EngineWorkingRule,
} from '../types';

export interface TimelineInterval {
  startMin: number;
  endMin: number;
  isConservativeFullDay: boolean;
}

export function parseBusinessDate(date: string): { year: number; month: number; day: number } {
  const [y, m, d] = date.split('-').map(Number);
  return { year: y, month: m, day: d };
}

export function formatUtcDate(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDayIndex(date: string): number {
  const { year, month, day } = parseBusinessDate(date);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

export function addDays(date: string, delta: number): string {
  const { year, month, day } = parseBusinessDate(date);
  const dt = new Date(Date.UTC(year, month - 1, day + delta));
  return formatUtcDate(dt);
}

export function getWeekday(date: string): number {
  const { year, month, day } = parseBusinessDate(date);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function getMonthDates(month: string): string[] {
  const [yStr, mStr] = month.split('-');
  const year = Number(yStr);
  const m = Number(mStr);
  const daysInMonth = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const dates: string[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    dates.push(`${yStr}-${mStr}-${String(d).padStart(2, '0')}`);
  }
  return dates;
}

export function isDateInRange(date: string, from: string, to?: string | null): boolean {
  if (date < from) return false;
  if (to && date > to) return false;
  return true;
}

export function parseTimeToMinutes(hhmm: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!match) {
    throw new Error(`Invalid HH:mm shift time: ${hhmm}`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isValidShiftWindow(
  shiftStart?: string | null,
  shiftEnd?: string | null,
): boolean {
  const hasStart = shiftStart !== undefined && shiftStart !== null && shiftStart !== '';
  const hasEnd = shiftEnd !== undefined && shiftEnd !== null && shiftEnd !== '';
  if (hasStart !== hasEnd) return false;
  if (!hasStart) return true;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(shiftStart!) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(shiftEnd!)) {
    return false;
  }
  return shiftStart !== shiftEnd;
}

export function toTimelineInterval(
  date: string,
  shiftStart?: string | null,
  shiftEnd?: string | null,
): TimelineInterval {
  if (!isValidShiftWindow(shiftStart, shiftEnd)) {
    throw new Error(`Invalid shift window on ${date}: ${shiftStart ?? 'null'} - ${shiftEnd ?? 'null'}`);
  }
  const dayIdx = getDayIndex(date);
  const dayBase = dayIdx * 1440;
  if (!shiftStart || !shiftEnd) {
    // Conservative full-day interval when shift window is omitted
    return {
      startMin: dayBase,
      endMin: dayBase + 1440,
      isConservativeFullDay: true,
    };
  }
  const startMinOfDay = parseTimeToMinutes(shiftStart);
  const endMinOfDay = parseTimeToMinutes(shiftEnd);
  const startMin = dayBase + startMinOfDay;
  const endMin =
    endMinOfDay > startMinOfDay
      ? dayBase + endMinOfDay
      : (dayIdx + 1) * 1440 + endMinOfDay; // Overnight shift crosses midnight
  return {
    startMin,
    endMin,
    isConservativeFullDay: false,
  };
}

export function intervalsOverlap(a: TimelineInterval, b: TimelineInterval): boolean {
  return a.startMin < b.endMin && b.startMin < a.endMin;
}

export function resolveWorkingRule(
  rules: EngineWorkingRule[],
  brandProcessId: string,
  brandId: string,
  date: string,
): EngineWorkingRule | null {
  const scopes: Array<{
    scope: EngineWorkingRule['scope'];
    match: (r: EngineWorkingRule) => boolean;
  }> = [
    {
      scope: 'brand_process',
      match: (r) => r.scope === 'brand_process' && r.brandProcessId === brandProcessId,
    },
    {
      scope: 'brand',
      match: (r) => r.scope === 'brand' && r.brandId === brandId,
    },
    {
      scope: 'company',
      match: (r) => r.scope === 'company',
    },
  ];

  for (const s of scopes) {
    const candidates = rules
      .filter(
        (r) =>
          r.status === 'active' &&
          s.match(r) &&
          isDateInRange(date, r.effectiveFrom, r.effectiveTo),
      )
      .sort(
        (a, b) =>
          b.effectiveFrom.localeCompare(a.effectiveFrom) ||
          b.priority - a.priority ||
          a.id.localeCompare(b.id),
      );
    if (candidates.length > 0) {
      return candidates[0];
    }
  }
  return null;
}

export function resolveHolidayOnDate(
  holidays: EngineHoliday[],
  date: string,
  brandId: string,
  region: string,
): { isHoliday: boolean; holidayNames: string[] } {
  const matched = holidays.filter((h) => {
    if (h.status !== 'active' || h.date !== date) return false;
    if (h.scope === 'company') return true;
    if (h.scope === 'brand') return h.brandId === brandId;
    if (h.scope === 'region') return h.region === region;
    return false;
  });
  return {
    isHoliday: matched.length > 0,
    holidayNames: matched.map((m) => m.name),
  };
}

export function evaluateDaySchedulePolicy(
  date: string,
  brandProcess: EngineBrandProcess,
  brand: EngineBrand,
  rules: EngineWorkingRule[],
  holidays: EngineHoliday[],
  settings: EngineSettings,
): {
  isOpen: boolean;
  isHoliday: boolean;
  requiredMinStaff: number;
  applicableRule: EngineWorkingRule | null;
} {
  const rule = resolveWorkingRule(rules, brandProcess.id, brand.id, date);
  const weekday = getWeekday(date);
  const { isHoliday } = resolveHolidayOnDate(holidays, date, brand.id, brand.region);

  const preset = rule?.rulePreset ?? 'SUNDAY_HOLIDAY_OFF';
  const operatingWeekdays = rule?.operatingWeekdays ?? [1, 2, 3, 4, 5, 6];

  let isOpen = true;
  if (preset === 'ALL_365') {
    isOpen = rule ? operatingWeekdays.includes(weekday) : true;
    // ALL_365 ignores holidays unless explicitly closed by dateException
  } else if (preset === 'HOLIDAY_OFF') {
    isOpen = operatingWeekdays.includes(weekday) && !isHoliday;
  } else {
    // SUNDAY_HOLIDAY_OFF: avoid duplicate closure when holiday falls on Sunday
    const isSunday = weekday === 0;
    isOpen = !isSunday && operatingWeekdays.includes(weekday) && !isHoliday;
  }

  let requiredMinStaff =
    rule?.weekdayStaffing?.[String(weekday)] ??
    rule?.minStaff ??
    brandProcess.defaultMinStaff ??
    settings.defaultMinStaff;

  const exception = rule?.dateExceptions?.find((ex) => ex.date === date);
  if (exception) {
    isOpen = exception.isOpen;
    if (exception.isOpen && exception.minStaff !== undefined && exception.minStaff !== null) {
      requiredMinStaff = exception.minStaff;
    }
  }

  if (!isOpen) {
    requiredMinStaff = 0;
  }

  return {
    isOpen,
    isHoliday,
    requiredMinStaff,
    applicableRule: rule,
  };
}

export function splitMonthIntoClippedWeeks(dates: string[], weekStartsOn: number): string[][] {
  if (dates.length === 0) return [];
  const weeks: string[][] = [];
  let current: string[] = [];

  for (const date of dates) {
    const wd = getWeekday(date);
    if (current.length > 0 && wd === weekStartsOn) {
      weeks.push(current);
      current = [];
    }
    current.push(date);
  }
  if (current.length > 0) {
    weeks.push(current);
  }
  return weeks;
}

export function computeClippedWeekOffQuota(offsPerWeek: number, daysInClippedWeek: number): number {
  return Math.floor((offsPerWeek * daysInClippedWeek) / 7);
}
