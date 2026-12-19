/**
 * Overdue and upcoming reports (M8, S6.2, ADR 0042). Pure helpers for the
 * report rows and their CSV export; dates are civil dates in Asia/Jakarta.
 */
import { addDays, type CivilDate } from './deadlines';
import { parseCivilDate } from './deadlines/civil-date';

export const REPORT_KINDS = ['overdue', 'upcoming'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/** How far ahead the upcoming report looks. */
export const UPCOMING_WINDOWS = [7, 30, 90] as const;
export type UpcomingWindow = (typeof UPCOMING_WINDOWS)[number];

export function isReportKind(v: unknown): v is ReportKind {
  return typeof v === 'string' && (REPORT_KINDS as readonly string[]).includes(v);
}

export function parseUpcomingWindow(v: string | undefined): UpcomingWindow {
  const n = Number(v);
  return (UPCOMING_WINDOWS as readonly number[]).includes(n) ? (n as UpcomingWindow) : 30;
}

/** The due-date range a report covers, inclusive. Overdue: everything before today. */
export function reportRange(
  kind: ReportKind,
  today: CivilDate,
  window: UpcomingWindow,
): { from: CivilDate | null; to: CivilDate } {
  return kind === 'overdue'
    ? { from: null, to: addDays(today, -1) }
    : { from: today, to: addDays(today, window) };
}

const dayNumber = (d: CivilDate) => {
  const { year, month, day } = parseCivilDate(d);
  return Date.UTC(year, month - 1, day) / 86_400_000;
};

/** Whole days from `today` to `dueOn`: negative when overdue, 0 when due today. */
export function daysUntil(dueOn: CivilDate, today: CivilDate): number {
  return dayNumber(dueOn) - dayNumber(today);
}

export interface ReportGroup {
  /** null for deadlines whose obligation has no department. */
  departmentId: string | null;
  departmentName: string | null;
  count: number;
  highRisk: number;
}

/** Counts per department, largest first, then by name; "no department" last. */
export function groupByDepartment(
  rows: readonly {
    departmentId: string | null;
    departmentName: string | null;
    riskRating: string;
  }[],
): ReportGroup[] {
  const groups = new Map<string, ReportGroup>();
  for (const r of rows) {
    const key = r.departmentId ?? '';
    const g = groups.get(key) ?? {
      departmentId: r.departmentId,
      departmentName: r.departmentName,
      count: 0,
      highRisk: 0,
    };
    g.count++;
    if (r.riskRating === 'high' || r.riskRating === 'critical') g.highRisk++;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => {
    if ((a.departmentId === null) !== (b.departmentId === null)) return a.departmentId ? -1 : 1;
    return b.count - a.count || (a.departmentName ?? '').localeCompare(b.departmentName ?? '');
  });
}

/**
 * One CSV cell. Quotes when needed, and neutralizes text a spreadsheet would
 * run as a formula (=, +, -, @, tab, carriage return at the start).
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A CSV file: a byte-order mark so Excel reads UTF-8, CRLF line ends (RFC 4180). */
export function toCsv(rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
