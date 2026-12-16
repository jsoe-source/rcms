/**
 * Company letters (S8.1, ADR 0037): numbering, dates and the layout of an
 * outgoing letter, filled by code from the company's template. AI only ever
 * drafts a body (S8.2); everything here is deterministic.
 */
import { type CivilDate, isCivilDate } from './deadlines';

export const LETTER_LANGUAGES = ['id', 'en'] as const;
export type LetterLanguage = (typeof LETTER_LANGUAGES)[number];

export function isLetterLanguage(value: unknown): value is LetterLanguage {
  return typeof value === 'string' && (LETTER_LANGUAGES as readonly string[]).includes(value);
}

const MONTHS: Record<LetterLanguage, readonly string[]> = {
  id: [
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember',
  ],
  en: [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ],
};

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

/** "16 Desember 2026" or "16 December 2026". */
export function formatLetterDate(date: CivilDate, language: LetterLanguage): string {
  if (!isCivilDate(date)) throw new RangeError(`Invalid date: ${date}`);
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return `${d} ${MONTHS[language][m - 1]} ${y}`;
}

/** The month as a Roman numeral, as Indonesian letter numbers often use (XII for December). */
export function romanMonth(date: CivilDate): string {
  return ROMAN[Number(date.slice(5, 7)) - 1]!;
}

/** Tokens a number format may use. `{seq}` (or `{seq:N}`, zero-padded to N digits) is required. */
export const LETTER_NUMBER_TOKENS = ['seq', 'year', 'yy', 'month', 'month_roman'] as const;
export const MAX_NUMBER_FORMAT_LENGTH = 100;

export type NumberFormatProblem = 'empty' | 'too_long' | 'no_seq' | 'unknown_token' | 'bad_padding';

const TOKEN = /\{([a-z_]+)(?::(\d+))?\}/g;

/** Checks a number format such as `{seq:3}/COMP/{month_roman}/{year}`. Null when valid. */
export function numberFormatProblem(format: string): NumberFormatProblem | null {
  const f = format.trim();
  if (!f) return 'empty';
  if (f.length > MAX_NUMBER_FORMAT_LENGTH) return 'too_long';
  let hasSeq = false;
  for (const m of f.matchAll(TOKEN)) {
    const [, name, pad] = m;
    if (!(LETTER_NUMBER_TOKENS as readonly string[]).includes(name!)) return 'unknown_token';
    if (pad !== undefined) {
      if (name !== 'seq') return 'unknown_token';
      const n = Number(pad);
      if (n < 1 || n > 6) return 'bad_padding';
    }
    if (name === 'seq') hasSeq = true;
  }
  // A stray brace means a token was mistyped.
  if (/[{}]/.test(f.replace(TOKEN, ''))) return 'unknown_token';
  return hasSeq ? null : 'no_seq';
}

/**
 * Fills a number format: `{seq:3}/COMP/{month_roman}/{year}` with sequence 7
 * on 16 Dec 2026 gives `007/COMP/XII/2026`. Throws on an invalid format.
 */
export function formatLetterNumber(format: string, seq: number, date: CivilDate): string {
  const problem = numberFormatProblem(format);
  if (problem) throw new RangeError(`Invalid letter number format: ${problem}`);
  if (!Number.isInteger(seq) || seq < 1)
    throw new RangeError('Sequence must be a positive integer');
  if (!isCivilDate(date)) throw new RangeError(`Invalid date: ${date}`);
  return format.trim().replace(TOKEN, (_, name: string, pad?: string) => {
    switch (name) {
      case 'seq':
        return pad ? String(seq).padStart(Number(pad), '0') : String(seq);
      case 'year':
        return date.slice(0, 4);
      case 'yy':
        return date.slice(2, 4);
      case 'month':
        return date.slice(5, 7);
      default:
        return romanMonth(date);
    }
  });
}

/** Words printed on the letter itself, in the letter's language (not UI text). */
export const LETTER_WORDS: Record<
  LetterLanguage,
  {
    number: string;
    attachment: string;
    subject: string;
    to: string;
    cc: string;
    closing: string;
    salutation: string;
  }
> = {
  id: {
    number: 'Nomor',
    attachment: 'Lampiran',
    subject: 'Perihal',
    to: 'Kepada Yth.',
    cc: 'Tembusan',
    closing: 'Hormat kami,',
    salutation: 'Dengan hormat,',
  },
  en: {
    number: 'Number',
    attachment: 'Attachment',
    subject: 'Subject',
    to: 'To',
    cc: 'Cc',
    closing: 'Yours faithfully,',
    salutation: 'Dear Sir or Madam,',
  },
};

export interface LetterTemplateFields {
  language: LetterLanguage;
  letterheadName: string;
  /** Address and contact lines under the name, one per line. */
  letterheadLines: string | null;
  /** Where the letter is signed, such as Jakarta. */
  place: string;
  numberFormat: string;
  signatoryName: string | null;
  signatoryTitle: string | null;
  /** Closing words; the language's usual closing when empty. */
  closing: string | null;
}

export interface LetterContent {
  date: CivilDate;
  /** The letter number; null until it is numbered (shown as a placeholder). */
  number: string | null;
  attachment: string | null;
  subject: string;
  addressee: string[];
  /** Body paragraphs. */
  body: string[];
  cc: string[];
  signatoryName?: string | null;
  signatoryTitle?: string | null;
}

export interface LetterLayout {
  language: LetterLanguage;
  letterhead: { name: string; lines: string[] };
  placeAndDate: string;
  fields: { label: string; value: string }[];
  toLabel: string;
  addressee: string[];
  salutation: string;
  body: string[];
  closing: string;
  signatory: { name: string; title: string };
  cc: { label: string; lines: string[] } | null;
}

const lines = (s: string | null | undefined) =>
  (s ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/** Placeholder text for anything a person still has to fill in. */
export const LETTER_PLACEHOLDER = (what: string) => `[${what}]`;

/**
 * Lays out a letter from a template and its content. Missing pieces (number,
 * signatory) become visible placeholders, never invented values.
 */
export function buildLetter(template: LetterTemplateFields, content: LetterContent): LetterLayout {
  const w = LETTER_WORDS[template.language];
  const fields = [{ label: w.number, value: content.number ?? LETTER_PLACEHOLDER(w.number) }];
  if (content.attachment) fields.push({ label: w.attachment, value: content.attachment });
  fields.push({ label: w.subject, value: content.subject });
  const signatoryName = content.signatoryName ?? template.signatoryName;
  const signatoryTitle = content.signatoryTitle ?? template.signatoryTitle;
  return {
    language: template.language,
    letterhead: { name: template.letterheadName.trim(), lines: lines(template.letterheadLines) },
    placeAndDate: `${template.place.trim()}, ${formatLetterDate(content.date, template.language)}`,
    fields,
    toLabel: w.to,
    addressee: content.addressee.map((l) => l.trim()).filter(Boolean),
    salutation: w.salutation,
    body: content.body.map((p) => p.trim()).filter(Boolean),
    closing: template.closing?.trim() || w.closing,
    signatory: {
      name:
        signatoryName?.trim() || LETTER_PLACEHOLDER(template.language === 'id' ? 'Nama' : 'Name'),
      title:
        signatoryTitle?.trim() ||
        LETTER_PLACEHOLDER(template.language === 'id' ? 'Jabatan' : 'Title'),
    },
    cc: content.cc.length ? { label: w.cc, lines: content.cc } : null,
  };
}

// ------------------------------------------------ outgoing letters (S8.2)

/** A draft letter (`draft`) can be edited; a final one is numbered and locked. */
export const LETTER_STATUSES = ['draft', 'final'] as const;
export type LetterStatus = (typeof LETTER_STATUSES)[number];

/** Splits a typed body into paragraphs at blank lines; line breaks inside a paragraph stay. */
export function bodyParagraphs(body: string): string[] {
  return body
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** Joins paragraphs back into the stored body text. */
export const joinParagraphs = (paragraphs: readonly string[]) =>
  paragraphs
    .map((p) => p.trim())
    .filter(Boolean)
    .join('\n\n');

const PLACEHOLDER = /\[[^[\]\n]{1,200}\]/g;

/** Every `[placeholder]` still in the text, in order, without repeats. */
export function findPlaceholders(text: string): string[] {
  return [...new Set(text.match(PLACEHOLDER) ?? [])];
}

/** Splits text into plain parts and placeholders, for highlighting. */
export function placeholderParts(text: string): { text: string; placeholder: boolean }[] {
  const parts: { text: string; placeholder: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), placeholder: false });
    parts.push({ text: m[0], placeholder: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), placeholder: false });
  return parts;
}

export type FinalizeProblem = 'empty_body' | 'placeholders';

/**
 * Whether a laid-out letter may be marked final: it needs a body and no
 * `[placeholder]` anywhere a reader would see it (the number excepted, since
 * finalizing fills it).
 */
export function finalizeProblems(layout: LetterLayout): {
  problem: FinalizeProblem | null;
  placeholders: string[];
} {
  if (!layout.body.length) return { problem: 'empty_body', placeholders: [] };
  const texts = [
    layout.letterhead.name,
    ...layout.letterhead.lines,
    ...layout.fields.slice(1).map((f) => f.value),
    ...layout.addressee,
    ...layout.body,
    layout.closing,
    layout.signatory.name,
    layout.signatory.title,
    ...(layout.cc?.lines ?? []),
  ];
  const placeholders = [...new Set(texts.flatMap(findPlaceholders))];
  return { problem: placeholders.length ? 'placeholders' : null, placeholders };
}

/** Lines of a multi-line field, trimmed, without empty ones. */
export const textLines = (s: string | null | undefined) => lines(s);

// ------------------------------------------------ cover notes (S8.3)

const ID_ONES = [
  'nol',
  'satu',
  'dua',
  'tiga',
  'empat',
  'lima',
  'enam',
  'tujuh',
  'delapan',
  'sembilan',
  'sepuluh',
  'sebelas',
];
const EN_ONES = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const EN_TENS = [
  '',
  '',
  'twenty',
  'thirty',
  'forty',
  'fifty',
  'sixty',
  'seventy',
  'eighty',
  'ninety',
];

/** A whole number from 0 to 99 in words, as letters write counts: "3 (tiga)". */
export function numberInWords(n: number, language: LetterLanguage): string {
  if (!Number.isInteger(n) || n < 0 || n > 99) throw new RangeError(`Out of range: ${n}`);
  if (language === 'id') {
    if (n < 12) return ID_ONES[n]!;
    if (n < 20) return `${ID_ONES[n - 10]} belas`;
    const tens = Math.floor(n / 10);
    const rest = n % 10;
    return `${ID_ONES[tens]} puluh${rest ? ` ${ID_ONES[rest]}` : ''}`;
  }
  if (n < 20) return EN_ONES[n]!;
  const rest = n % 10;
  return `${EN_TENS[Math.floor(n / 10)]}${rest ? `-${EN_ONES[rest]}` : ''}`;
}

/** The attachment line for a number of files: "3 (tiga) berkas", "1 (one) file". */
export function attachmentLine(count: number, language: LetterLanguage): string {
  const words = count <= 99 ? ` (${numberInWords(count, language)})` : '';
  if (language === 'id') return `${count}${words} berkas`;
  return `${count}${words} ${count === 1 ? 'file' : 'files'}`;
}

/**
 * The body of a cover note, written by code from the required items:
 * an opening, the numbered list, and a closing sentence. Items not yet
 * ready stay in the list; a person removes them or waits.
 */
export function coverNoteBody(
  language: LetterLanguage,
  input: { obligationTitle: string; dueOn: CivilDate | null; items: readonly string[] },
): string {
  const id = language === 'id';
  const due = input.dueOn ? formatLetterDate(input.dueOn, language) : null;
  const opening = id
    ? `Dalam rangka memenuhi kewajiban ${input.obligationTitle}${due ? ` dengan batas waktu ${due}` : ''}, bersama ini kami sampaikan dokumen sebagai berikut:`
    : `In fulfillment of our obligation "${input.obligationTitle}"${due ? ` due on ${due}` : ''}, we enclose the following documents:`;
  const list = input.items.length
    ? input.items.map((item, i) => `${i + 1}. ${item.trim()}`).join('\n')
    : id
      ? '[Daftar dokumen yang disampaikan]'
      : '[List of documents enclosed]';
  const closing = id
    ? 'Demikian kami sampaikan. Atas perhatian Bapak/Ibu, kami ucapkan terima kasih.'
    : 'Thank you for your attention.';
  return joinParagraphs([`${opening}\n${list}`, closing]);
}
