import { AppError, ImportFileType } from '@datastraw/contracts';
import { createHash, randomUUID } from 'crypto';
import fs from 'fs';
import JSZip from 'jszip';
import path from 'path';
import { getTempUploadDir } from '../middleware/upload';
import { verifyFileMagicAndType } from './importParser';
import { cleanupTempFile } from './importService';

const MAX_ZIP_ENTRIES = 35;
const MAX_SUPPORTED_FILES = 25;
const MAX_ENTRY_UNCOMPRESSED_BYTES = 10 * 1024 * 1024; // 10 MB per extracted file
const MAX_TOTAL_UNCOMPRESSED_BYTES = 40 * 1024 * 1024; // 40 MB total extracted payload

export interface ExtractedBatchFile {
  originalFileName: string;
  archiveEntryPath: string;
  fileType: ImportFileType;
  fileSize: number;
  tempFilePath: string;
  fileSha256: string;
}

export interface IgnoredArchiveEntry {
  fileName: string;
  reason: string;
}

function isUnsafeArchiveEntryName(entryName: string): boolean {
  if (!entryName || entryName.includes('\0')) return true;
  if (entryName.startsWith('/') || entryName.startsWith('\\')) return true;
  if (/^[a-zA-Z]:/.test(entryName)) return true; // Windows drive prefix
  const normalized = path.posix.normalize(entryName.replace(/\\/g, '/'));
  if (normalized.startsWith('../') || normalized === '..' || normalized.includes('/../')) {
    return true;
  }
  return false;
}

function isZipSignature(filePath: string): boolean {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(8);
    const bytesRead = fs.readSync(fd, buf, 0, 8, 0);
    return (
      bytesRead >= 4 &&
      buf[0] === 0x50 &&
      buf[1] === 0x4b &&
      (buf[2] === 0x03 || buf[2] === 0x05) &&
      (buf[3] === 0x04 || buf[3] === 0x06)
    );
  } finally {
    fs.closeSync(fd);
  }
}

function hasEncryptedLocalFileHeader(zipBytes: Buffer): boolean {
  // Check ZIP local file header general-purpose bit flag bit 0 (encrypted entry)
  let offset = 0;
  while (offset + 30 <= zipBytes.length) {
    const sig = zipBytes.readUInt32LE(offset);
    if (sig === 0x04034b50) {
      const flags = zipBytes.readUInt16LE(offset + 6);
      if ((flags & 0x0001) !== 0) {
        return true;
      }
      const compSize = zipBytes.readUInt32LE(offset + 18);
      const nameLen = zipBytes.readUInt16LE(offset + 26);
      const extraLen = zipBytes.readUInt16LE(offset + 28);
      const step = 30 + nameLen + extraLen + compSize;
      if (step <= 0) break;
      offset += step;
    } else {
      break;
    }
  }
  return false;
}

export async function extractSafeZipBatchFiles(
  zipTempPath: string,
): Promise<{
  files: ExtractedBatchFile[];
  ignoredFiles: IgnoredArchiveEntry[];
}> {
  if (!isZipSignature(zipTempPath)) {
    throw new AppError('VALIDATION_ERROR', 'Uploaded .zip file does not have a valid ZIP signature');
  }

  const zipBuffer = fs.readFileSync(zipTempPath);
  if (hasEncryptedLocalFileHeader(zipBuffer)) {
    throw new AppError('VALIDATION_ERROR', 'Encrypted or password-protected ZIP archives are rejected for security');
  }

  let archive: JSZip;
  try {
    archive = await JSZip.loadAsync(zipBuffer, { checkCRC32: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to read archive';
    if (/encrypt/i.test(msg)) {
      throw new AppError('VALIDATION_ERROR', 'Encrypted or password-protected ZIP archives are rejected');
    }
    throw new AppError('VALIDATION_ERROR', `Malformed ZIP archive: ${msg}`);
  }

  const entryNames = Object.keys(archive.files);
  if (entryNames.length > MAX_ZIP_ENTRIES) {
    throw new AppError(
      'VALIDATION_ERROR',
      `ZIP archive contains ${entryNames.length} entries, exceeding limit of ${MAX_ZIP_ENTRIES}`,
    );
  }

  const extracted: ExtractedBatchFile[] = [];
  const ignoredFiles: IgnoredArchiveEntry[] = [];
  let totalUncompressed = 0;
  const tempDir = getTempUploadDir();

  try {
    for (const entryName of entryNames) {
      const entry = archive.files[entryName];
      if (!entry) continue;

      if (isUnsafeArchiveEntryName(entryName)) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Unsafe archive entry path rejected: "${entryName}"`,
        );
      }

      if (entry.dir) continue;

      const baseName = path.posix.basename(entryName.replace(/\\/g, '/'));
      if (entryName.startsWith('__MACOSX/') || baseName.startsWith('._') || baseName === '.DS_Store') {
        ignoredFiles.push({ fileName: entryName, reason: 'macOS archive metadata ignored' });
        continue;
      }

      // Check POSIX symlink mode in upper 16 bits of unixPermissions if set
      const unixPerms = (entry as unknown as { unixPermissions?: number | null }).unixPermissions;
      if (typeof unixPerms === 'number' && (unixPerms & 0o170000) === 0o120000) {
        throw new AppError('VALIDATION_ERROR', `Symbolic links inside ZIP archives are forbidden (${entryName})`);
      }

      const ext = path.extname(baseName).toLowerCase();
      if (ext !== '.csv' && ext !== '.xlsx') {
        ignoredFiles.push({
          fileName: entryName,
          reason: `Unsupported file format "${ext || '(none)'}" ignored (only .csv and .xlsx are imported)`,
        });
        continue;
      }

      if (extracted.length >= MAX_SUPPORTED_FILES) {
        throw new AppError(
          'VALIDATION_ERROR',
          `ZIP archive contains more than ${MAX_SUPPORTED_FILES} CSV/XLSX files`,
        );
      }

      const fileBuffer = await entry.async('nodebuffer');
      if (fileBuffer.length === 0) {
        ignoredFiles.push({ fileName: entryName, reason: 'Empty file ignored' });
        continue;
      }
      if (fileBuffer.length > MAX_ENTRY_UNCOMPRESSED_BYTES) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Extracted file "${entryName}" exceeds 10 MB per-file limit`,
        );
      }
      totalUncompressed += fileBuffer.length;
      if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Total decompressed archive size exceeds 40 MB limit',
        );
      }

      const tempFilePath = path.join(tempDir, `${randomUUID()}${ext}`);
      fs.writeFileSync(tempFilePath, fileBuffer);

      try {
        const verifiedType = verifyFileMagicAndType(tempFilePath, baseName);
        const fileSha256 = createHash('sha256').update(fileBuffer).digest('hex');
        extracted.push({
          originalFileName: baseName,
          archiveEntryPath: entryName,
          fileType: verifiedType,
          fileSize: fileBuffer.length,
          tempFilePath,
          fileSha256,
        });
      } catch (magicErr) {
        cleanupTempFile(tempFilePath);
        ignoredFiles.push({
          fileName: entryName,
          reason: magicErr instanceof Error ? magicErr.message : 'File signature mismatch',
        });
      }
    }

    if (extracted.length === 0) {
      throw new AppError(
        'VALIDATION_ERROR',
        'No valid .csv or .xlsx data files were found inside the uploaded ZIP archive',
      );
    }

    return { files: extracted, ignoredFiles };
  } catch (err) {
    for (const f of extracted) {
      cleanupTempFile(f.tempFilePath);
    }
    throw err;
  }
}
