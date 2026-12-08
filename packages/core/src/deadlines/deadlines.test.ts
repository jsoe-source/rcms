import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonthsClamped,
  dayOfWeek,
  isCivilDate,
  isWeekend,
  type CivilDate,
} from './civil-date';
import { createHolidayCalendar, isBusinessDay, type HolidayList } from './holidays';
import { INDONESIA_HOLIDAYS } from './indonesia-holidays';
import {
  applyBusinessDayRule,
  dueDateEndsAt,
  isOverdue,
  jakartaStartOfDay,
  jakartaToday,
  nextOccurrence,
  nominalDate,
  occurrencesBetween,
  type DeadlineSpec,
} from './schedule';

const withLeave = createHolidayCalendar(INDONESIA_HOLIDAYS, 'non_business_day');
const withoutLeave = createHolidayCalendar(INDONESIA_HOLIDAYS, 'business_day');

function dueDates(spec: DeadlineSpec, from: CivilDate, to: CivilDate, calendar = withLeave) {
  return occurrencesBetween(spec, { from, to }, calendar).map((o) => o.dueOn);
}

describe('civil dates', () => {
  it('validates real calendar dates only', () => {
    expect(isCivilDate('2026-02-28')).toBe(true);
    expect(isCivilDate('2028-02-29')).toBe(true);
    expect(isCivilDate('2026-02-29')).toBe(false);
    expect(isCivilDate('2026-13-01')).toBe(false);
    expect(isCivilDate('2026-4-01')).toBe(false);
    expect(isCivilDate('2026-04-01T00:00')).toBe(false);
  });

  it('adds days across months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-01-01', 365)).toBe('2027-01-01');
  });

  it('knows weekdays', () => {
    expect(dayOfWeek('2026-12-07')).toBe(1); // Monday
    expect(isWeekend('2026-03-21')).toBe(true);
    expect(isWeekend('2026-03-20')).toBe(false);
  });

  it('clamps month ends without drifting', () => {
    const series = [0, 1, 2, 3, 4].map((n) => addMonthsClamped('2026-01-31', n));
    expect(series).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
    expect(addMonthsClamped('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonthsClamped('2026-11-15', 3)).toBe('2027-02-15');
    expect(addMonthsClamped('2028-02-29', 12)).toBe('2029-02-28');
  });
});

describe('Indonesian holiday list', () => {
  const byYear = (year: number, kind: string) =>
    INDONESIA_HOLIDAYS.entries.filter((e) => e.date.startsWith(`${year}-`) && e.kind === kind);

  it('matches the day counts in the SKB for each year', () => {
    expect(byYear(2026, 'national_holiday')).toHaveLength(17);
    expect(byYear(2026, 'collective_leave')).toHaveLength(8);
    expect(byYear(2027, 'national_holiday')).toHaveLength(18);
    expect(byYear(2027, 'collective_leave')).toHaveLength(8);
  });

  it('has valid, unique, sorted dates', () => {
    const dates = INDONESIA_HOLIDAYS.entries.map((e) => e.date);
    expect(dates.every(isCivilDate)).toBe(true);
    expect(new Set(dates).size).toBe(dates.length);
    expect([...dates].sort()).toEqual(dates);
  });

  it('matches the weekdays printed in the decrees', () => {
    // Spot checks against the day names in the SKB announcements.
    expect(dayOfWeek('2026-01-16')).toBe(5); // Jumat
    expect(dayOfWeek('2026-03-23')).toBe(1); // Senin
    expect(dayOfWeek('2026-12-24')).toBe(4); // Kamis
    expect(dayOfWeek('2027-03-09')).toBe(2); // Selasa
    expect(dayOfWeek('2027-03-15')).toBe(1); // Senin
    expect(dayOfWeek('2027-12-26')).toBe(0); // Minggu
  });

  it('cites a decree for every covered year', () => {
    expect(INDONESIA_HOLIDAYS.years.map((y) => y.year)).toEqual([2026, 2027]);
    for (const y of INDONESIA_HOLIDAYS.years) {
      expect(y.decree).toMatch(/SKB/);
      expect(y.url).toMatch(/^https:\/\/(www\.)?setneg\.go\.id\//);
    }
  });
});

describe('holiday calendar', () => {
  it('treats weekends and national holidays as non-business days', () => {
    expect(isBusinessDay('2026-03-21', withLeave)).toBe(false); // Saturday
    expect(isBusinessDay('2026-08-17', withLeave)).toBe(false); // Proklamasi
    expect(isBusinessDay('2026-08-18', withLeave)).toBe(true);
  });

  it('follows the cuti bersama policy it was built with', () => {
    expect(isBusinessDay('2026-03-20', withLeave)).toBe(false);
    expect(isBusinessDay('2026-03-20', withoutLeave)).toBe(true);
    expect(isBusinessDay('2026-03-19', withoutLeave)).toBe(false); // still a national holiday
  });

  it('refuses to guess weekdays in years it does not cover', () => {
    expect(isBusinessDay('2028-01-03', withLeave)).toBe('unknown');
    expect(isBusinessDay('2025-12-31', withLeave)).toBe('unknown');
    expect(isBusinessDay('2028-01-01', withLeave)).toBe(false); // Saturday is never a business day
  });

  it('rejects bad data', () => {
    const base: HolidayList = { years: [{ year: 2026, decree: 'x', url: 'x' }], entries: [] };
    expect(() =>
      createHolidayCalendar(
        { ...base, entries: [{ date: '2026-02-30', kind: 'national_holiday', name: 'x' }] },
        'business_day',
      ),
    ).toThrow(RangeError);
    expect(() =>
      createHolidayCalendar(
        { ...base, entries: [{ date: '2027-01-01', kind: 'national_holiday', name: 'x' }] },
        'business_day',
      ),
    ).toThrow(/outside/);
  });
});

describe('business-day rule', () => {
  it('keeps the date when the rule is keep, even on a holiday or in an uncovered year', () => {
    expect(applyBusinessDayRule('2026-08-17', 'keep', withLeave)).toEqual({
      dueOn: '2026-08-17',
      adjusted: false,
    });
    expect(applyBusinessDayRule('2030-01-01', 'keep', withLeave)).toEqual({
      dueOn: '2030-01-01',
      adjusted: false,
    });
  });

  it('moves forward across Idulfitri 2026', () => {
    // Fri 20 Mar (cuti) → Sat 21, Sun 22 (holiday) → Mon 23, Tue 24 (cuti) → Wed 25.
    expect(applyBusinessDayRule('2026-03-20', 'next_business_day', withLeave)).toEqual({
      dueOn: '2026-03-25',
      adjusted: true,
    });
    // Without cuti bersama, Fri 20 Mar is already a working day.
    expect(applyBusinessDayRule('2026-03-20', 'next_business_day', withoutLeave)).toEqual({
      dueOn: '2026-03-20',
      adjusted: false,
    });
    expect(applyBusinessDayRule('2026-03-21', 'next_business_day', withoutLeave)).toEqual({
      dueOn: '2026-03-23',
      adjusted: true,
    });
  });

  it('moves backward across Nyepi and Idulfitri 2026', () => {
    // Tue 24 (cuti), Mon 23 (cuti), Sun 22, Sat 21, Fri 20 (cuti), Thu 19 (Nyepi), Wed 18 (cuti) → Tue 17.
    expect(applyBusinessDayRule('2026-03-24', 'previous_business_day', withLeave)).toEqual({
      dueOn: '2026-03-17',
      adjusted: true,
    });
    expect(applyBusinessDayRule('2026-03-24', 'previous_business_day', withoutLeave)).toEqual({
      dueOn: '2026-03-24',
      adjusted: false,
    });
  });

  it('crosses into the next year when that year is covered', () => {
    // Sat 25 Dec 2027 (Natal), Sun 26 (Isra Mikraj) → Mon 27.
    expect(applyBusinessDayRule('2027-12-25', 'next_business_day', withLeave)).toEqual({
      dueOn: '2027-12-27',
      adjusted: true,
    });
  });

  it('reports calendar_missing instead of guessing', () => {
    expect(applyBusinessDayRule('2028-01-03', 'next_business_day', withLeave)).toEqual({
      dueOn: null,
      problem: 'calendar_missing',
    });
    // Sat 1 Jan 2028 moving back lands on Fri 31 Dec 2027, which is covered.
    expect(applyBusinessDayRule('2028-01-01', 'previous_business_day', withLeave)).toEqual({
      dueOn: '2027-12-31',
      adjusted: true,
    });
    // Fri 31 Dec 2027 is a working day, so nothing past the list is needed.
    expect(applyBusinessDayRule('2027-12-31', 'next_business_day', withLeave)).toEqual({
      dueOn: '2027-12-31',
      adjusted: false,
    });
  });

  it('always lands on the nearest business day in the right direction (every day of 2026-2027)', () => {
    for (const calendar of [withLeave, withoutLeave]) {
      for (let date: CivilDate = '2026-01-05'; date <= '2027-12-24'; date = addDays(date, 1)) {
        for (const rule of ['next_business_day', 'previous_business_day'] as const) {
          const result = applyBusinessDayRule(date, rule, calendar);
          expect(result.dueOn).not.toBeNull();
          const due = result.dueOn!;
          expect(isBusinessDay(due, calendar)).toBe(true);
          const step = rule === 'next_business_day' ? 1 : -1;
          if (rule === 'next_business_day') expect(due >= date).toBe(true);
          else expect(due <= date).toBe(true);
          // Every day skipped over is a non-business day.
          for (let d = date; d !== due; d = addDays(d, step))
            expect(isBusinessDay(d, calendar)).toBe(false);
          expect('adjusted' in result && result.adjusted).toBe(due !== date);
        }
      }
    }
  });
});

describe('schedules', () => {
  it('produces one occurrence for a one-off obligation', () => {
    const spec: DeadlineSpec = {
      frequency: 'once',
      firstDueOn: '2026-06-30',
      businessDayRule: 'keep',
    };
    expect(nominalDate(spec, 0)).toBe('2026-06-30');
    expect(nominalDate(spec, 1)).toBeNull();
    expect(dueDates(spec, '2026-01-01', '2027-12-31')).toEqual(['2026-06-30']);
    expect(nextOccurrence(spec, '2026-06-30', withLeave)?.dueOn).toBe('2026-06-30');
    expect(nextOccurrence(spec, '2026-07-01', withLeave)).toBeNull();
  });

  it('repeats monthly from a month-end anchor', () => {
    const spec: DeadlineSpec = {
      frequency: 'monthly',
      firstDueOn: '2026-01-31',
      businessDayRule: 'keep',
    };
    expect(dueDates(spec, '2026-01-01', '2026-06-30')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
      '2026-06-30',
    ]);
  });

  it('steps quarterly, semiannually and annually', () => {
    const q: DeadlineSpec = {
      frequency: 'quarterly',
      firstDueOn: '2026-03-31',
      businessDayRule: 'keep',
    };
    expect(dueDates(q, '2026-01-01', '2027-03-31')).toEqual([
      '2026-03-31',
      '2026-06-30',
      '2026-09-30',
      '2026-12-31',
      '2027-03-31',
    ]);
    const s: DeadlineSpec = {
      frequency: 'semiannual',
      firstDueOn: '2026-01-15',
      businessDayRule: 'keep',
    };
    expect(dueDates(s, '2026-01-01', '2027-12-31')).toEqual([
      '2026-01-15',
      '2026-07-15',
      '2027-01-15',
      '2027-07-15',
    ]);
    const a: DeadlineSpec = {
      frequency: 'annual',
      firstDueOn: '2028-02-29',
      businessDayRule: 'keep',
    };
    expect(dueDates(a, '2028-01-01', '2030-12-31')).toEqual([
      '2028-02-29',
      '2029-02-28',
      '2030-02-28',
    ]);
  });

  it('applies the rule to each occurrence', () => {
    const spec: DeadlineSpec = {
      frequency: 'monthly',
      firstDueOn: '2026-01-31',
      businessDayRule: 'next_business_day',
    };
    // Sat 31 Jan → Mon 2 Feb; Sat 28 Feb → Mon 2 Mar; Sun 31 May (Waisak) → Mon 1 Jun (Pancasila) → Tue 2 Jun.
    const occurrences = occurrencesBetween(
      spec,
      { from: '2026-01-01', to: '2026-06-30' },
      withLeave,
    );
    expect(occurrences.map((o) => [o.nominalOn, o.dueOn, o.adjusted])).toEqual([
      ['2026-01-31', '2026-02-02', true],
      ['2026-02-28', '2026-03-02', true],
      ['2026-03-31', '2026-03-31', false],
      ['2026-04-30', '2026-04-30', false],
      ['2026-05-31', '2026-06-02', true],
      ['2026-06-30', '2026-06-30', false],
    ]);
  });

  it('filters by due date, not nominal date', () => {
    const next: DeadlineSpec = {
      frequency: 'monthly',
      firstDueOn: '2026-01-31',
      businessDayRule: 'next_business_day',
    };
    // February's occurrence is due on 2 March, so it belongs to March.
    expect(dueDates(next, '2026-03-01', '2026-03-31')).toEqual(['2026-03-02', '2026-03-31']);
    expect(dueDates(next, '2026-02-01', '2026-02-28')).toEqual(['2026-02-02']);

    const prev: DeadlineSpec = { ...next, businessDayRule: 'previous_business_day' };
    // Sun 31 May (Waisak) → Sat 30 → Fri 29 May.
    expect(dueDates(prev, '2026-05-01', '2026-05-29')).toEqual(['2026-05-29']);
    expect(dueDates(prev, '2026-05-30', '2026-06-29')).toEqual([]);
  });

  it('does not start before the first due date', () => {
    const spec: DeadlineSpec = {
      frequency: 'monthly',
      firstDueOn: '2026-06-15',
      businessDayRule: 'keep',
    };
    expect(dueDates(spec, '2026-01-01', '2026-07-31')).toEqual(['2026-06-15', '2026-07-15']);
  });

  it('marks occurrences beyond the holiday list instead of guessing', () => {
    const spec: DeadlineSpec = {
      frequency: 'monthly',
      firstDueOn: '2027-11-30',
      businessDayRule: 'next_business_day',
    };
    const occurrences = occurrencesBetween(
      spec,
      { from: '2027-11-01', to: '2028-02-29' },
      withLeave,
    );
    expect(occurrences.map((o) => [o.nominalOn, o.dueOn])).toEqual([
      ['2027-11-30', '2027-11-30'],
      ['2027-12-30', '2027-12-30'],
      ['2028-01-30', null],
      ['2028-02-29', null],
    ]);
    expect(occurrences[2]).toMatchObject({ problem: 'calendar_missing' });
  });

  it('finds the next occurrence from today', () => {
    const spec: DeadlineSpec = {
      frequency: 'monthly',
      firstDueOn: '2026-01-15',
      businessDayRule: 'next_business_day',
    };
    expect(nextOccurrence(spec, '2026-12-07', withLeave)).toMatchObject({
      index: 11,
      dueOn: '2026-12-15',
    });
    expect(nextOccurrence(spec, '2026-12-15', withLeave)?.dueOn).toBe('2026-12-15');
    // 15 Jan 2027 is a Friday.
    expect(nextOccurrence(spec, '2026-12-16', withLeave)?.dueOn).toBe('2027-01-15');
    // Before the first date, the first occurrence is next.
    expect(nextOccurrence(spec, '2025-06-01', withLeave)?.index).toBe(0);
  });

  it('counts a moved-back due date as past once its due date has passed', () => {
    const spec: DeadlineSpec = {
      frequency: 'monthly',
      firstDueOn: '2026-01-31',
      businessDayRule: 'previous_business_day',
    };
    // May's is due Fri 29 May, so on Sat 30 May the next one is June's.
    expect(nextOccurrence(spec, '2026-05-30', withLeave)).toMatchObject({
      nominalOn: '2026-06-30',
      dueOn: '2026-06-30',
    });
  });

  it('rejects invalid input', () => {
    const spec: DeadlineSpec = {
      frequency: 'monthly',
      firstDueOn: '2026-02-30',
      businessDayRule: 'keep',
    };
    expect(() =>
      occurrencesBetween(spec, { from: '2026-01-01', to: '2026-12-31' }, withLeave),
    ).toThrow(RangeError);
    const ok: DeadlineSpec = { ...spec, firstDueOn: '2026-01-31' };
    expect(() =>
      occurrencesBetween(ok, { from: '2026-12-31', to: '2026-01-01' }, withLeave),
    ).toThrow(/after/);
    expect(() => nextOccurrence(ok, 'today', withLeave)).toThrow(RangeError);
    expect(() => nominalDate(ok, -1)).toThrow(RangeError);
  });
});

describe('Asia/Jakarta time', () => {
  it('gives the Jakarta date for an instant', () => {
    expect(jakartaToday(new Date('2026-03-31T16:59:59Z'))).toBe('2026-03-31');
    expect(jakartaToday(new Date('2026-03-31T17:00:00Z'))).toBe('2026-04-01');
  });

  it('ends a due date at midnight WIB', () => {
    expect(dueDateEndsAt('2026-03-31').toISOString()).toBe('2026-03-31T16:59:59.999Z');
    expect(isOverdue('2026-03-31', new Date('2026-03-31T16:59:59.999Z'))).toBe(false);
    expect(isOverdue('2026-03-31', new Date('2026-03-31T17:00:00Z'))).toBe(true);
    expect(jakartaStartOfDay('2026-04-01').toISOString()).toBe('2026-03-31T17:00:00.000Z');
  });
});
