import { isCivilDate, isWeekend, yearOf, type CivilDate } from './civil-date';

/**
 * national_holiday: hari libur nasional. collective_leave: cuti bersama.
 * Both are set each year by a joint decree (SKB) of three ministers.
 */
export type HolidayKind = 'national_holiday' | 'collective_leave';

export interface HolidayEntry {
  date: CivilDate;
  kind: HolidayKind;
  name: string;
}

/** Where a year's list comes from, so anyone can check it against the decree. */
export interface HolidayYearSource {
  year: number;
  decree: string;
  url: string;
}

export interface HolidayList {
  /** Years the list fully covers. Dates in other years are "unknown", never assumed to be working days. */
  years: readonly HolidayYearSource[];
  entries: readonly HolidayEntry[];
}

/**
 * Whether cuti bersama counts as a non-working day. There is no default: it is
 * a policy each company (or each regulator's definition of "hari kerja") decides.
 */
export const COLLECTIVE_LEAVE_POLICIES = ['non_business_day', 'business_day'] as const;
export type CollectiveLeavePolicy = (typeof COLLECTIVE_LEAVE_POLICIES)[number];

export interface HolidayCalendar {
  readonly coveredYears: ReadonlySet<number>;
  readonly nonBusinessDays: ReadonlyMap<CivilDate, HolidayEntry>;
}

export function createHolidayCalendar(
  list: HolidayList,
  collectiveLeave: CollectiveLeavePolicy,
): HolidayCalendar {
  const coveredYears = new Set(list.years.map((y) => y.year));
  const nonBusinessDays = new Map<CivilDate, HolidayEntry>();
  for (const entry of list.entries) {
    if (!isCivilDate(entry.date)) throw new RangeError(`Invalid holiday date: ${entry.date}`);
    if (!coveredYears.has(yearOf(entry.date))) {
      throw new RangeError(`Holiday ${entry.date} is outside the years the list covers`);
    }
    if (entry.kind === 'collective_leave' && collectiveLeave === 'business_day') continue;
    // A national holiday wins over a cuti bersama entry on the same day.
    const existing = nonBusinessDays.get(entry.date);
    if (!existing || existing.kind === 'collective_leave') nonBusinessDays.set(entry.date, entry);
  }
  return { coveredYears, nonBusinessDays };
}

/**
 * true or false when the calendar knows; 'unknown' for a weekday in a year the
 * calendar does not cover (holidays there are not published yet, so we refuse to guess).
 */
export function isBusinessDay(date: CivilDate, calendar: HolidayCalendar): boolean | 'unknown' {
  if (isWeekend(date)) return false;
  if (!calendar.coveredYears.has(yearOf(date))) return 'unknown';
  return !calendar.nonBusinessDays.has(date);
}
