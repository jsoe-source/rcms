/**
 * Regulatory events (M9, S5.1, ADR 0027). Pure rules, no I/O.
 */
export const EVENT_KINDS = ['query', 'examination', 'letter_in', 'letter_out', 'meeting'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const EVENT_STATUSES = ['open', 'waiting_regulator', 'closed'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/** Display code for an event's per-company number, such as EVT-0007. */
export function eventCode(number: number): string {
  return `EVT-${String(number).padStart(4, '0')}`;
}

/** The number in a typed event reference: "EVT-0012", "evt 12" or "EVT12" give 12. */
export function parseEventCode(text: string): number | null {
  const m = /^evt[-\s]?0*(\d{1,9})$/i.exec(text.trim());
  return m ? Number(m[1]) : null;
}

/**
 * Whether `parentId` may become the parent of `eventId`, given each event's
 * current parent. Refuses itself and any of its own descendants (a loop).
 */
export function canLinkParent(
  eventId: string,
  parentId: string,
  parentOf: (id: string) => string | null | undefined,
): boolean {
  let at: string | null | undefined = parentId;
  for (let hops = 0; at && hops < 1000; hops++) {
    if (at === eventId) return false;
    at = parentOf(at);
  }
  return true;
}

// ------------------------------------------------ response deadlines (S5.2)

/** Default response days per event type in Settings: 0 to 365. */
export const MAX_RESPONSE_DAYS = 365;

function epochDay(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}

/**
 * The response date the event form suggests: the event date plus the
 * company's default days for the event type. Only a suggestion; the user
 * types the date from the regulator's letter. Null when no default is set.
 */
export function suggestRespondBy(occurredOn: string, defaultDays: number | null | undefined) {
  if (defaultDays === null || defaultDays === undefined) return null;
  if (!Number.isInteger(defaultDays) || defaultDays < 0 || defaultDays > MAX_RESPONSE_DAYS) {
    return null;
  }
  const d = new Date((epochDay(occurredOn) + defaultDays) * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export type ResponseCountdown =
  | { state: 'none' } // no response deadline
  | { state: 'closed' } // the event is closed: nothing left to count
  | { state: 'due'; days: number } // due in `days` days (0 = today)
  | { state: 'overdue'; days: number }; // `days` days past the deadline

/** How long is left until an event's response deadline, in calendar days. */
export function responseCountdown(
  respondByOn: string | null,
  status: EventStatus,
  today: string,
): ResponseCountdown {
  if (status === 'closed') return { state: 'closed' };
  if (!respondByOn) return { state: 'none' };
  const days = epochDay(respondByOn) - epochDay(today);
  return days >= 0 ? { state: 'due', days } : { state: 'overdue', days: -days };
}

export type FollowUpPrompt =
  | 'log_reply' // a query, examination or letter received has no reply letter logged
  | 'mark_waiting' // the reply went out: the event is waiting for the regulator
  | 'close'; // the regulator answered after the reply: the matter may be closed

/** Event types that usually expect a reply letter from the company. */
/** Event kinds the company answers with a letter (follow-up prompts, S8.2 response letters). */
export const EXPECTS_REPLY: readonly EventKind[] = ['query', 'examination', 'letter_in'];

/**
 * Deterministic next-step prompts for an event, from its type, status and
 * follow-ups. Prompts only: nothing is logged or changed until a user acts.
 */
export function followUpPrompts(
  event: { kind: EventKind; status: EventStatus },
  children: readonly { kind: EventKind; occurredOn: string }[],
): FollowUpPrompt[] {
  if (event.status === 'closed' || !EXPECTS_REPLY.includes(event.kind)) return [];
  const replies = children.filter((c) => c.kind === 'letter_out');
  if (replies.length === 0) return ['log_reply'];
  const lastReply = replies
    .map((r) => r.occurredOn)
    .sort()
    .at(-1)!;
  const answered = children.some((c) => c.kind !== 'letter_out' && c.occurredOn >= lastReply);
  if (answered) return ['close'];
  return event.status === 'open' ? ['mark_waiting'] : [];
}

// ------------------------------------------------ regulator calendar (S5.3)

/** "2027-02" from a typed month, or null when it is not a real month. */
export function parseMonth(text: string | undefined | null): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(text ?? '');
  if (!m) return null;
  const month = Number(m[2]);
  return Number(m[1]) >= 1900 && month >= 1 && month <= 12 ? `${m[1]}-${m[2]}` : null;
}

/** The month before or after `month` ("2027-01" ± 1). */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const index = y * 12 + (m - 1) + by;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/**
 * The weeks of a month view, Monday first, as dates. Days outside the month
 * fill the first and last week. Pure calendar arithmetic in UTC, so the
 * result never depends on the server's time zone.
 */
export function monthGrid(month: string): string[][] {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const first = Date.UTC(y, m - 1, 1);
  const last = Date.UTC(y, m, 0);
  const back = (new Date(first).getUTCDay() + 6) % 7; // days since Monday
  const forward = (7 - new Date(last).getUTCDay()) % 7; // days until Sunday
  const weeks: string[][] = [];
  for (let t = first - back * 86_400_000; t <= last + forward * 86_400_000; t += 86_400_000) {
    if (weeks.length === 0 || weeks.at(-1)!.length === 7) weeks.push([]);
    weeks.at(-1)!.push(new Date(t).toISOString().slice(0, 10));
  }
  return weeks;
}
