/**
 * Deadline reminders (M5, S3.1). Deterministic, no I/O (CLAUDE.md rule 2).
 *
 * A reminder schedule is a list of "days before the due date". The company
 * sets one per risk rating; an obligation can override it. There is no
 * built-in schedule: until one is set, nothing is sent.
 */
import { addDays, compareCivilDates, type CivilDate } from './deadlines/civil-date';
import type { RiskRating } from './obligation';

export const MAX_REMINDER_DAYS = 365;
export const MAX_REMINDERS = 10;

/**
 * Reads "30, 7, 1" into [30, 7, 1]: whole days from 0 (the due date itself)
 * to 365, no more than 10, duplicates dropped, largest first. Returns null for
 * anything else. An empty text gives an empty list.
 */
export function parseReminderDays(text: string): number[] | null {
  const parts = text
    .split(/[\s,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const days: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > MAX_REMINDER_DAYS) return null;
    if (!days.includes(n)) days.push(n);
  }
  if (days.length > MAX_REMINDERS) return null;
  return days.sort((a, b) => b - a);
}

/** "30, 7, 1" for a form field. */
export function formatReminderDays(days: readonly number[]): string {
  return [...days].sort((a, b) => b - a).join(', ');
}

/**
 * The schedule that applies to an obligation: its own override when set
 * (an empty override means "no reminders"), else the company schedule for
 * its risk rating, else null (not configured, nothing is sent).
 */
export function resolveReminderDays(
  override: readonly number[] | null,
  companyByRisk: Partial<Record<RiskRating, readonly number[]>>,
  risk: RiskRating,
): readonly number[] | null {
  if (override) return override;
  return companyByRisk[risk] ?? null;
}

/**
 * Which reminder is due today for a deadline, as its "days before" value,
 * or null. It is the closest reminder whose day has come, until the due date
 * itself. Run daily, each reminder fires on its day; if the job missed some
 * days, only the most recent missed reminder fires, not a burst of old ones.
 * The caller records what it sent so a reminder never goes out twice.
 */
export function reminderDueToday(
  dueOn: CivilDate,
  today: CivilDate,
  days: readonly number[],
): number | null {
  if (compareCivilDates(today, dueOn) > 0) return null;
  let due: number | null = null;
  for (const d of days) {
    if (compareCivilDates(addDays(dueOn, -d), today) <= 0 && (due === null || d < due)) due = d;
  }
  return due;
}
