import { AppError, ImportFileType } from '@datastraw/contracts';
import { parse as parseCsv } from 'csv-parse/sync';
import { stringify as stringifyCsv } from 'csv-stringify/sync';
import ExcelJS from 'exceljs';
import fs from 'fs';
import path from 'path';

export const MAX_IMPORT_ROWS = 5000;

export interface ParsedSpreadsheet {
  fileType: ImportFileType;
  sheetName: string | null;
  availableSheets: string[];
  headers: string[];
  rows: Array<Record<string, string>>;
}

export function verifyFileMagicAndType(filePath: string, originalFileName: string): ImportFileType {
  const ext = path.extname(originalFileName).toLowerCase();
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    if (bytesRead === 0) {
      throw new AppError('VALIDATION_ERROR', 'Uploaded file is empty');
    }

    const isZipMagic =
      bytesRead >= 4 &&
      buf[0] === 0x50 &&
      buf[1] === 0x4b &&
      (buf[2] === 0x03 || buf[2] === 0x05) &&
      (buf[3] === 0x04 || buf[3] === 0x06);

    if (ext === '.xlsx') {
      if (!isZipMagic) {
        throw new AppError(
          'VALIDATION_ERROR',
          'File extension is .xlsx but file contents do not match valid XLSX/ZIP signature',
        );
      }
      return 'xlsx';
    }

    if (ext === '.csv') {
      if (isZipMagic || buf.subarray(0, bytesRead).includes(0x00)) {
        throw new AppError(
          'VALIDATION_ERROR',
          'File extension is .csv but file contains binary/archive content',
        );
      }
      return 'csv';
    }

    throw new AppError('VALIDATION_ERROR', 'Unsupported file type; only .csv and .xlsx are allowed');
  } finally {
    fs.closeSync(fd);
  }
}

export async function parseSpreadsheetFile(
  filePath: string,
  fileType: ImportFileType,
  requestedSheetName?: string,
): Promise<ParsedSpreadsheet> {
  if (fileType === 'csv') {
    const rawContent = fs.readFileSync(filePath, 'utf8');
    if (rawContent.includes('\0')) {
      throw new AppError('VALIDATION_ERROR', 'Malformed CSV file contains NUL bytes');
    }
    let records: string[][];
    try {
      records = parseCsv(rawContent, {
        bom: true,
        relax_column_count: true,
        skip_empty_lines: true,
        trim: false,
      }) as string[][];
    } catch (err) {
      throw new AppError('VALIDATION_ERROR', `Malformed CSV file: ${err instanceof Error ? err.message : 'parse error'}`);
    }

    if (records.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'CSV file contains no header or data rows');
    }

    const headers = records[0].map((h) => String(h ?? '').trim()).filter((h) => h.length > 0);
    if (headers.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'CSV header row is empty');
    }

    const dataRows = records.slice(1);
    if (dataRows.length > MAX_IMPORT_ROWS) {
      throw new AppError('VALIDATION_ERROR', `Import exceeds maximum row limit of ${MAX_IMPORT_ROWS}`);
    }

    const rows: Array<Record<string, string>> = [];
    for (const rowCells of dataRows) {
      const obj: Record<string, string> = {};
      let hasNonEmpty = false;
      for (let i = 0; i < headers.length; i++) {
        const val = rowCells[i] !== undefined && rowCells[i] !== null ? String(rowCells[i]).trim() : '';
        if (val !== '') hasNonEmpty = true;
        obj[headers[i]] = val;
      }
      if (hasNonEmpty) rows.push(obj);
    }

    return {
      fileType: 'csv',
      sheetName: null,
      availableSheets: [],
      headers,
      rows,
    };
  }

  // XLSX safe parsing via ExcelJS
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.readFile(filePath);
  } catch (err) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Malformed or unreadable XLSX file: ${err instanceof Error ? err.message : 'parse error'}`,
    );
  }

  const availableSheets = workbook.worksheets.map((ws) => ws.name);
  if (availableSheets.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'XLSX workbook contains no worksheets');
  }

  const targetWs = requestedSheetName
    ? workbook.getWorksheet(requestedSheetName)
    : workbook.worksheets[0];

  if (!targetWs) {
    throw new AppError('VALIDATION_ERROR', `Worksheet "${requestedSheetName}" not found in XLSX file`);
  }

  if (targetWs.rowCount > MAX_IMPORT_ROWS + 1) {
    throw new AppError('VALIDATION_ERROR', `Worksheet exceeds maximum row limit of ${MAX_IMPORT_ROWS}`);
  }

  const headerRow = targetWs.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const val = extractSafeCellText(cell.value);
    if (val) {
      headers[colNumber - 1] = val;
    }
  });
  const cleanHeaders = headers.filter((h) => typeof h === 'string' && h.length > 0);
  if (cleanHeaders.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'XLSX header row is empty');
  }

  const rows: Array<Record<string, string>> = [];
  for (let r = 2; r <= targetWs.rowCount; r++) {
    const row = targetWs.getRow(r);
    const obj: Record<string, string> = {};
    let hasNonEmpty = false;
    for (let c = 0; c < headers.length; c++) {
      const h = headers[c];
      if (!h) continue;
      const cellVal = extractSafeCellText(row.getCell(c + 1).value);
      if (cellVal !== '') hasNonEmpty = true;
      obj[h] = cellVal;
    }
    if (hasNonEmpty) rows.push(obj);
  }

  return {
    fileType: 'xlsx',
    sheetName: targetWs.name,
    availableSheets,
    headers: cleanHeaders,
    rows,
  };
}

function extractSafeCellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) {
    // Format UTC date safely as YYYY-MM-DD
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof value === 'object') {
    if ('result' in value && value.result !== undefined) {
      // Never execute/trust raw formula string; only read cached safe primitive if present
      return extractSafeCellText(value.result as ExcelJS.CellValue);
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim();
    }
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((t) => t.text).join('').trim();
    }
    if ('formula' in value) {
      return '';
    }
  }
  return String(value).trim();
}

export function sanitizeCsvFormulaCell(value: string): string {
  if (!value) return '';
  const firstChar = value[0];
  if (firstChar === '=' || firstChar === '+' || firstChar === '-' || firstChar === '@' || firstChar === '\t' || firstChar === '\r') {
    return `'${value}`;
  }
  return value;
}

export function buildSafeCsvString(headers: string[], rows: Array<Array<string>>): string {
  const safeRows = rows.map((r) => r.map((cell) => sanitizeCsvFormulaCell(String(cell ?? ''))));
  return stringifyCsv([headers, ...safeRows]);
}
