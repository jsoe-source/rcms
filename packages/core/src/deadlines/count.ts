import { addDays, type CivilDate } from './civil-date';
import { isBusinessDay, type HolidayCalendar, type HolidayEntry } from './holidays';

/** How a letter states a period: "10 hari kerja" or "14 hari". */
export const PERIOD_UNITS = ['working_days', 'calendar_days'] as const;
export type PeriodUnit = (typeof PERIOD_UNITS)[number];

/** Longest period counted, so a misread number cannot produce a far-off date. */
export const MAX_PERIOD_DAYS = 365;

export type CountResult =
  | {
      status: 'ok';
      date: CivilDate;
      /** Holidays and cuti bersama that were skipped (working days only; weekends are not listed). */
      skipped: HolidayEntry[];
    }
  | { status: 'calendar_missing' }
  | { status: 'out_of_range' };

/**
 * Counts a period from a start date the way Indonesian letters usually mean
 * it: day 1 is the day after the start date ("sejak tanggal surat"). Working
 * days skip weekends, national holidays and, when the company counts it so,
 * cuti bersama. A year the calendar does not cover gives `calendar_missing`
 * rather than a guess. A person always confirms the result (S7.5, ADR 0036).
 */
export function countPeriod(
  from: CivilDate,
  count: number,
  unit: PeriodUnit,
  calendar: HolidayCalendar,
): CountResult {
  if (!Number.isInteger(count) || count < 1 || count > MAX_PERIOD_DAYS) {
    return { status: 'out_of_range' };
  }
  if (unit === 'calendar_days') return { status: 'ok', date: addDays(from, count), skipped: [] };
  let date = from;
  let left = count;
  const skipped: HolidayEntry[] = [];
  while (left > 0) {
    date = addDays(date, 1);
    const business = isBusinessDay(date, calendar);
    if (business === 'unknown') return { status: 'calendar_missing' };
    if (business) {
      left--;
      continue;
    }
    const holiday = calendar.nonBusinessDays.get(date);
    if (holiday) skipped.push(holiday);
  }
  return { status: 'ok', date, skipped };
}
