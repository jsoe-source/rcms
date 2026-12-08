import { fromZonedTime, toZonedTime } from 'date-fns-tz';
import type { BusinessDayRule, Frequency } from '../obligation';
import { APP_TIME_ZONE } from '../time-zone';
import {
  addDays,
  addMonthsClamped,
  compareCivilDates,
  formatCivilDate,
  isCivilDate,
  type CivilDate,
} from './civil-date';
import { isBusinessDay, type HolidayCalendar } from './holidays';

/** Months between occurrences; null means a single occurrence. */
const STEP_MONTHS: Record<Frequency, number | null> = {
  once: null,
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  annual: 12,
};

/** How far a due date may move to reach a business day. Longer runs mean bad data. */
const MAX_SHIFT_DAYS = 31;

/** Safety cap on occurrences per call. */
export const MAX_OCCURRENCES = 1000;

export interface DeadlineSpec {
  frequency: Frequency;
  /** The first nominal due date; later ones keep its day of month. */
  firstDueOn: CivilDate;
  businessDayRule: BusinessDayRule;
}

export type Occurrence =
  | {
      /** 0 for the first occurrence. */
      index: number;
      /** The date the schedule gives, before the business-day rule. */
      nominalOn: CivilDate;
      /** The date the obligation is actually due. */
      dueOn: CivilDate;
      /** True when the business-day rule moved the date. */
      adjusted: boolean;
    }
  | {
      index: number;
      nominalOn: CivilDate;
      dueOn: null;
      adjusted: false;
      /** The holiday list does not cover a year this date needs, so the due date is not known yet. */
      problem: 'calendar_missing';
    };

export type AdjustResult =
  { dueOn: CivilDate; adjusted: boolean } | { dueOn: null; problem: 'calendar_missing' };

/** Applies the obligation's business-day rule to one date. */
export function applyBusinessDayRule(
  date: CivilDate,
  rule: BusinessDayRule,
  calendar: HolidayCalendar,
): AdjustResult {
  if (rule === 'keep') return { dueOn: date, adjusted: false };
  const step = rule === 'next_business_day' ? 1 : -1;
  let candidate = date;
  for (let shifted = 0; shifted <= MAX_SHIFT_DAYS; shifted++) {
    const business = isBusinessDay(candidate, calendar);
    if (business === 'unknown') return { dueOn: null, problem: 'calendar_missing' };
    if (business) return { dueOn: candidate, adjusted: shifted > 0 };
    candidate = addDays(candidate, step);
  }
  throw new Error(
    `No business day within ${MAX_SHIFT_DAYS} days of ${date}; check the holiday list`,
  );
}

function assertSpec(spec: DeadlineSpec): void {
  if (!isCivilDate(spec.firstDueOn))
    throw new RangeError(`Invalid first due date: ${spec.firstDueOn}`);
  if (!(spec.frequency in STEP_MONTHS))
    throw new RangeError(`Unknown frequency: ${spec.frequency}`);
}

/** The nominal date of occurrence `index`, computed from the first date so it never drifts. */
export function nominalDate(spec: DeadlineSpec, index: number): CivilDate | null {
  assertSpec(spec);
  if (!Number.isInteger(index) || index < 0)
    throw new RangeError(`Invalid occurrence index: ${index}`);
  const step = STEP_MONTHS[spec.frequency];
  if (step === null) return index === 0 ? spec.firstDueOn : null;
  return addMonthsClamped(spec.firstDueOn, index * step);
}

function occurrenceAt(
  spec: DeadlineSpec,
  index: number,
  nominalOn: CivilDate,
  calendar: HolidayCalendar,
): Occurrence {
  const result = applyBusinessDayRule(nominalOn, spec.businessDayRule, calendar);
  if (result.dueOn === null)
    return { index, nominalOn, dueOn: null, adjusted: false, problem: 'calendar_missing' };
  return { index, nominalOn, dueOn: result.dueOn, adjusted: result.adjusted };
}

/**
 * Occurrences whose due date (or nominal date, when the due date is unknown)
 * falls within [from, to], in order.
 */
export function occurrencesBetween(
  spec: DeadlineSpec,
  range: { from: CivilDate; to: CivilDate },
  calendar: HolidayCalendar,
): Occurrence[] {
  assertSpec(spec);
  if (!isCivilDate(range.from) || !isCivilDate(range.to))
    throw new RangeError('Invalid date range');
  if (compareCivilDates(range.from, range.to) > 0)
    throw new RangeError('Range starts after it ends');

  // A rule can move a date by up to MAX_SHIFT_DAYS, so look slightly past the range.
  const scanFrom = addDays(range.from, -MAX_SHIFT_DAYS - 1);
  const scanTo = addDays(range.to, MAX_SHIFT_DAYS + 1);
  const out: Occurrence[] = [];
  for (let index = 0; ; index++) {
    const nominalOn = nominalDate(spec, index);
    if (nominalOn === null || compareCivilDates(nominalOn, scanTo) > 0) break;
    if (compareCivilDates(nominalOn, scanFrom) < 0) continue;
    const occurrence = occurrenceAt(spec, index, nominalOn, calendar);
    const effective = occurrence.dueOn ?? occurrence.nominalOn;
    if (
      compareCivilDates(effective, range.from) >= 0 &&
      compareCivilDates(effective, range.to) <= 0
    ) {
      out.push(occurrence);
      if (out.length > MAX_OCCURRENCES)
        throw new RangeError('Too many occurrences; narrow the range');
    }
  }
  return out;
}

/**
 * The first occurrence due on or after `today`, or null when the schedule has
 * ended (a one-off obligation already past).
 */
export function nextOccurrence(
  spec: DeadlineSpec,
  today: CivilDate,
  calendar: HolidayCalendar,
): Occurrence | null {
  assertSpec(spec);
  if (!isCivilDate(today)) throw new RangeError(`Invalid date: ${today}`);
  const scanFrom = addDays(today, -MAX_SHIFT_DAYS - 1);
  for (let index = 0; index <= 100_000; index++) {
    const nominalOn = nominalDate(spec, index);
    if (nominalOn === null) return null;
    if (compareCivilDates(nominalOn, scanFrom) < 0) continue;
    const occurrence = occurrenceAt(spec, index, nominalOn, calendar);
    const effective = occurrence.dueOn ?? occurrence.nominalOn;
    if (compareCivilDates(effective, today) >= 0) return occurrence;
  }
  throw new RangeError('No next occurrence found');
}

/** Today's date in Asia/Jakarta for a given instant. */
export function jakartaToday(now: Date): CivilDate {
  const zoned = toZonedTime(now, APP_TIME_ZONE);
  return formatCivilDate({
    year: zoned.getFullYear(),
    month: zoned.getMonth() + 1,
    day: zoned.getDate(),
  });
}

/**
 * The instant a due date ends: 23:59:59.999 in Asia/Jakarta, as a UTC Date.
 * Something due on 2026-03-31 is overdue from 2026-04-01 00:00 WIB.
 */
export function dueDateEndsAt(dueOn: CivilDate): Date {
  if (!isCivilDate(dueOn)) throw new RangeError(`Invalid date: ${dueOn}`);
  return fromZonedTime(`${dueOn}T23:59:59.999`, APP_TIME_ZONE);
}

/** The instant a day starts (00:00 in Asia/Jakarta), as a UTC Date. */
export function jakartaStartOfDay(day: CivilDate): Date {
  if (!isCivilDate(day)) throw new RangeError(`Invalid date: ${day}`);
  return fromZonedTime(`${day}T00:00:00`, APP_TIME_ZONE);
}

/** True once the due date has fully passed in Asia/Jakarta. */
export function isOverdue(dueOn: CivilDate, now: Date): boolean {
  return now.getTime() > dueDateEndsAt(dueOn).getTime();
}
