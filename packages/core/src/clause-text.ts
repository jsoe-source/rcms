/**
 * Text helpers shared by the clause splitters (S7.2, S7.2c): line cleanup,
 * joining wrapped lines and cutting text that is too long for one clause.
 */

/** The clause table accepts up to this many characters per clause. */
export const MAX_CLAUSE_CHARS = 20_000;
/** Longer articles are cut into parts of at most this size, at line breaks. */
const PART_CHARS = 18_000;

export interface Line {
  text: string;
  page: number;
}

export const NOISE_LINES = [
  /^-\s*\d+\s*-$/, // "- 5 -" page numbers
  /^\d+\s*\/\s*\d+$/, // "5 / 30"
  /^(halaman|page)\s+\d+(\s+(dari|of)\s+\d+)?$/i,
  /^\d{1,3}$/, // a bare page number
];

export function normalizeLine(s: string): string {
  return s
    .normalize('NFC')
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function toLines(pages: readonly string[]): Line[] {
  const lines: Line[] = [];
  pages.forEach((pageText, i) => {
    for (const raw of pageText.replace(/\r\n?/g, '\n').split('\n')) {
      const text = normalizeLine(raw);
      if (!text || NOISE_LINES.some((re) => re.test(text))) continue;
      lines.push({ text, page: i + 1 });
    }
  });
  return lines;
}

/** Joins wrapped lines into running text, keeping list items on their own lines. */
export function joinText(lines: readonly string[]): string {
  let out = '';
  for (const line of lines) {
    if (!out) {
      out = line;
    } else if (/^([a-z]|\d{1,3})[.)]\s/.test(line) || /^\([a-z0-9]{1,3}\)\s/.test(line)) {
      out += `\n${line}`;
    } else if (/[A-Za-z]-$/.test(out) && /^[a-z]/.test(line)) {
      out += line; // "masing-\nmasing" -> "masing-masing"
    } else {
      out += ` ${line}`;
    }
  }
  return out.trim();
}

/** Cuts text longer than a clause may be into parts, at line breaks or spaces. */
export function cutLong(text: string): string[] {
  if (text.length <= MAX_CLAUSE_CHARS) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > PART_CHARS) {
    let at = rest.lastIndexOf('\n', PART_CHARS);
    if (at < PART_CHARS / 2) at = rest.lastIndexOf(' ', PART_CHARS);
    if (at < PART_CHARS / 2) at = PART_CHARS;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}
