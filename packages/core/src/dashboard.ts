/**
 * Dashboard buckets (M1, S2.5): which group a deadline falls into, and the
 * counts shown on the Compliance and department dashboards. Pure and
 * deterministic; dates are civil dates in Asia/Jakarta.
 */
import { addDays, compareCivilDates, type CivilDate } from './deadlines';
import type { OccurrenceStatus } from './occurrence';

/**
 * Mutually exclusive groups for an outstanding deadline:
 * - awaiting_approval: the PIC submitted it; a reviewer has to approve or return it.
 * - undated: the holiday list does not cover its year yet, so there is no due date.
 * - overdue: open or in progress, and the due date is before today.
 * - due_7: due today or within the next 7 days.
 * - due_30: due in 8 to 30 days.
 * - later: due after that.
 * Completed, not applicable and cancelled deadlines have no bucket (null).
 */
export const DEADLINE_BUCKETS = [
  'overdue',
  'due_7',
  'due_30',
  'later',
  'awaiting_approval',
  'undated',
] as const;
export type DeadlineBucket = (typeof DEADLINE_BUCKETS)[number];

export const DUE_SOON_DAYS = 7;
export const DUE_MONTH_DAYS = 30;

export function deadlineBucket(
  o: { status: OccurrenceStatus; dueOn: CivilDate | null },
  today: CivilDate,
): DeadlineBucket | null {
  if (o.status === 'submitted') return 'awaiting_approval';
  if (o.status !== 'open' && o.status !== 'in_progress') return null;
  if (o.dueOn === null) return 'undated';
  if (compareCivilDates(o.dueOn, today) < 0) return 'overdue';
  if (compareCivilDates(o.dueOn, addDays(today, DUE_SOON_DAYS)) <= 0) return 'due_7';
  if (compareCivilDates(o.dueOn, addDays(today, DUE_MONTH_DAYS)) <= 0) return 'due_30';
  return 'later';
}

/**
 * The dashboard's headline counts. `within7` and `within30` are cumulative
 * ("due in the next 30 days" includes the next 7), which is how people read
 * them; overdue items are counted only under `overdue`.
 */
export interface DeadlineCounts {
  overdue: number;
  within7: number;
  within30: number;
  awaitingApproval: number;
  undated: number;
  /** Every outstanding deadline, whatever its group. */
  outstanding: number;
}

export const emptyCounts = (): DeadlineCounts => ({
  overdue: 0,
  within7: 0,
  within30: 0,
  awaitingApproval: 0,
  undated: 0,
  outstanding: 0,
});

export function addToCounts(counts: DeadlineCounts, bucket: DeadlineBucket | null): void {
  if (bucket === null) return;
  counts.outstanding += 1;
  if (bucket === 'overdue') counts.overdue += 1;
  if (bucket === 'due_7') counts.within7 += 1;
  if (bucket === 'due_7' || bucket === 'due_30') counts.within30 += 1;
  if (bucket === 'awaiting_approval') counts.awaitingApproval += 1;
  if (bucket === 'undated') counts.undated += 1;
}

export interface GroupCounts extends DeadlineCounts {
  /** null groups deadlines with no department or no PIC. */
  key: string | null;
  label: string | null;
}

/**
 * Counts deadlines overall and per group (department or PIC). Groups are
 * sorted by overdue, then due within 7 days, then name, so the ones needing
 * attention come first.
 */
export function summarizeDeadlines<T extends { status: OccurrenceStatus; dueOn: CivilDate | null }>(
  rows: readonly T[],
  today: CivilDate,
  groupOf?: (row: T) => { key: string | null; label: string | null },
): { total: DeadlineCounts; groups: GroupCounts[] } {
  const total = emptyCounts();
  const groups = new Map<string | null, GroupCounts>();
  for (const row of rows) {
    const bucket = deadlineBucket(row, today);
    if (bucket === null) continue;
    addToCounts(total, bucket);
    if (!groupOf) continue;
    const { key, label } = groupOf(row);
    let group = groups.get(key);
    if (!group) {
      group = { key, label, ...emptyCounts() };
      groups.set(key, group);
    }
    addToCounts(group, bucket);
  }
  const sorted = [...groups.values()].sort(
    (a, b) =>
      b.overdue - a.overdue ||
      b.within7 - a.within7 ||
      Number(a.key === null) - Number(b.key === null) ||
      (a.label ?? '').localeCompare(b.label ?? ''),
  );
  return { total, groups: sorted };
}

/** Deadline list "views" that the dashboard numbers link to. */
export const DEADLINE_VIEWS = [
  'outstanding',
  'overdue',
  'within7',
  'within30',
  'awaiting_approval',
  'undated',
  'closed',
] as const;
export type DeadlineView = (typeof DEADLINE_VIEWS)[number];

export function isDeadlineView(value: unknown): value is DeadlineView {
  return typeof value === 'string' && (DEADLINE_VIEWS as readonly string[]).includes(value);
}

/** Whether a deadline belongs in a list view (the same rules as the counts). */
export function inDeadlineView(
  o: { status: OccurrenceStatus; dueOn: CivilDate | null },
  view: DeadlineView,
  today: CivilDate,
): boolean {
  const bucket = deadlineBucket(o, today);
  switch (view) {
    case 'outstanding':
      return bucket !== null;
    case 'overdue':
      return bucket === 'overdue';
    case 'within7':
      return bucket === 'due_7';
    case 'within30':
      return bucket === 'due_7' || bucket === 'due_30';
    case 'awaiting_approval':
      return bucket === 'awaiting_approval';
    case 'undated':
      return bucket === 'undated';
    case 'closed':
      return o.status === 'completed' || o.status === 'not_applicable';
  }
}
