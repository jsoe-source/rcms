/**
 * A small RFC 4180 CSV reader for spreadsheet imports (S2.6). Handles quoted
 * fields, doubled quotes, line breaks inside quotes, CRLF, a leading BOM, and
 * comma or semicolon delimiters (Excel in Indonesian locales saves with ";").
 */

export type CsvDelimiter = ',' | ';';

/** Picks the delimiter that appears most in the first line, outside quotes. */
export function detectDelimiter(text: string): CsvDelimiter {
  let commas = 0;
  let semicolons = 0;
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && ch === ',') commas++;
    else if (!quoted && ch === ';') semicolons++;
  }
  return semicolons > commas ? ';' : ',';
}

export class CsvError extends Error {
  constructor(readonly code: 'unclosed_quote') {
    super(`CSV could not be read: ${code}`);
    this.name = 'CsvError';
  }
}

/**
 * Parses CSV text into rows of fields. Rows that are entirely empty are
 * dropped. Each row keeps its line number in the file (1-based, the line it
 * starts on) so problems can point at the spreadsheet row.
 */
export function parseCsv(
  input: string,
  delimiter: CsvDelimiter = detectDelimiter(input.replace(/^\uFEFF/, '')),
): { line: number; fields: string[] }[] {
  const text = input.replace(/^\uFEFF/, '');
  const rows: { line: number; fields: string[] }[] = [];
  let fields: string[] = [];
  let field = '';
  let quoted = false;
  let line = 1;
  let rowStart = 1;
  const endRow = () => {
    fields.push(field);
    if (fields.some((f) => f.trim() !== '')) rows.push({ line: rowStart, fields });
    fields = [];
    field = '';
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) {
      fields.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
      line++;
      rowStart = line;
    } else field += ch;
  }
  if (quoted) throw new CsvError('unclosed_quote');
  if (field !== '' || fields.length) endRow();
  return rows;
}

/** Quotes a value for CSV output when it needs it. */
export function csvField(value: string, delimiter: CsvDelimiter = ','): string {
  return /["\r\n]/.test(value) || value.includes(delimiter)
    ? `"${value.replace(/"/g, '""')}"`
    : value;
}
