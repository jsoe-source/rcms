import { describe, expect, it } from 'vitest';
import {
  deadlineBucket,
  DEADLINE_VIEWS,
  inDeadlineView,
  isDeadlineView,
  summarizeDeadlines,
} from './dashboard';
import { isOccurrenceOverdue } from './occurrence';

const today = '2026-12-08';

describe('deadlineBucket', () => {
  it('groups open work by its due date', () => {
    expect(deadlineBucket({ status: 'open', dueOn: '2026-12-07' }, today)).toBe('overdue');
    expect(deadlineBucket({ status: 'in_progress', dueOn: '2026-11-01' }, today)).toBe('overdue');
    expect(deadlineBucket({ status: 'open', dueOn: today }, today)).toBe('due_7');
    expect(deadlineBucket({ status: 'open', dueOn: '2026-12-15' }, today)).toBe('due_7');
    expect(deadlineBucket({ status: 'open', dueOn: '2026-12-16' }, today)).toBe('due_30');
    expect(deadlineBucket({ status: 'open', dueOn: '2027-01-07' }, today)).toBe('due_30');
    expect(deadlineBucket({ status: 'open', dueOn: '2027-01-08' }, today)).toBe('later');
  });

  it('puts submitted work under awaiting approval, even when past due', () => {
    expect(deadlineBucket({ status: 'submitted', dueOn: '2026-12-01' }, today)).toBe(
      'awaiting_approval',
    );
    expect(isOccurrenceOverdue({ status: 'submitted', dueOn: '2026-12-01' }, today)).toBe(false);
  });

  it('flags deadlines without a due date and ignores closed ones', () => {
    expect(deadlineBucket({ status: 'open', dueOn: null }, today)).toBe('undated');
    for (const status of ['completed', 'not_applicable', 'cancelled'] as const) {
      expect(deadlineBucket({ status, dueOn: '2026-12-01' }, today)).toBeNull();
    }
  });

  it('agrees with isOccurrenceOverdue', () => {
    const dates = ['2026-12-01', today, '2026-12-20', null] as const;
    for (const status of ['open', 'in_progress', 'submitted', 'completed'] as const) {
      for (const dueOn of dates) {
        expect(deadlineBucket({ status, dueOn }, today) === 'overdue').toBe(
          isOccurrenceOverdue({ status, dueOn }, today),
        );
      }
    }
  });
});

describe('summarizeDeadlines', () => {
  const rows = [
    { status: 'open', dueOn: '2026-12-01', dept: 'fin' },
    { status: 'open', dueOn: '2026-12-10', dept: 'fin' },
    { status: 'in_progress', dueOn: '2026-12-30', dept: 'legal' },
    { status: 'submitted', dueOn: '2026-12-05', dept: 'legal' },
    { status: 'open', dueOn: null, dept: null },
    { status: 'open', dueOn: '2027-06-30', dept: 'legal' },
    { status: 'completed', dueOn: '2026-11-30', dept: 'fin' },
  ] as const;
  const labels: Record<string, string> = { fin: 'Finance', legal: 'Legal' };
  const summary = summarizeDeadlines(rows, today, (r) => ({
    key: r.dept,
    label: r.dept ? labels[r.dept]! : null,
  }));

  it('counts within 30 days cumulatively and leaves overdue out of it', () => {
    expect(summary.total).toEqual({
      overdue: 1,
      within7: 1,
      within30: 2,
      awaitingApproval: 1,
      undated: 1,
      outstanding: 6,
    });
  });

  it('groups and sorts the groups needing attention first, no group last', () => {
    expect(summary.groups.map((g) => g.key)).toEqual(['fin', 'legal', null]);
    expect(summary.groups[0]).toMatchObject({ label: 'Finance', overdue: 1, within7: 1 });
    expect(summary.groups[1]).toMatchObject({ within30: 1, awaitingApproval: 1, outstanding: 3 });
  });

  it('returns no groups without a grouping function', () => {
    expect(summarizeDeadlines(rows, today).groups).toEqual([]);
  });
});

describe('deadline views', () => {
  it('match the counts', () => {
    const o = { status: 'open', dueOn: '2026-12-10' } as const;
    expect(inDeadlineView(o, 'within7', today)).toBe(true);
    expect(inDeadlineView(o, 'within30', today)).toBe(true);
    expect(inDeadlineView(o, 'overdue', today)).toBe(false);
    expect(inDeadlineView(o, 'outstanding', today)).toBe(true);
    expect(inDeadlineView({ status: 'completed', dueOn: null }, 'closed', today)).toBe(true);
    expect(inDeadlineView({ status: 'cancelled', dueOn: null }, 'closed', today)).toBe(false);
    expect(inDeadlineView({ status: 'cancelled', dueOn: null }, 'outstanding', today)).toBe(false);
  });

  it('recognizes view names only', () => {
    for (const v of DEADLINE_VIEWS) expect(isDeadlineView(v)).toBe(true);
    expect(isDeadlineView('toString')).toBe(false);
    expect(isDeadlineView(undefined)).toBe(false);
  });
});
