import { describe, expect, it } from 'vitest';
import { addDays } from './deadlines/civil-date';
import {
  escalationsDueToday,
  formatReminderDays,
  parseReminderDays,
  reminderDueToday,
  resolveReminderDays,
} from './reminders';

describe('parseReminderDays', () => {
  it('reads a list, drops duplicates and sorts largest first', () => {
    expect(parseReminderDays('7, 30 1;7')).toEqual([30, 7, 1]);
    expect(parseReminderDays('0')).toEqual([0]);
    expect(parseReminderDays('  ')).toEqual([]);
  });
  it('refuses anything that is not a whole number of days from 0 to 365', () => {
    for (const bad of ['-1', '1.5', 'abc', '366', '30 days']) {
      expect(parseReminderDays(bad)).toBeNull();
    }
    expect(parseReminderDays('1 2 3 4 5 6 7 8 9 10 11')).toBeNull();
  });
  it('formats back for a form field', () => {
    expect(formatReminderDays([1, 30, 7])).toBe('30, 7, 1');
  });
});

describe('resolveReminderDays', () => {
  const company = { high: [30, 7], low: [7] };
  it('prefers the obligation override, including an empty one', () => {
    expect(resolveReminderDays([3], company, 'high')).toEqual([3]);
    expect(resolveReminderDays([], company, 'high')).toEqual([]);
  });
  it('falls back to the company schedule for the risk, else null', () => {
    expect(resolveReminderDays(null, company, 'high')).toEqual([30, 7]);
    expect(resolveReminderDays(null, company, 'critical')).toBeNull();
  });
});

describe('reminderDueToday', () => {
  const due = '2027-03-31';
  const days = [30, 7, 1, 0];
  it('fires each reminder on its day', () => {
    expect(reminderDueToday(due, '2027-03-01', days)).toBe(30);
    expect(reminderDueToday(due, '2027-03-24', days)).toBe(7);
    expect(reminderDueToday(due, '2027-03-30', days)).toBe(1);
    expect(reminderDueToday(due, '2027-03-31', days)).toBe(0);
  });
  it('fires nothing before the first reminder or after the due date', () => {
    expect(reminderDueToday(due, '2027-02-28', days)).toBeNull();
    expect(reminderDueToday(due, '2027-04-01', days)).toBeNull();
    expect(reminderDueToday(due, '2027-03-01', [])).toBeNull();
  });
  it('after missed days, gives only the closest reminder that has come', () => {
    expect(reminderDueToday(due, '2027-03-26', days)).toBe(7);
  });
  it('over a simulated year, recording what was sent, sends each reminder exactly once', () => {
    const sent: number[] = [];
    for (let day = '2026-12-01'; day <= '2027-04-30'; day = addDays(day, 1)) {
      const d = reminderDueToday(due, day, days);
      if (d !== null && !sent.includes(d)) sent.push(d);
    }
    expect(sent).toEqual([30, 7, 1, 0]);
  });
});

describe('escalationsDueToday', () => {
  const due = '2027-03-31';
  const policy = { headAfterDays: 3, complianceAfterDays: 7 };
  it('starts with the PIC the day after the due date, then the head, then compliance', () => {
    expect(escalationsDueToday(due, '2027-03-31', policy).steps).toEqual([]);
    expect(escalationsDueToday(due, '2027-04-01', policy)).toEqual({
      daysOverdue: 1,
      steps: ['overdue'],
    });
    expect(escalationsDueToday(due, '2027-04-03', policy).steps).toEqual(['overdue', 'head']);
    expect(escalationsDueToday(due, '2027-04-07', policy).steps).toEqual([
      'overdue',
      'head',
      'compliance',
    ]);
  });
  it('sends nothing while escalation is off, and skips a step that is off', () => {
    const off = { headAfterDays: null, complianceAfterDays: null };
    expect(escalationsDueToday(due, '2027-05-01', off).steps).toEqual([]);
    expect(
      escalationsDueToday(due, '2027-05-01', { headAfterDays: null, complianceAfterDays: 5 }).steps,
    ).toEqual(['overdue', 'compliance']);
  });
  it('counts days across months and years', () => {
    expect(escalationsDueToday('2026-12-30', '2027-01-02', policy).daysOverdue).toBe(3);
  });
});
