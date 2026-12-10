import { describe, expect, it } from 'vitest';
import { indonesiaCalendar } from './deadlines/indonesia-holidays';
import type { DeadlineSpec } from './deadlines/schedule';
import { activationProblems } from './obligation';
import {
  actionsFor,
  canApplyAction,
  canChangeEvidence,
  isSelfApproval,
  isOccurrenceAction,
  isOccurrenceOverdue,
  isOutstanding,
  OCCURRENCE_ACTIONS,
  OCCURRENCE_STATUSES,
  planOccurrences,
  recomputeDueOn,
} from './occurrence';
import { can } from './permissions';

const cal = indonesiaCalendar('non_business_day');

describe('occurrence status flow', () => {
  it('lists the actions each status allows', () => {
    expect(actionsFor('open')).toEqual(['start', 'submit', 'waive']);
    expect(actionsFor('in_progress')).toEqual(['submit', 'waive']);
    expect(actionsFor('submitted')).toEqual(['approve', 'return']);
    expect(actionsFor('completed')).toEqual([]);
    expect(actionsFor('not_applicable')).toEqual([]);
    expect(actionsFor('cancelled')).toEqual([]);
  });

  it('never lets a person cancel; cancellation is a system step', () => {
    expect(Object.values(OCCURRENCE_ACTIONS).map((a) => a.to as string)).not.toContain('cancelled');
  });

  it('requires a note to return or waive', () => {
    expect(OCCURRENCE_ACTIONS.return.noteRequired).toBe(true);
    expect(OCCURRENCE_ACTIONS.waive.noteRequired).toBe(true);
    expect(OCCURRENCE_ACTIONS.submit.noteRequired).toBe(false);
  });

  it('leaves approval to compliance, not the PIC role', () => {
    expect(can('pic', OCCURRENCE_ACTIONS.submit.permission)).toBe(true);
    expect(can('pic', OCCURRENCE_ACTIONS.approve.permission)).toBe(false);
    expect(can('pic', OCCURRENCE_ACTIONS.waive.permission)).toBe(false);
    expect(can('compliance', OCCURRENCE_ACTIONS.approve.permission)).toBe(true);
    expect(can('auditor', OCCURRENCE_ACTIONS.submit.permission)).toBe(false);
  });

  it('checks transitions and action names', () => {
    expect(canApplyAction('approve', 'open')).toBe(false);
    expect(canApplyAction('approve', 'submitted')).toBe(true);
    expect(isOccurrenceAction('submit')).toBe(true);
    expect(isOccurrenceAction('cancel')).toBe(false);
    expect(isOccurrenceAction('toString')).toBe(false);
  });

  it('knows which statuses are outstanding and overdue', () => {
    expect(OCCURRENCE_STATUSES.filter(isOutstanding)).toEqual(['open', 'in_progress', 'submitted']);
    expect(isOccurrenceOverdue({ status: 'open', dueOn: '2026-12-06' }, '2026-12-07')).toBe(true);
    expect(isOccurrenceOverdue({ status: 'open', dueOn: '2026-12-07' }, '2026-12-07')).toBe(false);
    expect(isOccurrenceOverdue({ status: 'completed', dueOn: '2026-01-01' }, '2026-12-07')).toBe(
      false,
    );
    expect(isOccurrenceOverdue({ status: 'open', dueOn: null }, '2026-12-07')).toBe(false);
  });
});

describe('planning occurrences', () => {
  const monthly: DeadlineSpec = {
    frequency: 'monthly',
    firstDueOn: '2026-01-15',
    businessDayRule: 'next_business_day',
  };

  it('starts at the next deadline on activation and fills 12 months', () => {
    const plan = planOccurrences(monthly, cal, {
      today: '2026-12-07',
      startOn: '2026-12-07',
      lastSeq: null,
    });
    expect(plan[0]).toEqual({ seq: 11, nominalOn: '2026-12-15', dueOn: '2026-12-15' });
    // The horizon ends on 7 Dec 2027, so the last one is 15 Nov 2027.
    expect(plan.at(-1)).toMatchObject({ seq: 22, nominalOn: '2027-11-15' });
    expect(plan).toHaveLength(12);
  });

  it('does not backfill deadlines that passed before activation', () => {
    const plan = planOccurrences(monthly, cal, {
      today: '2026-12-20',
      startOn: '2026-12-20',
      lastSeq: null,
    });
    expect(plan[0]?.nominalOn).toBe('2027-01-15');
  });

  it('continues after the last occurrence and is idempotent', () => {
    const first = planOccurrences(monthly, cal, {
      today: '2026-12-07',
      startOn: '2026-12-07',
      lastSeq: null,
    });
    const lastSeq = first.at(-1)!.seq;
    expect(
      planOccurrences(monthly, cal, { today: '2026-12-07', startOn: '2026-12-07', lastSeq }),
    ).toEqual([]);
    // Six weeks later, two more months enter the horizon.
    const later = planOccurrences(monthly, cal, {
      today: '2027-01-20',
      startOn: '2026-12-07',
      lastSeq,
    });
    expect(later).toEqual([
      { seq: 23, nominalOn: '2027-12-15', dueOn: '2027-12-15' },
      // 2028 is not covered yet, so the due date is unknown rather than guessed.
      { seq: 24, nominalOn: '2028-01-15', dueOn: null },
    ]);
  });

  it('always includes the next annual deadline', () => {
    const annual: DeadlineSpec = {
      frequency: 'annual',
      firstDueOn: '2026-04-30',
      businessDayRule: 'keep',
    };
    const plan = planOccurrences(annual, cal, {
      today: '2026-05-01',
      startOn: '2026-05-01',
      lastSeq: null,
    });
    expect(plan.map((p) => p.dueOn)).toEqual(['2027-04-30']);
  });

  it('creates a one-off deadline once, and nothing once it has passed', () => {
    const once: DeadlineSpec = {
      frequency: 'once',
      firstDueOn: '2027-03-31',
      businessDayRule: 'keep',
    };
    const plan = planOccurrences(once, cal, {
      today: '2026-12-07',
      startOn: '2026-12-07',
      lastSeq: null,
    });
    expect(plan).toEqual([{ seq: 0, nominalOn: '2027-03-31', dueOn: '2027-03-31' }]);
    expect(
      planOccurrences(once, cal, { today: '2026-12-08', startOn: '2026-12-07', lastSeq: 0 }),
    ).toEqual([]);
    expect(
      planOccurrences(once, cal, { today: '2027-04-01', startOn: '2027-04-01', lastSeq: null }),
    ).toEqual([]);
  });
});

describe('company calendars', () => {
  it('apply the cuti bersama choice', () => {
    // Fri 20 Mar 2026 is cuti bersama before Idulfitri.
    expect(
      recomputeDueOn('2026-03-20', 'next_business_day', indonesiaCalendar('non_business_day')),
    ).toBe('2026-03-25');
    expect(
      recomputeDueOn('2026-03-20', 'next_business_day', indonesiaCalendar('business_day')),
    ).toBe('2026-03-20');
  });

  it('cannot move dates without a choice, but keep still works', () => {
    expect(recomputeDueOn('2026-03-20', 'next_business_day', indonesiaCalendar(null))).toBeNull();
    expect(recomputeDueOn('2026-03-20', 'keep', indonesiaCalendar(null))).toBe('2026-03-20');
  });
});

describe('activation and the cuti bersama choice', () => {
  const ready = {
    picUserId: 'u',
    firstDueOn: '2026-12-31',
    businessDayRule: 'next_business_day' as const,
  };

  it('needs the company choice for a moving rule', () => {
    expect(activationProblems(ready, { collectiveLeavePolicy: null })).toEqual([
      'collective_leave_policy',
    ]);
    expect(activationProblems(ready, { collectiveLeavePolicy: 'business_day' })).toEqual([]);
  });

  it('does not need it for keep, or when no company is given', () => {
    expect(
      activationProblems({ ...ready, businessDayRule: 'keep' }, { collectiveLeavePolicy: null }),
    ).toEqual([]);
    expect(activationProblems(ready)).toEqual([]);
  });
});

describe('evidence and approval rules (S3.4)', () => {
  it('lets evidence change only while the PIC is working', () => {
    expect(OCCURRENCE_STATUSES.filter(canChangeEvidence)).toEqual(['open', 'in_progress']);
  });

  it('stops the submitter approving their own submission', () => {
    expect(isSelfApproval('approve', 'a', 'a')).toBe(true);
    expect(isSelfApproval('approve', 'a', 'b')).toBe(false);
    expect(isSelfApproval('return', 'a', 'a')).toBe(false);
    expect(isSelfApproval('approve', null, 'a')).toBe(false);
  });
});
