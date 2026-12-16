import { describe, expect, it } from 'vitest';
import { countPeriod } from './count';
import { createHolidayCalendar } from './holidays';
import { INDONESIA_HOLIDAYS } from './indonesia-holidays';

const withLeave = createHolidayCalendar(INDONESIA_HOLIDAYS, 'non_business_day');
const withoutLeave = createHolidayCalendar(INDONESIA_HOLIDAYS, 'business_day');

describe('countPeriod', () => {
  it('counts working days from the day after, skipping weekends, holidays and cuti bersama', () => {
    // Tue 15 Dec 2026 + 10 hari kerja: 24 Dec (cuti bersama) and 25 Dec (Natal) are skipped.
    const r = countPeriod('2026-12-15', 10, 'working_days', withLeave);
    expect(r).toMatchObject({ status: 'ok', date: '2026-12-31' });
    if (r.status === 'ok')
      expect(r.skipped.map((h) => h.date)).toEqual(['2026-12-24', '2026-12-25']);
  });

  it('counts cuti bersama as a working day when the company does', () => {
    const r = countPeriod('2026-12-15', 10, 'working_days', withoutLeave);
    expect(r).toMatchObject({ status: 'ok', date: '2026-12-30' });
  });

  it('counts calendar days without skipping anything', () => {
    expect(countPeriod('2026-12-15', 14, 'calendar_days', withLeave)).toEqual({
      status: 'ok',
      date: '2026-12-29',
      skipped: [],
    });
  });

  it('starts the next week when the letter is dated on a Friday', () => {
    // Fri 4 Dec 2026 + 1 hari kerja = Mon 7 Dec.
    expect(countPeriod('2026-12-04', 1, 'working_days', withLeave)).toMatchObject({
      date: '2026-12-07',
    });
  });

  it('refuses to guess past the years the holiday list covers', () => {
    expect(countPeriod('2027-12-20', 15, 'working_days', withLeave)).toEqual({
      status: 'calendar_missing',
    });
  });

  it('rejects zero, fractions and very long periods', () => {
    for (const n of [0, -1, 2.5, 366]) {
      expect(countPeriod('2026-12-15', n, 'working_days', withLeave)).toEqual({
        status: 'out_of_range',
      });
    }
  });
});
