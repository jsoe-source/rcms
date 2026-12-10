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
