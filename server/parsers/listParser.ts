import * as XLSX from 'xlsx';
import { ParsedListPreview, RecipientRow } from '../../shared/types';

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

const DOMAIN_TYPO_SUGGESTIONS: Record<string, string> = {
  'gmil.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gamail.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gmial.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmail.con': 'gmail.com',
  'gmail.cmo': 'gmail.com',
  'yaahoo.com': 'yahoo.com',
  'yaho.com': 'yahoo.com',
  'yhaoo.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'hotmil.com': 'hotmail.com',
  'hotmal.com': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'rediffmal.com': 'rediffmail.com',
  'redifmail.com': 'rediffmail.com',
};

/**
 * Decodes common HTML entity leaks (&nbsp, &Amp, &Quot) from scraped/PDF spreadsheets
 * without altering normal words.
 */
function decodeHtmlEntityArtifacts(raw: string): string {
  return raw
    .replace(/&nbsp;?/gi, ' ')
    .replace(/&#(?:160|32);?/g, ' ')
    .replace(/&amp;?(?=[^a-z]|$)/gi, ' & ')
    .replace(/&quot;?/gi, ' ')
    .replace(/&apos;?/gi, "'")
    .replace(/&#34;?/g, ' ')
    .replace(/&#39;?/g, "'");
}

/**
 * Validates email syntax strictly against deliverability rules:
 * no leading/trailing/consecutive dots, valid local length, and RFC-valid DNS domain labels.
 */
export function isValidEmail(email: string): boolean {
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254 || !EMAIL_REGEX.test(trimmed)) {
    return false;
  }

  const atIndex = trimmed.indexOf('@');
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (local.length === 0 || local.length > 64 || domain.length > 253) {
    return false;
  }
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return false;
  }

  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (
      label.length === 0 ||
      label.length > 63 ||
      label.startsWith('-') ||
      label.endsWith('-')
    ) {
      return false;
    }
  }

  const tld = labels[labels.length - 1];
  return /^[a-zA-Z]{2,24}$/.test(tld);
}

/**
 * Detects likely domain misspellings on otherwise valid addresses without altering data silently.
 */
export function detectEmailQualityIssue(
  email: string
): { qualityWarning: string; suggestedEmail?: string } | null {
  const normalized = email.trim().toLowerCase();
  if (!isValidEmail(normalized)) return null;

  const atIndex = normalized.indexOf('@');
  const local = normalized.slice(0, atIndex);
  const domain = normalized.slice(atIndex + 1);

  const correctedDomain = DOMAIN_TYPO_SUGGESTIONS[domain];
  if (correctedDomain) {
    return {
      qualityWarning: `Possible typo: @${domain} -> @${correctedDomain}`,
      suggestedEmail: `${local}@${correctedDomain}`,
    };
  }

  if (domain.endsWith('.con') || domain.endsWith('.cmo')) {
    const fixed = `${local}@${domain.slice(0, -3)}com`;
    return {
      qualityWarning: `Possible .com typo -> ${fixed}`,
      suggestedEmail: fixed,
    };
  }

  if (domain === 'nfsu.ac') {
    return {
      qualityWarning: 'Incomplete academic domain (.ac vs .ac.in)',
    };
  }

  if (local.startsWith('www.')) {
    return {
      qualityWarning: 'Local part starts with "www." — verify before sending',
    };
  }

  return null;
}

/**
 * Cleans wrapped newlines, HTML entity leaks (&Amp, &Nbsp, &Quot), and stray edge punctuation
 * in recipient/organization display names while preserving authentic casing and acronyms.
 */
export function cleanDisplayName(raw: string): string {
  if (!raw) return '';
  let val = decodeHtmlEntityArtifacts(
    raw.replace(/[\u200B-\u200D\uFEFF\uFFFD]/g, '').replace(/\u00A0/g, ' ')
  );
  val = val
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim()
    .replace(/[,;&]+$/g, '')
    .trim();
  return val;
}

/**
 * Strips phone numbers glued directly onto the start of an email local-part
 * inside combined contact cells (e.g. "9427177118info@gacc.org.in" -> "info@gacc.org.in").
 */
function stripGluedPhonePrefix(email: string): string {
  const atIndex = email.indexOf('@');
  if (atIndex === -1) return email;
  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);
  const cleanedLocal = local.replace(
    /^(?:(?:\+?91)?[6-9]\d{9}|0\d{2,4}-?\d{6,8})([a-zA-Z][a-zA-Z0-9._%+-]*)$/,
    '$1'
  );
  return `${cleanedLocal}@${domain}`;
}

/**
 * Extracts and normalizes an embedded email address from combined address/contact text
 * (e.g. "Govt. arts college ... 382130 9898284478 gacmandal@gmail.com"
 * or "EllisBridge,Ahmedabad 9427177118info@gacc.org.in").
 * Returns '' if no valid email is found.
 */
export function extractEmbeddedEmail(raw: string): string {
  const normalized = decodeHtmlEntityArtifacts(
    raw.replace(/[\u200B-\u200D\uFEFF\uFFFD]/g, '').replace(/\u00A0/g, ' ')
  )
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/^mailto:\s*/i, '')
    .trim();
  if (!normalized) return '';

  const direct = sanitizeOcrEmail(normalized);
  if (isValidEmail(direct)) {
    return stripGluedPhonePrefix(direct);
  }

  const tokenMatches = normalized.match(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
  );
  if (tokenMatches) {
    for (const token of tokenMatches) {
      const cleaned = stripGluedPhonePrefix(token.replace(/[,;.]+$/, '').trim());
      if (isValidEmail(cleaned)) {
        return cleaned;
      }
    }
  }

  // Fallback for OCR spaces around '@' or inside domain (e.g. "gacmandal@gm ail.com")
  const spacedMatch = normalized.match(
    /([a-zA-Z0-9._%+-]+)\s*@\s*([a-zA-Z0-9-]{1,30}(?:\s*[.-]\s*[a-zA-Z0-9-]+|\s+[a-zA-Z0-9-]+){0,3}\.[a-zA-Z]{2,6})/
  );
  if (spacedMatch) {
    const cleanDomain = spacedMatch[2].replace(/\s+/g, '').replace(/[,;.]+$/, '');
    const candidate = stripGluedPhonePrefix(`${spacedMatch[1]}@${cleanDomain}`);
    if (isValidEmail(candidate)) {
      return candidate;
    }
  }

  return '';
}

/**
 * Cleans common PDF-to-Excel OCR spacing and punctuation issues inside email cells
 * without guessing ambiguous spaces inside local parts (except wrapped newlines / dot spacing).
 */
export function sanitizeOcrEmail(raw: string): string {
  let val = raw
    .replace(/[\u200B-\u200D\uFEFF\uFFFD]/g, '')
    .replace(/\u00A0/g, ' ')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim()
    .replace(/^mailto:\s*/i, '')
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
  if (firstRow.some((cell) => cell.includes('@') || /^mailto:/i.test(cell))) {
    return { headerIdx: -1, startIdx: 0 };
  }

  let bestIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(matrix.length, 10);

  for (let r = 0; r < maxScan; r++) {
    const cells = matrix[r].map((c) => String(c ?? '').trim());
    if (cells.some((cell) => cell.includes('@') || /^mailto:/i.test(cell))) {
      // Stop once data rows (containing email addresses or combined contact cells) begin
      break;
    }

    const nonEmpty = cells.filter(Boolean);
    if (nonEmpty.length === 0) continue;

    let score = nonEmpty.length >= 2 ? nonEmpty.length * 2 : 0;
    for (const cell of nonEmpty) {
      if (/^(e[-_ ]?mail|email_address|mail)$/i.test(cell)) {
        score += 100;
      } else if (cell.length <= 32 && /mail/i.test(cell)) {
        score += 40;
      }
      if (
        /^(sr\.?\s*no\.?|s\.?\s*no\.?|no\.?|id|name|school|institution|college|university|company|organization|phone|mobile|contact|address|address\s*&\s*contact|city|district|medium|type|aishe\s*code|status)$/i.test(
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
      isValidEmail(sanitizeOcrEmail(cell)) ? 'email' : `col_${idx + 1}`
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

  // Score columns by standalone valid emails first, then embedded emails inside combined contact fields
  let bestCol = columns[0];
  let bestScore = 0;
  const sample = rows.slice(0, 25);
  for (const col of columns) {
    let score = 0;
    for (const r of sample) {
      const val = r[col] ?? '';
      if (!val.trim()) continue;
      if (isValidEmail(sanitizeOcrEmail(val))) {
        score += 10;
      } else if (extractEmbeddedEmail(val)) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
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
  if (partial) return partial;
  const org = candidates.find((c) =>
    /institution|college|school|organization|company|university/i.test(c)
  );
  return org ?? '';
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
  let warningCount = 0;

  const isStrictEmailCol = /mail/i.test(emailCol);
  const lastNameCol =
    nameCol && /^first[-_ ]?name$/i.test(nameCol.trim())
      ? columns.find(
          (c) =>
            c !== emailCol &&
            c !== nameCol &&
            /^(last[-_ ]?name|surname|family[-_ ]?name)$/i.test(c.trim())
        )
      : undefined;

  for (const record of rawRecords) {
    const cellValue = record[emailCol] ?? '';
    let rawEmail = isStrictEmailCol
      ? sanitizeOcrEmail(cellValue)
      : extractEmbeddedEmail(cellValue);

    if (!isStrictEmailCol && !rawEmail && cellValue.trim()) {
      // Isolate broken '@' token (e.g. "www.@bapugkv.ac.in") for easier manual fix instead of dumping full address paragraph
      const atTokenMatch = decodeHtmlEntityArtifacts(cellValue)
        .replace(/[\r\n\t]+/g, ' ')
        .match(/\S*@\S*/);
      rawEmail = atTokenMatch ? atTokenMatch[0].replace(/[,;.]+$/, '') : sanitizeOcrEmail(cellValue);
    }
    if (!rawEmail) continue;

    const normalizedEmail = rawEmail.toLowerCase();
    if (seenEmails.has(normalizedEmail)) {
      duplicateCount++;
      continue;
    }
    seenEmails.add(normalizedEmail);

    const valid = isValidEmail(normalizedEmail);
    const suppressed = options.suppressedEmails?.has(normalizedEmail) ?? false;
    const qualityIssue = valid ? detectEmailQualityIssue(normalizedEmail) : null;
    if (valid) validCount++;
    if (suppressed) suppressedCount++;
    if (qualityIssue) warningCount++;

    const variables: Record<string, string> = {};
    for (const col of columns) {
      const val = record[col] ?? '';
      variables[col] = val;
      const snake = normalizeColumnKey(col);
      if (snake && !(snake in variables)) {
        variables[snake] = val;
      }
    }

    const rawName = nameCol
      ? lastNameCol
        ? `${record[nameCol] ?? ''} ${record[lastNameCol] ?? ''}`
        : (record[nameCol] ?? '')
      : (variables.name ?? variables.first_name ?? '');
    const derivedName = cleanDisplayName(rawName);
    if (derivedName) {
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
      ...(qualityIssue
        ? {
            qualityWarning: qualityIssue.qualityWarning,
            suggestedEmail: qualityIssue.suggestedEmail,
          }
        : {}),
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
      warningCount,
      sampleRows: rows.slice(0, 15),
    },
  };
}
