import * as XLSX from 'xlsx';
import { ParsedListPreview, RecipientRow } from '../../shared/types';

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim());
}

/**
 * Cleans common PDF-to-Excel OCR spacing and punctuation issues inside email cells
 * without guessing ambiguous spaces inside local parts (except wrapped newlines / dot spacing).
 */
export function sanitizeOcrEmail(raw: string): string {
  let val = raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim();

  if (!val) return '';

  const angleMatch = val.match(/<([^<>]+@[^<>]+)>/);
  if (angleMatch) {
    val = angleMatch[1].trim();
  }

  val = val.replace(/[,;.]+$/, '').trim();
  if (isValidEmail(val)) return val;

  // Handle cells like "Email: principal@school.com" (requires explicit ':' label so spaces inside local-part are never truncated)
  const labeledMatch = val.match(
    /^[^@\r\n]*:\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})$/
  );
  if (labeledMatch) {
    return labeledMatch[1];
  }

  // Only normalize spacing around @, dots, newlines, and domain when there is a single '@'
  const atParts = val.split('@');
  if (atParts.length === 2) {
    const cleanLocal = atParts[0]
      .replace(/[\r\n]+/g, '')
      .replace(/\s*\.\s*/g, '.')
      .trim();
    const cleanDomain = atParts[1]
      .replace(/\s+/g, '')
      .replace(/[,;.]+$/, '')
      .trim();
    return `${cleanLocal}@${cleanDomain}`;
  }

  return val;
}

function normalizeColumnKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function parsePlainTextList(text: string): {
  columns: string[];
  rows: Record<string, string>[];
} {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { columns: [], rows: [] };
  }

  // Check if looks like CSV/TSV (multiple fields separated by comma, semicolon, or tab)
  const firstLine = lines[0];
  const delimiter = firstLine.includes('\t')
    ? '\t'
    : firstLine.includes(';')
      ? ';'
      : firstLine.includes(',')
        ? ','
        : null;

  if (delimiter) {
    const wb = XLSX.read(text, { type: 'string', FS: delimiter });
    const firstSheet = wb.SheetNames[0];
    if (firstSheet) {
      return sheetToRecords(wb.Sheets[firstSheet]);
    }
  }

  // Single-column / "Name <email>" / raw emails line-by-line
  const records: Record<string, string>[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && /^e[-_ ]?mail$/i.test(line)) {
      continue;
    }
    const angleMatch = line.match(/^(.*?)\s*<([^<>]+@[^<>]+)>$/);
    if (angleMatch) {
      records.push({
        name: angleMatch[1].replace(/^["']|["']$/g, '').trim(),
        email: angleMatch[2].trim(),
      });
    } else {
      records.push({ email: line });
    }
  }

  const hasNames = records.some((r) => Boolean(r.name));
  return {
    columns: hasNames ? ['name', 'email'] : ['email'],
    rows: records,
  };
}

function findHeaderRowIndex(matrix: unknown[][]): {
  headerIdx: number;
  startIdx: number;
} {
  if (matrix.length === 0) {
    return { headerIdx: -1, startIdx: 0 };
  }

  const firstRow = matrix[0].map((c) => String(c ?? '').trim());
  if (firstRow.some((cell) => isValidEmail(cell))) {
    return { headerIdx: -1, startIdx: 0 };
  }

  let bestIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(matrix.length, 10);

  for (let r = 0; r < maxScan; r++) {
    const cells = matrix[r].map((c) => String(c ?? '').trim());
    if (cells.some((cell) => isValidEmail(cell))) {
      // Stop once data rows (containing actual email addresses) begin
      break;
    }

    const nonEmpty = cells.filter(Boolean);
    if (nonEmpty.length === 0) continue;

    let score = nonEmpty.length >= 2 ? nonEmpty.length * 2 : 0;
    for (const cell of nonEmpty) {
      if (/^(e[-_ ]?mail|email_address|mail)$/i.test(cell)) {
        score += 100;
      } else if (/mail/i.test(cell)) {
        score += 40;
      }
      if (
        /^(sr\.?\s*no\.?|s\.?\s*no\.?|no\.?|id|name|school|company|organization|phone|mobile|contact|address|city|district|medium|type|status)$/i.test(
          cell
        )
      ) {
        score += 10;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }

  return { headerIdx: bestIdx, startIdx: bestIdx + 1 };
}

function sheetToRecords(sheet: XLSX.WorkSheet): {
  columns: string[];
  rows: Record<string, string>[];
} {
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (matrix.length === 0) {
    return { columns: [], rows: [] };
  }

  const { headerIdx, startIdx } = findHeaderRowIndex(matrix);
  let headers: string[];

  if (headerIdx === -1) {
    const firstRow = matrix[0].map((c) => String(c ?? '').trim());
    headers = firstRow.map((cell, idx) =>
      isValidEmail(cell) ? 'email' : `col_${idx + 1}`
    );
  } else {
    const headerRow = matrix[headerIdx].map((c) => String(c ?? '').trim());
    const seen = new Set<string>();
    headers = headerRow.map((cell, idx) => {
      const base = cell || `column_${idx + 1}`;
      let candidate = base;
      let suffix = 2;
      while (seen.has(candidate.toLowerCase())) {
        candidate = `${base}_${suffix++}`;
      }
      seen.add(candidate.toLowerCase());
      return candidate;
    });
  }

  const rows: Record<string, string>[] = [];
  for (let r = startIdx; r < matrix.length; r++) {
    const rawRow = matrix[r];
    if (!rawRow || rawRow.every((cell) => String(cell ?? '').trim() === '')) {
      continue;
    }
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = String(rawRow[c] ?? '').trim();
    }
    rows.push(obj);
  }

  return { columns: headers, rows };
}

function detectEmailColumn(
  columns: string[],
  rows: Record<string, string>[]
): string {
  if (columns.length === 0) return '';

  const byHeader = columns.find((col) =>
    /^(e[-_ ]?mail|email_address|mail)$/i.test(col.trim())
  );
  if (byHeader) return byHeader;

  const partialHeader = columns.find((col) => /mail/i.test(col));
  if (partialHeader) return partialHeader;

  // Score columns by valid email ratio in first 25 rows
  let bestCol = columns[0];
  let bestScore = -1;
  const sample = rows.slice(0, 25);
  for (const col of columns) {
    const hits = sample.filter((r) => isValidEmail(r[col] ?? '')).length;
    if (hits > bestScore) {
      bestScore = hits;
      bestCol = col;
    }
  }
  return bestCol;
}

function detectNameColumn(columns: string[], emailColumn: string): string {
  const candidates = columns.filter((c) => c !== emailColumn);
  const exact = candidates.find((c) =>
    /^(full_?name|name|first_?name|contact|recipient)$/i.test(c.trim())
  );
  if (exact) return exact;
  const partial = candidates.find((c) => /name|person|customer/i.test(c));
  return partial ?? '';
}

export interface ParseListOptions {
  buffer?: Buffer;
  rawText?: string;
  filename: string;
  selectedSheet?: string;
  emailColumnOverride?: string;
  nameColumnOverride?: string;
  suppressedEmails?: Set<string>;
}

export interface ParsedListResult {
  preview: ParsedListPreview;
  rows: RecipientRow[];
}

export function parseRecipientListInput(options: ParseListOptions): ParsedListResult {
  const ext = options.filename.split('.').pop()?.toLowerCase() ?? 'txt';
  let sheetNames: string[] = [];
  let selectedSheet = '';
  let columns: string[] = [];
  let rawRecords: Record<string, string>[] = [];

  if (options.rawText !== undefined && options.rawText.trim() !== '') {
    const parsed = parsePlainTextList(options.rawText);
    columns = parsed.columns;
    rawRecords = parsed.rows;
    selectedSheet = 'Pasted Text';
    sheetNames = ['Pasted Text'];
  } else if (options.buffer) {
    if (ext === 'txt') {
      const text = options.buffer.toString('utf8');
      const parsed = parsePlainTextList(text);
      columns = parsed.columns;
      rawRecords = parsed.rows;
      selectedSheet = 'Text File';
      sheetNames = ['Text File'];
    } else {
      const wb = XLSX.read(options.buffer, { type: 'buffer' });
      sheetNames = wb.SheetNames;
      if (sheetNames.length === 0) {
        throw new Error('The uploaded spreadsheet contains no sheets.');
      }
      selectedSheet =
        options.selectedSheet && sheetNames.includes(options.selectedSheet)
          ? options.selectedSheet
          : sheetNames[0];
      const sheet = wb.Sheets[selectedSheet];
      const parsed = sheetToRecords(sheet);
      columns = parsed.columns;
      rawRecords = parsed.rows;
    }
  } else {
    throw new Error('Provide either an uploaded file or pasted email text.');
  }

  const emailCol =
    options.emailColumnOverride && columns.includes(options.emailColumnOverride)
      ? options.emailColumnOverride
      : detectEmailColumn(columns, rawRecords);

  const nameCol =
    options.nameColumnOverride !== undefined &&
    (options.nameColumnOverride === '' || columns.includes(options.nameColumnOverride))
      ? options.nameColumnOverride
      : detectNameColumn(columns, emailCol);

  const seenEmails = new Set<string>();
  const rows: RecipientRow[] = [];
  let duplicateCount = 0;
  let suppressedCount = 0;
  let validCount = 0;

  for (const record of rawRecords) {
    const rawEmail = sanitizeOcrEmail(record[emailCol] ?? '');
    if (!rawEmail) continue;

    const normalizedEmail = rawEmail.toLowerCase();
    if (seenEmails.has(normalizedEmail)) {
      duplicateCount++;
      continue;
    }
    seenEmails.add(normalizedEmail);

    const valid = isValidEmail(normalizedEmail);
    const suppressed = options.suppressedEmails?.has(normalizedEmail) ?? false;
    if (valid) validCount++;
    if (suppressed) suppressedCount++;

    const variables: Record<string, string> = {};
    for (const col of columns) {
      const val = record[col] ?? '';
      variables[col] = val;
      const snake = normalizeColumnKey(col);
      if (snake && !(snake in variables)) {
        variables[snake] = val;
      }
    }

    const derivedName = nameCol
      ? (record[nameCol] ?? '').trim()
      : (variables.name ?? variables.first_name ?? '');
    if (derivedName && !variables.name) {
      variables.name = derivedName;
    }
    if (!variables.email) {
      variables.email = normalizedEmail;
    }

    rows.push({
      email: normalizedEmail,
      name: derivedName,
      variables,
      isValid: valid,
      isSuppressed: suppressed,
    });
  }

  return {
    rows,
    preview: {
      filename: options.filename,
      sheetNames,
      selectedSheet,
      columns,
      detectedEmailColumn: emailCol,
      detectedNameColumn: nameCol,
      totalRows: rows.length,
      validCount,
      duplicateCount,
      suppressedCount,
      sampleRows: rows.slice(0, 15),
    },
  };
}
