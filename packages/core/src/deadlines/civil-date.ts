/**
 * Calendar dates ("2026-03-31") with no time of day and no time zone. A due date
 * is a civil date in Asia/Jakarta; arithmetic on it is plain integer math, so the
 * result never depends on the server's time zone.
 */
export type CivilDate = string;

const PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface CivilParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isCivilDate(value: string): value is CivilDate {
  const m = PATTERN.exec(value);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return year >= 1900 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function parseCivilDate(value: string): CivilParts {
  if (!isCivilDate(value)) throw new RangeError(`Not a valid date (YYYY-MM-DD): ${value}`);
  const m = PATTERN.exec(value)!;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

export function formatCivilDate({ year, month, day }: CivilParts): CivilDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function toEpochDay(value: CivilDate): number {
  const { year, month, day } = parseCivilDate(value);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

function fromEpochDay(epochDay: number): CivilDate {
  const d = new Date(epochDay * 86_400_000);
  return formatCivilDate({
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  });
}

export function addDays(value: CivilDate, days: number): CivilDate {
  return fromEpochDay(toEpochDay(value) + days);
}

/** 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(value: CivilDate): number {
  const { year, month, day } = parseCivilDate(value);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function isWeekend(value: CivilDate): boolean {
  const dow = dayOfWeek(value);
  return dow === 0 || dow === 6;
}

/**
 * Adds whole months, keeping the day of month and clamping it to the length of
 * the target month (Jan 31 + 1 month = Feb 28 or 29). Always computed from the
 * original date, so a series never drifts: Jan 31, Feb 28, Mar 31, Apr 30, …
 */
export function addMonthsClamped(value: CivilDate, months: number): CivilDate {
  const { year, month, day } = parseCivilDate(value);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  return formatCivilDate({
    year: targetYear,
    month: targetMonth,
    day: Math.min(day, daysInMonth(targetYear, targetMonth)),
  });
}

export function compareCivilDates(a: CivilDate, b: CivilDate): number {
  return a < b ? -1 : a > b ? 1 : 0; // ISO dates sort as strings
}

export function yearOf(value: CivilDate): number {
  return parseCivilDate(value).year;
}
