import { describe, expect, it } from 'vitest';
import {
  canLinkParent,
  eventCode,
  followUpPrompts,
  monthGrid,
  parseMonth,
  shiftMonth,
  parseEventCode,
  responseCountdown,
  suggestRespondBy,
} from './events';

describe('regulatory events (S5.1)', () => {
  it('formats and parses event codes', () => {
    expect(eventCode(7)).toBe('EVT-0007');
    expect(eventCode(12345)).toBe('EVT-12345');
    expect(parseEventCode('EVT-0012')).toBe(12);
    expect(parseEventCode('evt 12')).toBe(12);
    expect(parseEventCode('DOC-0012')).toBeNull();
  });

  it('refuses a parent that would make a loop', () => {
    const parents: Record<string, string | null> = { a: null, b: 'a', c: 'b' };
    const of = (id: string) => parents[id];
    expect(canLinkParent('c', 'a', of)).toBe(true);
    expect(canLinkParent('a', 'c', of)).toBe(false); // c descends from a
    expect(canLinkParent('a', 'a', of)).toBe(false);
  });
});

describe('event response deadlines (S5.2)', () => {
  it('suggests a response date only when the company set a default', () => {
    expect(suggestRespondBy('2026-12-10', 14)).toBe('2026-12-24');
    expect(suggestRespondBy('2026-12-25', 10)).toBe('2027-01-04');
    expect(suggestRespondBy('2026-12-10', 0)).toBe('2026-12-10');
    expect(suggestRespondBy('2026-12-10', null)).toBeNull();
    expect(suggestRespondBy('2026-12-10', 400)).toBeNull();
  });

  it('counts down to the response deadline', () => {
    expect(responseCountdown('2026-12-24', 'open', '2026-12-10')).toEqual({
      state: 'due',
      days: 14,
    });
    expect(responseCountdown('2026-12-10', 'open', '2026-12-10')).toEqual({
      state: 'due',
      days: 0,
    });
    expect(responseCountdown('2026-12-08', 'waiting_regulator', '2026-12-10')).toEqual({
      state: 'overdue',
      days: 2,
    });
    expect(responseCountdown(null, 'open', '2026-12-10')).toEqual({ state: 'none' });
    expect(responseCountdown('2026-12-08', 'closed', '2026-12-10')).toEqual({ state: 'closed' });
  });

  it('prompts the next step from the follow-ups', () => {
    const q = { kind: 'query' as const, status: 'open' as const };
    expect(followUpPrompts(q, [])).toEqual(['log_reply']);
    expect(followUpPrompts(q, [{ kind: 'letter_out', occurredOn: '2026-12-12' }])).toEqual([
      'mark_waiting',
    ]);
    expect(
      followUpPrompts({ ...q, status: 'waiting_regulator' }, [
        { kind: 'letter_out', occurredOn: '2026-12-12' },
      ]),
    ).toEqual([]);
    expect(
      followUpPrompts({ ...q, status: 'waiting_regulator' }, [
        { kind: 'letter_out', occurredOn: '2026-12-12' },
        { kind: 'letter_in', occurredOn: '2026-12-20' },
      ]),
    ).toEqual(['close']);
    expect(followUpPrompts({ ...q, status: 'closed' }, [])).toEqual([]);
    expect(followUpPrompts({ kind: 'meeting', status: 'open' }, [])).toEqual([]);
  });
});

describe('regulator calendar (S5.3)', () => {
  it('parses and shifts months', () => {
    expect(parseMonth('2027-02')).toBe('2027-02');
    expect(parseMonth('2027-13')).toBeNull();
    expect(parseMonth(undefined)).toBeNull();
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  });

  it('lays out a month in Monday-first weeks', () => {
    // February 2027 starts on a Monday and has 28 days: exactly four weeks.
    const feb = monthGrid('2027-02');
    expect(feb).toHaveLength(4);
    expect(feb[0]![0]).toBe('2027-02-01');
    expect(feb[3]![6]).toBe('2027-02-28');
    // December 2026 starts on a Tuesday: the first week begins on 30 November.
    const dec = monthGrid('2026-12');
    expect(dec[0]![0]).toBe('2026-11-30');
    expect(dec.at(-1)![6]).toBe('2027-01-03');
    expect(dec.every((w) => w.length === 7)).toBe(true);
  });
});
