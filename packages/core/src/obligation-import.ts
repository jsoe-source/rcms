/**
 * Obligation spreadsheet import (M1, S2.6): which columns a file may have and
 * how each cell is read. Pure and deterministic; resolving names and emails to
 * records happens in the web app against the company's own data.
 */
import { daysInMonth, formatCivilDate, isCivilDate, type CivilDate } from './deadlines/civil-date';
import type { BusinessDayRule, Frequency, RiskRating } from './obligation';

export const IMPORT_MAX_ROWS = 1000;
export const IMPORT_MAX_BYTES = 1_000_000;

/** Columns in template order. Header names are matched loosely (case, spaces, "_", "-"). */
export const IMPORT_COLUMNS = [
  'title',
  'description',
  'legal_entity',
  'department',
  'pic_email',
  'backup_pic_email',
  'frequency',
  'first_due_date',
  'business_day_rule',
  'risk',
  'evidence_required',
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

export const REQUIRED_COLUMNS = ['title', 'frequency', 'risk'] as const satisfies ImportColumn[];

/** Indonesian (and common English) header names accepted for each column. */
const HEADER_ALIASES: Record<ImportColumn, readonly string[]> = {
  title: ['title', 'judul', 'kewajiban', 'obligation', 'name', 'nama'],
  description: ['description', 'deskripsi', 'keterangan', 'uraian'],
  legal_entity: ['legal_entity', 'entity', 'entitas', 'badan_hukum', 'perusahaan', 'company'],
  department: ['department', 'departemen', 'divisi', 'unit'],
  pic_email: ['pic_email', 'pic', 'email_pic', 'pic_e_mail'],
  backup_pic_email: [
    'backup_pic_email',
    'backup_pic',
    'backup',
    'email_pic_cadangan',
    'pic_cadangan',
  ],
  frequency: ['frequency', 'frekuensi', 'periode', 'period'],
  first_due_date: [
    'first_due_date',
    'first_due_on',
    'first_due',
    'due_date',
    'jatuh_tempo',
    'jatuh_tempo_pertama',
    'tanggal_jatuh_tempo',
    'tenggat',
  ],
  business_day_rule: [
    'business_day_rule',
    'aturan_hari_kerja',
    'hari_libur',
    'holiday_rule',
    'if_holiday',
  ],
  risk: ['risk', 'risk_rating', 'risiko', 'tingkat_risiko'],
  evidence_required: ['evidence_required', 'evidence', 'bukti', 'bukti_yang_diperlukan'],
};

const normalizeKey = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[\s\-./()]+/g, '_')
    .replace(/^_+|_+$/g, '');

export type HeaderProblem =
  | { code: 'missing_column'; column: ImportColumn }
  | { code: 'duplicate_column'; column: ImportColumn };

/**
 * Maps header cells to columns. Unknown headers are reported so the person
 * knows they were ignored; a missing required column stops the import.
 */
export function mapHeader(cells: readonly string[]): {
  columns: Partial<Record<ImportColumn, number>>;
  ignored: string[];
  problems: HeaderProblem[];
} {
  const columns: Partial<Record<ImportColumn, number>> = {};
  const ignored: string[] = [];
  const problems: HeaderProblem[] = [];
  cells.forEach((cell, index) => {
    const key = normalizeKey(cell);
    const column = IMPORT_COLUMNS.find((c) => HEADER_ALIASES[c].includes(key));
    if (!column) {
      if (cell.trim()) ignored.push(cell.trim());
      return;
    }
    if (columns[column] !== undefined) problems.push({ code: 'duplicate_column', column });
    else columns[column] = index;
  });
  for (const column of REQUIRED_COLUMNS) {
    if (columns[column] === undefined) problems.push({ code: 'missing_column', column });
  }
  return { columns, ignored, problems };
}

const FREQUENCY_ALIASES: Record<string, Frequency> = {
  once: 'once',
  one_off: 'once',
  one_time: 'once',
  sekali: 'once',
  satu_kali: 'once',
  monthly: 'monthly',
  bulanan: 'monthly',
  quarterly: 'quarterly',
  triwulanan: 'quarterly',
  kuartalan: 'quarterly',
  semiannual: 'semiannual',
  semi_annual: 'semiannual',
  half_yearly: 'semiannual',
  semesteran: 'semiannual',
  enam_bulanan: 'semiannual',
  annual: 'annual',
  yearly: 'annual',
  tahunan: 'annual',
};

const RULE_ALIASES: Record<string, BusinessDayRule> = {
  keep: 'keep',
  none: 'keep',
  no_change: 'keep',
  tetap: 'keep',
  previous: 'previous_business_day',
  previous_business_day: 'previous_business_day',
  before: 'previous_business_day',
  sebelumnya: 'previous_business_day',
  hari_kerja_sebelumnya: 'previous_business_day',
  mundur: 'previous_business_day',
  next: 'next_business_day',
  next_business_day: 'next_business_day',
  after: 'next_business_day',
  berikutnya: 'next_business_day',
  hari_kerja_berikutnya: 'next_business_day',
  maju: 'next_business_day',
};

const RISK_ALIASES: Record<string, RiskRating> = {
  low: 'low',
  rendah: 'low',
  medium: 'medium',
  sedang: 'medium',
  menengah: 'medium',
  high: 'high',
  tinggi: 'high',
  critical: 'critical',
  kritis: 'critical',
  sangat_tinggi: 'critical',
};

const lookup = <T>(table: Record<string, T>, raw: string): T | null =>
  Object.hasOwn(table, normalizeKey(raw)) ? table[normalizeKey(raw)]! : null;

export const parseFrequency = (raw: string) => lookup(FREQUENCY_ALIASES, raw);
export const parseBusinessDayRule = (raw: string) => lookup(RULE_ALIASES, raw);
export const parseRiskRating = (raw: string) => lookup(RISK_ALIASES, raw);

/**
 * Reads a date cell. Accepts ISO (2027-01-31) and the Indonesian day-first
 * form (31/01/2027, 31-01-2027, 31.01.2027). Month-first dates are not
 * accepted: 03/04/2027 is always 3 April. Returns null for anything else,
 * including impossible dates.
 */
export function parseImportDate(raw: string): CivilDate | null {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isCivilDate(s) ? s : null;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (!m) return null;
  const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return formatCivilDate({ year, month, day });
}

export type RowProblem =
  | 'title_required'
  | 'title_too_long'
  | 'description_too_long'
  | 'evidence_too_long'
  | 'frequency_required'
  | 'frequency_invalid'
  | 'date_invalid'
  | 'rule_invalid'
  | 'risk_required'
  | 'risk_invalid'
  | 'email_invalid';

/** A row with its cells read, before names and emails are matched to records. */
export interface ImportRow {
  title: string;
  description: string | null;
  legalEntity: string | null;
  department: string | null;
  picEmail: string | null;
  backupPicEmail: string | null;
  frequency: Frequency | null;
  firstDueOn: CivilDate | null;
  businessDayRule: BusinessDayRule | null;
  riskRating: RiskRating | null;
  evidenceRequired: string | null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function readImportRow(
  fields: readonly string[],
  columns: Partial<Record<ImportColumn, number>>,
): { row: ImportRow; problems: RowProblem[] } {
  const cell = (c: ImportColumn) => {
    const i = columns[c];
    const v = i === undefined ? '' : (fields[i] ?? '').trim();
    return v === '' ? null : v;
  };
  const problems: RowProblem[] = [];
  const title = cell('title') ?? '';
  if (!title) problems.push('title_required');
  if (title.length > 300) problems.push('title_too_long');
  const description = cell('description');
  if (description && description.length > 5000) problems.push('description_too_long');
  const evidenceRequired = cell('evidence_required');
  if (evidenceRequired && evidenceRequired.length > 2000) problems.push('evidence_too_long');

  const rawFrequency = cell('frequency');
  const frequency = rawFrequency ? parseFrequency(rawFrequency) : null;
  if (!rawFrequency) problems.push('frequency_required');
  else if (!frequency) problems.push('frequency_invalid');

  const rawDate = cell('first_due_date');
  const firstDueOn = rawDate ? parseImportDate(rawDate) : null;
  if (rawDate && !firstDueOn) problems.push('date_invalid');

  const rawRule = cell('business_day_rule');
  const businessDayRule = rawRule ? parseBusinessDayRule(rawRule) : null;
  if (rawRule && !businessDayRule) problems.push('rule_invalid');

  const rawRisk = cell('risk');
  const riskRating = rawRisk ? parseRiskRating(rawRisk) : null;
  if (!rawRisk) problems.push('risk_required');
  else if (!riskRating) problems.push('risk_invalid');

  const picEmail = cell('pic_email')?.toLowerCase() ?? null;
  const backupPicEmail = cell('backup_pic_email')?.toLowerCase() ?? null;
  if ([picEmail, backupPicEmail].some((e) => e && !EMAIL.test(e))) problems.push('email_invalid');

  return {
    row: {
      title,
      description,
      legalEntity: cell('legal_entity'),
      department: cell('department'),
      picEmail,
      backupPicEmail,
      frequency,
      firstDueOn,
      businessDayRule,
      riskRating,
      evidenceRequired,
    },
    problems,
  };
}

/** Header and example rows for the downloadable template (placeholders only). */
export const IMPORT_TEMPLATE_ROWS: readonly (readonly string[])[] = [
  IMPORT_COLUMNS,
  [
    'Monthly report to the regulator (placeholder)',
    'Replace with the real obligation',
    '',
    'Finance',
    'pic@example.com',
    '',
    'monthly',
    '2027-01-15',
    'next_business_day',
    'high',
    'Submission receipt',
  ],
  [
    'Annual license renewal (placeholder)',
    '',
    '',
    'Legal',
    'pic@example.com',
    'backup@example.com',
    'annual',
    '31/03/2027',
    'previous_business_day',
    'medium',
    'Renewed license',
  ],
];
