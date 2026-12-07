# ADR 0007: Deadline engine with month anchors and a sourced Indonesian holiday list

- Status: accepted (7 December 2026, task S2.3)

## Decision

- **Due dates are calendar dates in Asia/Jakarta.** The engine (`packages/core/src/deadlines`) works on `YYYY-MM-DD` strings using integer day arithmetic, so the result never depends on the server's time zone. Tests run under other `TZ` values to prove this. A due date ends at 23:59:59.999 WIB (`dueDateEndsAt`); an item is overdue from 00:00 WIB the next day. `jakartaToday(now)` gives the current Jakarta date. Both use date-fns-tz.
- **Recurrence is our own month stepping, not RRULE.** Occurrence *n* is the first due date plus `n × step` months (monthly 1, quarterly 3, semiannual 6, annual 12). The day of month is kept and clamped to shorter months, and it is always computed from the first date, so Jan 31 gives Feb 28, Mar 31, Apr 30 without drifting. RRULE's `BYMONTHDAY=31` would skip short months, which is wrong for compliance deadlines. The five frequencies from S2.2 do not need RRULE's generality.
- **The business-day rule runs after recurrence.** `keep` leaves the date as is. `previous_business_day` and `next_business_day` step one day at a time past Saturdays, Sundays and holidays. The result records both the nominal date and the due date. Range queries filter on the due date, so February's occurrence that moves to 2 March counts as a March deadline.
- **Holidays are data with a source, not a rule.** `INDONESIA_HOLIDAYS` holds hari libur nasional and cuti bersama for 2026 and 2027, copied from the three-minister SKB decrees on setneg.go.id. Each year cites its decree. Tests check the day counts and weekdays against the announcements.
- **No guessing beyond the list.** A weekday in a year the list does not cover is `unknown`. When the rule must look at such a day, the occurrence comes back with `dueOn: null` and `problem: 'calendar_missing'`, never a guessed date. Obligations with `keep` are unaffected.
- **Cuti bersama is a required choice.** `createHolidayCalendar(list, 'non_business_day' | 'business_day')` has no default, because whether collective leave counts as a working day depends on the company and on how each regulation defines "hari kerja".

## Consequences

- Each year's SKB (usually published in September) must be added to `indonesia-holidays.ts` with its source, and any amending decree applied, before deadlines for that year move under a business-day rule. Until then those occurrences show "calendar_missing". The 2028 list is the next one due.
- The cuti bersama choice is a company (tenant) setting with no default (decided 7 December 2026). An admin sets it once in S2.4; until then, that company's obligations with a business-day rule cannot generate due dates. S2.4 must also show `calendar_missing` occurrences to Compliance instead of hiding them.
- Month-end intent is not modeled. An obligation first due on 30 April repeats on the 30th, giving May 30 rather than May 31. If design partner data shows "last day of the month" deadlines, add an explicit end-of-month option rather than inferring it.
- Regional holidays and one-off holidays declared during the year (for example, election days) are not in the list. Add them as entries with their own source when needed.
