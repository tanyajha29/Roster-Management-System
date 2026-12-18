import { DetectionConfidence, ImportDataType } from '@datastraw/contracts';

export interface ImportFieldSpec {
  field: string;
  required: boolean;
  description: string;
  example: string;
  aliases: string[];
}

export interface ImportDataTypeSpec {
  dataType: ImportDataType;
  dependencyOrder: number;
  naturalKeyDescription: string;
  fields: ImportFieldSpec[];
  exampleRows: Array<Record<string, string>>;
}

export const IMPORT_SPECS: Record<ImportDataType, ImportDataTypeSpec> = {
  pods: {
    dataType: 'pods',
    dependencyOrder: 1,
    naturalKeyDescription: 'code (unique uppercase pod code)',
    fields: [
      { field: 'code', required: true, description: 'Unique pod code (uppercase)', example: 'POD-ALPHA', aliases: ['pod_code', 'podcode', 'code'] },
      { field: 'name', required: true, description: 'Pod display name', example: 'Alpha Pod', aliases: ['pod_name', 'podname', 'name'] },
      { field: 'description', required: false, description: 'Optional description', example: 'Primary APAC pod', aliases: ['desc', 'description'] },
      { field: 'podLeadEmployeeCode', required: false, description: 'Optional Pod Lead employee code (deferred circular resolution)', example: 'EMP-101', aliases: ['pod_lead_employee_code', 'pod_lead_code', 'podleadcode', 'pod_lead', 'podlead', 'lead_code', 'lead_employee_code', 'podleademployeeid'] },
      { field: 'status', required: false, description: 'active | inactive (default active)', example: 'active', aliases: ['status'] },
    ],
    exampleRows: [
      { code: 'POD-ALPHA', name: 'Alpha Pod', description: 'Primary APAC support pod', status: 'active' },
      { code: 'POD-BETA', name: 'Beta Pod', description: 'Secondary omni-channel pod', status: 'active' },
    ],
  },
  employees: {
    dataType: 'employees',
    dependencyOrder: 2,
    naturalKeyDescription: 'employeeCode (unique uppercase employee code)',
    fields: [
      { field: 'employeeCode', required: true, description: 'Unique employee code', example: 'EMP-001', aliases: ['employee_code', 'employeecode', 'emp_code', 'employee_id', 'employeeid', 'emp_id', 'empid', 'code'] },
      { field: 'name', required: true, description: 'Full name', example: 'Aarav Sharma', aliases: ['full_name', 'fullname', 'employee_name', 'name'] },
      { field: 'email', required: true, description: 'Unique work email', example: 'aarav.sharma@datastraw.local', aliases: ['email', 'work_email', 'workemail', 'official_email', 'email_address'] },
      { field: 'podCode', required: true, description: 'Existing Pod code or Pod ObjectId', example: 'POD-ALPHA', aliases: ['pod_code', 'podcode', 'pod', 'pod_id', 'podid'] },
      { field: 'region', required: false, description: 'Region code (default IN-DEFAULT)', example: 'IN-BLR', aliases: ['region'] },
      { field: 'startDate', required: true, description: 'Employment start date YYYY-MM-DD (alias: joinDate)', example: '2026-01-01', aliases: ['start_date', 'startdate', 'join_date', 'joindate', 'joining_date', 'joiningdate', 'hire_date', 'hiredate', 'date_of_joining', 'employment_start_date'] },
      { field: 'endDate', required: false, description: 'Optional end date YYYY-MM-DD (alias: relievingDate)', example: '', aliases: ['end_date', 'enddate', 'relieving_date', 'relievingdate', 'exit_date', 'exitdate'] },
      { field: 'skills', required: false, description: 'Pipe/comma separated skills', example: 'voice|chat', aliases: ['skills'] },
      { field: 'maxAssignmentsPerDay', required: false, description: 'Integer 1..10 (optional)', example: '2', aliases: ['max_assignments_per_day', 'max_assignments'] },
      { field: 'status', required: false, description: 'active | inactive (default active)', example: 'active', aliases: ['status'] },
    ],
    exampleRows: [
      { employeeCode: 'EMP-101', name: 'Riya Patel', email: 'riya.patel@datastraw.local', podCode: 'POD-ALPHA', region: 'IN-BLR', startDate: '2026-01-01', endDate: '', skills: 'chat|email', maxAssignmentsPerDay: '2', status: 'active' },
    ],
  },
  brands: {
    dataType: 'brands',
    dependencyOrder: 3,
    naturalKeyDescription: 'code (unique uppercase brand code)',
    fields: [
      { field: 'code', required: true, description: 'Unique brand code', example: 'BR-ACME', aliases: ['brand_code', 'brandcode', 'brand_id', 'brandid', 'code'] },
      { field: 'name', required: true, description: 'Brand name', example: 'Acme Retail', aliases: ['brand_name', 'brandname', 'name'] },
      { field: 'region', required: false, description: 'Region (default IN-DEFAULT)', example: 'IN-DEFAULT', aliases: ['region'] },
      { field: 'description', required: false, description: 'Optional description', example: 'E-commerce client', aliases: ['description', 'desc'] },
      { field: 'status', required: false, description: 'active | inactive (default active)', example: 'active', aliases: ['status'] },
    ],
    exampleRows: [
      { code: 'BR-ACME', name: 'Acme Retail', region: 'IN-DEFAULT', description: 'Flagship retail brand', status: 'active' },
    ],
  },
  processes: {
    dataType: 'processes',
    dependencyOrder: 4,
    naturalKeyDescription: 'code (unique uppercase process code)',
    fields: [
      { field: 'code', required: true, description: 'Unique process code', example: 'PR-CHAT', aliases: ['process_code', 'processcode', 'process_id', 'processid', 'code'] },
      { field: 'name', required: true, description: 'Process name', example: 'Live Chat Support', aliases: ['process_name', 'processname', 'name'] },
      { field: 'description', required: false, description: 'Optional description', example: '24x7 chat desk', aliases: ['description', 'desc'] },
      { field: 'status', required: false, description: 'active | inactive (default active)', example: 'active', aliases: ['status'] },
    ],
    exampleRows: [
      { code: 'PR-CHAT', name: 'Live Chat Support', description: 'Customer chat queue', status: 'active' },
    ],
  },
  brand_processes: {
    dataType: 'brand_processes',
    dependencyOrder: 5,
    naturalKeyDescription: 'brandCode + processCode (or code)',
    fields: [
      { field: 'brandCode', required: true, description: 'Existing Brand code or ObjectId', example: 'BR-ACME', aliases: ['brand_code', 'brandcode', 'brand', 'brand_id', 'brandid'] },
      { field: 'processCode', required: true, description: 'Existing Process code or ObjectId', example: 'PR-CHAT', aliases: ['process_code', 'processcode', 'process', 'process_id', 'processid'] },
      { field: 'code', required: false, description: 'Unique mapping code (auto-generated if blank)', example: 'BR-ACME-PR-CHAT', aliases: ['code', 'bp_code'] },
      { field: 'defaultMinStaff', required: false, description: 'Integer >= 0 (default 1)', example: '1', aliases: ['default_min_staff', 'min_staff', 'defaultminstaff'] },
      { field: 'priority', required: false, description: 'Integer 1..1000 (default 100)', example: '100', aliases: ['priority'] },
      { field: 'status', required: false, description: 'active | inactive (default active)', example: 'active', aliases: ['status'] },
    ],
    exampleRows: [
      { brandCode: 'BR-ACME', processCode: 'PR-CHAT', code: 'BR-ACME-PR-CHAT', defaultMinStaff: '1', priority: '100', status: 'active' },
    ],
  },
  assignments: {
    dataType: 'assignments',
    dependencyOrder: 6,
    naturalKeyDescription: 'employeeCode + brandProcessCode + effectiveFrom',
    fields: [
      { field: 'employeeCode', required: true, description: 'Existing Employee code or ObjectId', example: 'EMP-101', aliases: ['employee_code', 'employeecode', 'employee', 'employee_id', 'employeeid'] },
      { field: 'brandProcessCode', required: true, description: 'Existing BrandProcess code or ObjectId', example: 'BR-ACME-PR-CHAT', aliases: ['brand_process_code', 'brandprocesscode', 'brand_process', 'brandprocessid', 'brand_process_id'] },
      { field: 'role', required: false, description: 'primary | backup (default primary)', example: 'primary', aliases: ['role'] },
      { field: 'priority', required: false, description: 'Integer 1..1000 (default 100)', example: '100', aliases: ['priority'] },
      { field: 'exclusive', required: false, description: 'true | false (default false)', example: 'false', aliases: ['exclusive'] },
      { field: 'shiftStart', required: false, description: 'Optional HH:mm (must pair with shiftEnd)', example: '09:00', aliases: ['shift_start', 'shiftstart'] },
      { field: 'shiftEnd', required: false, description: 'Optional HH:mm (must pair with shiftStart)', example: '18:00', aliases: ['shift_end', 'shiftend'] },
      { field: 'effectiveFrom', required: true, description: 'Start date YYYY-MM-DD', example: '2026-01-01', aliases: ['effective_from', 'effectivefrom', 'start_date'] },
      { field: 'effectiveTo', required: false, description: 'Optional end date YYYY-MM-DD', example: '', aliases: ['effective_to', 'effectiveTo', 'end_date'] },
      { field: 'status', required: false, description: 'active | inactive (default active)', example: 'active', aliases: ['status'] },
    ],
    exampleRows: [
      { employeeCode: 'EMP-101', brandProcessCode: 'BR-ACME-PR-CHAT', role: 'primary', priority: '100', exclusive: 'false', shiftStart: '09:00', shiftEnd: '18:00', effectiveFrom: '2026-01-01', effectiveTo: '', status: 'active' },
    ],
  },
  working_rules: {
    dataType: 'working_rules',
    dependencyOrder: 7,
    naturalKeyDescription: 'scope + targetCode + effectiveFrom + priority',
    fields: [
      { field: 'scope', required: true, description: 'company | brand | brand_process', example: 'brand_process', aliases: ['scope'] },
      { field: 'targetCode', required: false, description: 'Brand code or BrandProcess code (blank for company)', example: 'BR-ACME-PR-CHAT', aliases: ['target_code', 'targetcode', 'brand_code', 'brand_process_code'] },
      { field: 'name', required: true, description: 'Rule name', example: 'Acme Chat 365', aliases: ['name', 'rule_name'] },
      { field: 'rulePreset', required: true, description: 'ALL_365 | HOLIDAY_OFF | SUNDAY_HOLIDAY_OFF', example: 'ALL_365', aliases: ['rule_preset', 'rulepreset', 'preset'] },
      { field: 'operatingWeekdays', required: false, description: 'Pipe/comma weekdays 0..6 (0=Sun)', example: '0|1|2|3|4|5|6', aliases: ['operating_weekdays', 'operatingweekdays', 'weekdays'] },
      { field: 'minStaff', required: true, description: 'Integer >= 0', example: '1', aliases: ['min_staff', 'minstaff'] },
      { field: 'effectiveFrom', required: true, description: 'YYYY-MM-DD', example: '2026-01-01', aliases: ['effective_from', 'effectivefrom'] },
      { field: 'effectiveTo', required: false, description: 'Optional YYYY-MM-DD', example: '', aliases: ['effective_to', 'effectiveto'] },
      { field: 'priority', required: false, description: 'Integer 1..1000 (default 100)', example: '100', aliases: ['priority'] },
      { field: 'status', required: false, description: 'active | inactive (default active)', example: 'active', aliases: ['status'] },
    ],
    exampleRows: [
      { scope: 'brand_process', targetCode: 'BR-ACME-PR-CHAT', name: 'Acme Chat 365', rulePreset: 'ALL_365', operatingWeekdays: '0|1|2|3|4|5|6', minStaff: '1', effectiveFrom: '2026-01-01', effectiveTo: '', priority: '100', status: 'active' },
    ],
  },
  availability: {
    dataType: 'availability',
    dependencyOrder: 8,
    naturalKeyDescription: 'employeeCode + effectiveFrom',
    fields: [
      { field: 'employeeCode', required: true, description: 'Existing Employee code or ObjectId', example: 'EMP-101', aliases: ['employee_code', 'employeecode', 'employee', 'employee_id'] },
      { field: 'fixedWeeklyOffs', required: false, description: 'Pipe/comma weekdays 0..6', example: '0', aliases: ['fixed_weekly_offs', 'fixedweeklyoffs'] },
      { field: 'preferredWeeklyOffs', required: false, description: 'Pipe/comma weekdays 0..6', example: '6', aliases: ['preferred_weekly_offs', 'preferredweeklyoffs'] },
      { field: 'unavailableDates', required: false, description: 'Pipe/comma YYYY-MM-DD dates', example: '2026-12-24', aliases: ['unavailable_dates', 'unavailabledates'] },
      { field: 'effectiveFrom', required: true, description: 'YYYY-MM-DD', example: '2026-12-01', aliases: ['effective_from', 'effectivefrom'] },
      { field: 'effectiveTo', required: false, description: 'Optional YYYY-MM-DD', example: '', aliases: ['effective_to', 'effectiveto'] },
      { field: 'status', required: false, description: 'pending | approved | rejected | cancelled (default approved)', example: 'approved', aliases: ['status'] },
      { field: 'notes', required: false, description: 'Optional notes', example: 'Sunday fixed off', aliases: ['notes'] },
    ],
    exampleRows: [
      { employeeCode: 'EMP-101', fixedWeeklyOffs: '0', preferredWeeklyOffs: '6', unavailableDates: '', effectiveFrom: '2026-12-01', effectiveTo: '', status: 'approved', notes: 'Sunday off' },
    ],
  },
  leaves: {
    dataType: 'leaves',
    dependencyOrder: 8,
    naturalKeyDescription: 'employeeCode + startDate + endDate + leaveType',
    fields: [
      { field: 'employeeCode', required: true, description: 'Existing Employee code or ObjectId', example: 'EMP-101', aliases: ['employee_code', 'employeecode', 'employee', 'employee_id'] },
      { field: 'leaveType', required: true, description: 'planned | sick | casual | comp_off | other', example: 'planned', aliases: ['leave_type', 'leavetype', 'type'] },
      { field: 'startDate', required: true, description: 'YYYY-MM-DD', example: '2026-12-18', aliases: ['start_date', 'startdate'] },
      { field: 'endDate', required: true, description: 'YYYY-MM-DD', example: '2026-12-19', aliases: ['end_date', 'enddate'] },
      { field: 'status', required: false, description: 'pending | approved | rejected | cancelled (default pending)', example: 'approved', aliases: ['status'] },
      { field: 'reason', required: false, description: 'Optional reason', example: 'Family travel', aliases: ['reason'] },
    ],
    exampleRows: [
      { employeeCode: 'EMP-101', leaveType: 'planned', startDate: '2026-12-18', endDate: '2026-12-19', status: 'approved', reason: 'Planned annual leave' },
    ],
  },
  holidays: {
    dataType: 'holidays',
    dependencyOrder: 9,
    naturalKeyDescription: 'date + scope + targetCode',
    fields: [
      { field: 'date', required: true, description: 'YYYY-MM-DD', example: '2026-12-25', aliases: ['date', 'holiday_date'] },
      { field: 'name', required: true, description: 'Holiday name', example: 'Christmas Day', aliases: ['name', 'holiday_name'] },
      { field: 'scope', required: false, description: 'company | brand | region (default company)', example: 'company', aliases: ['scope'] },
      { field: 'targetCode', required: false, description: 'Brand code (for brand) or region (for region)', example: '', aliases: ['target_code', 'targetcode', 'brand_code', 'region'] },
      { field: 'status', required: false, description: 'active | inactive (default active)', example: 'active', aliases: ['status'] },
    ],
    exampleRows: [
      { date: '2026-12-25', name: 'Christmas Day', scope: 'company', targetCode: '', status: 'active' },
    ],
  },
};

export interface AmbiguousColumnMatch {
  field: string;
  candidates: string[];
  message: string;
}

export function normalizeHeaderName(header: string): string {
  return header.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export function compactHeaderName(header: string): string {
  return header.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

export function analyzeColumnMapping(
  dataType: ImportDataType,
  detectedHeaders: string[],
): { mapping: Record<string, string>; ambiguousFields: AmbiguousColumnMatch[] } {
  const spec = IMPORT_SPECS[dataType];
  const headerEntries = detectedHeaders.map((raw) => ({
    raw,
    norm: normalizeHeaderName(raw),
    compact: compactHeaderName(raw),
  }));

  const mapping: Record<string, string> = {};
  const ambiguousFields: AmbiguousColumnMatch[] = [];

  for (const f of spec.fields) {
    const targetNorm = normalizeHeaderName(f.field);
    const targetCompact = compactHeaderName(f.field);
    const aliasNorms = new Set(f.aliases.map((a) => normalizeHeaderName(a)));
    const aliasCompacts = new Set(f.aliases.map((a) => compactHeaderName(a)));

    const matchedHeaders: string[] = [];
    for (const h of headerEntries) {
      const isMatch =
        h.norm === targetNorm ||
        h.compact === targetCompact ||
        aliasNorms.has(h.norm) ||
        aliasCompacts.has(h.compact);
      if (isMatch && !matchedHeaders.includes(h.raw)) {
        matchedHeaders.push(h.raw);
      }
    }

    if (matchedHeaders.length === 1) {
      mapping[f.field] = matchedHeaders[0];
    } else if (matchedHeaders.length > 1) {
      // Do not silently pick one when multiple columns map to the same canonical field
      ambiguousFields.push({
        field: f.field,
        candidates: matchedHeaders,
        message: `Multiple columns (${matchedHeaders.join(', ')}) match "${f.field}". Select which column to use.`,
      });
    }
  }

  return { mapping, ambiguousFields };
}

export function suggestColumnMapping(
  dataType: ImportDataType,
  detectedHeaders: string[],
): Record<string, string> {
  return analyzeColumnMapping(dataType, detectedHeaders).mapping;
}

const FILENAME_HINTS: Record<ImportDataType, string[]> = {
  pods: ['pod', 'pods', 'team', 'teams'],
  employees: ['employee', 'employees', 'staff', 'roster_staff', 'people', 'workforce', 'agents'],
  brands: ['brand', 'brands', 'client', 'clients'],
  processes: ['process', 'processes', 'queue', 'queues'],
  brand_processes: ['brand_process', 'brandprocess', 'brand_processes', 'brandprocesses', 'bp_links', 'brand_link'],
  assignments: ['assignment', 'assignments', 'brand_assignment', 'mapping'],
  working_rules: ['working_rule', 'working_rules', 'workingrule', 'workingrules', 'rule', 'rules', 'calendar'],
  availability: ['availability', 'weekly_off', 'weeklyoff', 'unavailability'],
  leaves: ['leave', 'leaves', 'timeoff', 'pto'],
  holidays: ['holiday', 'holidays'],
};

const SIGNATURE_FIELDS: Record<ImportDataType, string[]> = {
  pods: ['podcode', 'podname', 'podleademployeecode', 'podlead'],
  employees: ['employeecode', 'email', 'workemail', 'podcode', 'joindate', 'joiningdate', 'relievingdate', 'skills'],
  brands: ['brandcode', 'brandname', 'region'],
  processes: ['processcode', 'processname'],
  brand_processes: ['brandcode', 'processcode', 'defaultminstaff'],
  assignments: ['brandprocesscode', 'exclusive', 'shiftstart', 'shiftend', 'effectivefrom', 'role'],
  working_rules: ['rulepreset', 'operatingweekdays', 'minstaff', 'scope'],
  availability: ['fixedweeklyoffs', 'preferredweeklyoffs', 'unavailabledates'],
  leaves: ['leavetype', 'startdate', 'enddate', 'reason'],
  holidays: ['date', 'holidaydate', 'holidayname', 'scope'],
};

export function detectImportDataType(
  fileName: string,
  detectedHeaders: string[],
): { dataType: ImportDataType | null; confidence: DetectionConfidence; reason: string } {
  const baseName = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
  const baseNorm = normalizeHeaderName(baseName);
  const baseCompact = compactHeaderName(baseName);
  const headerCompacts = new Set(detectedHeaders.map((h) => compactHeaderName(h)));

  if (detectedHeaders.length === 0) {
    return { dataType: null, confidence: 'unknown', reason: 'No headers detected' };
  }

  let bestType: ImportDataType | null = null;
  let bestScore = -1;
  let secondScore = -1;
  let bestHeaderRatio = 0;

  for (const dataType of Object.keys(IMPORT_SPECS) as ImportDataType[]) {
    const spec = IMPORT_SPECS[dataType];
    const analysis = analyzeColumnMapping(dataType, detectedHeaders);
    const matchedFields = new Set([
      ...Object.keys(analysis.mapping),
      ...analysis.ambiguousFields.map((a) => a.field),
    ]);

    const requiredFields = spec.fields.filter((f) => f.required);
    const matchedRequired = requiredFields.filter((f) => matchedFields.has(f.field)).length;
    const reqRatio = requiredFields.length > 0 ? matchedRequired / requiredFields.length : 0;

    let score = matchedRequired * 6 + matchedFields.size * 2;
    if (reqRatio === 1) score += 8;

    // Signature disambiguation across overlapping schemas (e.g. pods vs brands vs processes)
    const sigs = SIGNATURE_FIELDS[dataType];
    for (const sig of sigs) {
      if (headerCompacts.has(sig)) score += 5;
    }

    // Penalize cross-entity disqualifiers
    if (dataType === 'pods' && (headerCompacts.has('email') || headerCompacts.has('brandcode') || headerCompacts.has('processcode'))) {
      score -= 10;
    }
    if ((dataType === 'brands' || dataType === 'processes') && (headerCompacts.has('email') || headerCompacts.has('podcode') || headerCompacts.has('leavetype'))) {
      score -= 10;
    }
    if (dataType === 'brand_processes' && (!matchedFields.has('brandCode') || !matchedFields.has('processCode'))) {
      score -= 12;
    }
    if (dataType === 'assignments' && !matchedFields.has('brandProcessCode')) {
      score -= 8;
    }
    if (dataType === 'holidays' && (headerCompacts.has('email') || headerCompacts.has('employeecode') || headerCompacts.has('leavetype'))) {
      score -= 10;
    }
    if (dataType === 'leaves' && !matchedFields.has('leaveType')) {
      score -= 8;
    }

    // Filename keyword tie-breaker (never solely authoritative on its own without matching headers)
    if (matchedFields.size > 0) {
      const hints = FILENAME_HINTS[dataType];
      if (hints.some((kw) => baseNorm === kw || baseCompact === compactHeaderName(kw))) {
        score += 9;
      } else if (hints.some((kw) => baseNorm.includes(kw) || baseCompact.includes(compactHeaderName(kw)))) {
        score += 5;
      }
    }

    if (score > bestScore) {
      secondScore = bestScore;
      bestScore = score;
      bestType = dataType;
      bestHeaderRatio = reqRatio;
    } else if (score > secondScore) {
      secondScore = score;
    }
  }

  if (!bestType || bestScore < 10) {
    return {
      dataType: null,
      confidence: 'unknown',
      reason: 'Column headers did not strongly match any DataStraw entity schema. Please choose the data type manually.',
    };
  }

  const margin = bestScore - Math.max(0, secondScore);
  let confidence: DetectionConfidence = 'low';
  if (bestHeaderRatio === 1 && margin >= 6) {
    confidence = 'high';
  } else if (bestHeaderRatio >= 0.6 && bestScore >= 14) {
    confidence = 'medium';
  }

  return {
    dataType: bestType,
    confidence,
    reason: `Matched ${bestType} (${confidence} confidence, ${Math.round(bestHeaderRatio * 100)}% required columns detected)`,
  };
}
