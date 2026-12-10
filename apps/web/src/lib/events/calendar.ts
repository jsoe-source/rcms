/**
 * The regulator calendar (S5.3, ADR 0029): one month of regulator-facing
 * dates. Events on the day they happened, open response deadlines on their
 * due date, and outstanding deadlines of obligations whose source document
 * was issued by a regulator. Read-only.
 */
import { OUTSTANDING_STATUSES } from '@rcms/core';
import { type Db, schema, withTenant } from '@rcms/db';
import { and, asc, eq, gte, inArray, isNull, lte, ne } from 'drizzle-orm';

const { issuer, obligation, occurrence, regulatoryEvent, sourceDocument } = schema;

export type CalendarEntry =
  | {
      type: 'event';
      date: string;
      id: string;
      number: number;
      title: string;
      kind: (typeof regulatoryEvent.$inferSelect)['kind'];
      regulator: string;
    }
  | { type: 'response'; date: string; id: string; number: number; title: string; regulator: string }
  | {
      type: 'deadline';
      date: string;
      id: string;
      number: number;
      title: string;
      regulator: string;
      status: (typeof occurrence.$inferSelect)['status'];
    };

/** Calendar entries between two dates (inclusive), optionally for one regulator. */
export async function calendarEntries(
  db: Db,
  tenantId: string,
  from: string,
  to: string,
  issuerId?: string,
): Promise<CalendarEntry[]> {
  return withTenant(db, tenantId, async (tx) => {
    const regulatorName = issuer.shortName;
    const [events, responses, deadlines] = await Promise.all([
      tx
        .select({
          date: regulatoryEvent.occurredOn,
          id: regulatoryEvent.id,
          number: regulatoryEvent.number,
          title: regulatoryEvent.title,
          kind: regulatoryEvent.kind,
          short: regulatorName,
          name: issuer.name,
        })
        .from(regulatoryEvent)
        .innerJoin(issuer, eq(issuer.id, regulatoryEvent.issuerId))
        .where(
          and(
            isNull(regulatoryEvent.archivedAt),
            gte(regulatoryEvent.occurredOn, from),
            lte(regulatoryEvent.occurredOn, to),
            issuerId ? eq(regulatoryEvent.issuerId, issuerId) : undefined,
          ),
        )
        .orderBy(asc(regulatoryEvent.number)),
      tx
        .select({
          date: regulatoryEvent.respondByOn,
          id: regulatoryEvent.id,
          number: regulatoryEvent.number,
          title: regulatoryEvent.title,
          short: regulatorName,
          name: issuer.name,
        })
        .from(regulatoryEvent)
        .innerJoin(issuer, eq(issuer.id, regulatoryEvent.issuerId))
        .where(
          and(
            isNull(regulatoryEvent.archivedAt),
            ne(regulatoryEvent.status, 'closed'),
            gte(regulatoryEvent.respondByOn, from),
            lte(regulatoryEvent.respondByOn, to),
            issuerId ? eq(regulatoryEvent.issuerId, issuerId) : undefined,
          ),
        )
        .orderBy(asc(regulatoryEvent.number)),
      tx
        .select({
          date: occurrence.dueOn,
          id: obligation.id,
          number: obligation.number,
          title: obligation.title,
          status: occurrence.status,
          short: regulatorName,
          name: issuer.name,
        })
        .from(occurrence)
        .innerJoin(obligation, eq(obligation.id, occurrence.obligationId))
        .innerJoin(sourceDocument, eq(sourceDocument.id, obligation.sourceDocumentId))
        .innerJoin(issuer, eq(issuer.id, sourceDocument.issuerId))
        .where(
          and(
            isNull(obligation.archivedAt),
            ne(obligation.status, 'retired'),
            inArray(occurrence.status, [...OUTSTANDING_STATUSES]),
            gte(occurrence.dueOn, from),
            lte(occurrence.dueOn, to),
            issuerId ? eq(issuer.id, issuerId) : eq(issuer.kind, 'regulator'),
          ),
        )
        .orderBy(asc(obligation.number)),
    ]);
    const regulator = (r: { short: string | null; name: string }) => r.short ?? r.name;
    return [
      ...events.map((e) => ({
        type: 'event' as const,
        date: e.date,
        id: e.id,
        number: e.number,
        title: e.title,
        kind: e.kind,
        regulator: regulator(e),
      })),
      ...responses.map((r) => ({
        type: 'response' as const,
        date: r.date!,
        id: r.id,
        number: r.number,
        title: r.title,
        regulator: regulator(r),
      })),
      ...deadlines.map((d) => ({
        type: 'deadline' as const,
        date: d.date!,
        id: d.id,
        number: d.number,
        title: d.title,
        status: d.status,
        regulator: regulator(d),
      })),
    ];
  });
}
