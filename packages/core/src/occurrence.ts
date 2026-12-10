/**
 * Occurrences (M1, S2.4): each deadline of an obligation, with its own status.
 * Deterministic, no I/O (CLAUDE.md rule 2).
 */
import type { CivilDate } from './deadlines/civil-date';
import { addMonthsClamped, compareCivilDates } from './deadlines/civil-date';
import type { HolidayCalendar } from './deadlines/holidays';
import {
  nextOccurrence,
  nominalDate,
  applyBusinessDayRule,
  type DeadlineSpec,
} from './deadlines/schedule';
import type { Permission } from './permissions';

export const OCCURRENCE_STATUSES = [
  'open',
  'in_progress',
  'submitted',
  'completed',
  'not_applicable',
  'cancelled',
] as const;
export type OccurrenceStatus = (typeof OCCURRENCE_STATUSES)[number];

/** Statuses that still need work; an outstanding occurrence past its due date is overdue. */
export const OUTSTANDING_STATUSES = [
  'open',
  'in_progress',
  'submitted',
] as const satisfies readonly OccurrenceStatus[];

export function isOutstanding(status: OccurrenceStatus): boolean {
  return (OUTSTANDING_STATUSES as readonly OccurrenceStatus[]).includes(status);
}

/**
 * What a person can do to an occurrence. "cancelled" is never chosen by a
 * person: it happens when an obligation is retired or its schedule changes.
 */
export const OCCURRENCE_ACTIONS = {
  start: {
    from: ['open'],
    to: 'in_progress',
    permission: 'obligation.submit',
    noteRequired: false,
  },
  submit: {
    from: ['open', 'in_progress'],
    to: 'submitted',
    permission: 'obligation.submit',
    noteRequired: false,
  },
  approve: {
    from: ['submitted'],
    to: 'completed',
    permission: 'obligation.approve',
    noteRequired: false,
  },
  return: {
    from: ['submitted'],
    to: 'in_progress',
    permission: 'obligation.approve',
    noteRequired: true,
  },
  waive: {
    from: ['open', 'in_progress'],
    to: 'not_applicable',
    permission: 'obligation.approve',
    noteRequired: true,
  },
} as const satisfies Record<
  string,
  {
    from: readonly OccurrenceStatus[];
    to: OccurrenceStatus;
    permission: Permission;
    noteRequired: boolean;
  }
>;
export type OccurrenceAction = keyof typeof OCCURRENCE_ACTIONS;
export const OCCURRENCE_ACTION_NAMES = Object.keys(OCCURRENCE_ACTIONS) as OccurrenceAction[];

export function isOccurrenceAction(value: unknown): value is OccurrenceAction {
  return typeof value === 'string' && Object.hasOwn(OCCURRENCE_ACTIONS, value);
}

export function canApplyAction(action: OccurrenceAction, from: OccurrenceStatus): boolean {
  return (OCCURRENCE_ACTIONS[action].from as readonly OccurrenceStatus[]).includes(from);
}

/** Actions available from a status, in display order. */
export function actionsFor(status: OccurrenceStatus): OccurrenceAction[] {
  return OCCURRENCE_ACTION_NAMES.filter((a) => canApplyAction(a, status));
}

/**
 * Overdue once the due date is before today (Asia/Jakarta) and the PIC has not
 * submitted yet. A submitted deadline waits on the reviewer, not the PIC, so it
 * counts as awaiting approval instead (ADR 0010).
 */
export function isOccurrenceOverdue(
  o: { status: OccurrenceStatus; dueOn: CivilDate | null },
  today: CivilDate,
): boolean {
  return (
    o.dueOn !== null &&
    (o.status === 'open' || o.status === 'in_progress') &&
    compareCivilDates(o.dueOn, today) < 0
  );
}

/**
 * Evidence (S3.4, ADR 0022) can be added or archived only while the PIC is
 * still working on the deadline. It is fixed while a reviewer looks at it
 * (a return reopens it) and locked for good once approved or waived.
 */
export function canChangeEvidence(status: OccurrenceStatus): boolean {
  return status === 'open' || status === 'in_progress';
}

/** A deadline is submitted with at least this many active evidence files. */
export const MIN_EVIDENCE_TO_SUBMIT = 1;

/**
 * Maker-checker: the person who submitted a deadline does not approve it.
 * `submittedBy` is who moved it to submitted.
 */
export function isSelfApproval(
  action: OccurrenceAction,
  submittedBy: string | null,
  actorUserId: string,
): boolean {
  return action === 'approve' && submittedBy !== null && submittedBy === actorUserId;
}

/** How far ahead occurrences are created. */
export const HORIZON_MONTHS = 12;

export interface PlannedOccurrence {
  seq: number;
  nominalOn: CivilDate;
  /** null when the holiday list does not cover the year yet ("calendar_missing"). */
  dueOn: CivilDate | null;
}

/**
 * Which occurrences to create now. A new schedule starts at the first occurrence
 * due on or after `startOn` (deadlines that passed before activation are not
 * backfilled) and always includes it, even beyond the horizon. After that,
 * occurrences continue from the highest sequence already created up to
 * HORIZON_MONTHS after today. Steps are at most 12 months, so the next deadline
 * always exists by the time the previous one is due.
 */
export function planOccurrences(
  spec: DeadlineSpec,
  calendar: HolidayCalendar,
  opts: { today: CivilDate; startOn: CivilDate; lastSeq: number | null },
): PlannedOccurrence[] {
  const out: PlannedOccurrence[] = [];
  let seq: number;
  if (opts.lastSeq === null) {
    const first = nextOccurrence(spec, opts.startOn, calendar);
    if (!first) return [];
    out.push({ seq: first.index, nominalOn: first.nominalOn, dueOn: first.dueOn });
    seq = first.index + 1;
  } else {
    seq = opts.lastSeq + 1;
  }
  const horizon = addMonthsClamped(opts.today, HORIZON_MONTHS);
  for (;;) {
    const nominalOn = nominalDate(spec, seq);
    if (nominalOn === null || compareCivilDates(nominalOn, horizon) > 0) break;
    out.push({
      seq,
      nominalOn,
      dueOn: applyBusinessDayRule(nominalOn, spec.businessDayRule, calendar).dueOn,
    });
    seq += 1;
  }
  return out;
}

/** Recomputes the due date of an existing occurrence (after a holiday list or policy change). */
export function recomputeDueOn(
  nominalOn: CivilDate,
  rule: DeadlineSpec['businessDayRule'],
  calendar: HolidayCalendar,
): CivilDate | null {
  return applyBusinessDayRule(nominalOn, rule, calendar).dueOn;
}
