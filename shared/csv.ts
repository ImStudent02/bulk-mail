export function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface CleanExportRecipientRow {
  email: string;
  name: string;
  variables: Record<string, string>;
}

/**
 * Formats recipient rows into an Excel-friendly RFC-4180 CSV with UTF-8 BOM,
 * keeping `email`, `name`, and original spreadsheet variable columns intact.
 */
export function buildRecipientsCsv(
  columns: string[],
  rows: CleanExportRecipientRow[]
): string {
  const extraCols: string[] = [];
  const seenLower = new Set<string>(['email', 'name']);

  for (const col of columns) {
    const trimmed = col.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (!seenLower.has(lower)) {
      seenLower.add(lower);
      extraCols.push(trimmed);
    }
  }

  for (const row of rows) {
    for (const key of Object.keys(row.variables ?? {})) {
      const trimmed = key.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (!seenLower.has(lower)) {
        seenLower.add(lower);
        extraCols.push(trimmed);
      }
    }
  }

  const headers = ['email', 'name', ...extraCols];
  const lines = rows.map((row) => {
    const vars = row.variables ?? {};
    const cells = [
      row.email,
      row.name || vars.name || vars.Name || '',
      ...extraCols.map((col) => vars[col] ?? ''),
    ];
    return cells.map(escapeCsvCell).join(',');
  });

  return `\uFEFF${[headers.map(escapeCsvCell).join(','), ...lines].join('\r\n')}`;
}
