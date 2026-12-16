/**
 * Regulatory events (M9, S5.1, docs/modules/regulatory-events.md, ADR 0027):
 * one log of queries, examinations, letters in and out, and meetings with
 * regulators. Every write is audited in the same transaction; events are
 * archived, never deleted.
 */
import { recordAudit } from '@rcms/audit';
import {
  canLinkParent,
  EVENT_KINDS,
  EVENT_STATUSES,
  type EventStatus,
  parseEventCode,
} from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { retireInTx } from '../obligations/service';
import { alias } from 'drizzle-orm/pg-core';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  isNotNull,
  isNull,
  lt,
  lte,
  max,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../occurrences/service';
import {
  type EventResponseText,
  finishResponseInTx,
  liveResponseInTx,
  responseRisk,
  syncResponseInTx,
} from './response';

const {
  appUser,
  eventResponseDefault,
  issuer,
  legalEntity,
  membership,
  obligation,
  regulatoryEvent,
} = schema;

export interface Actor {
  tenantId: string;
  userId: string;
}

export type EventProblem =
  | 'invalid' // missing or malformed fields
  | 'not_found' // not in this company, or archived
  | 'entity_required' // the company has several legal entities: choose one
  | 'issuer' // choose an active regulator from Settings → Issuers
  | 'pic' // the internal PIC must be a member of this company
  | 'parent' // the parent must be another active event, without making a loop
  | 'closed_on' // the closing date cannot be before the event date
  | 'respond_by' // the response deadline cannot be before the event date
  | 'response_pic' // a response deadline needs an internal PIC to own it
  | 'response_risk'; // a response deadline needs a risk rating for its obligation

export class EventError extends Error {
  constructor(readonly problem: EventProblem) {
    super(`Regulatory event rejected: ${problem}`);
    this.name = 'EventError';
  }
}

const isId = (v: string) => z.uuid().safeParse(v).success;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);

const optionalId = z
  .union([z.uuid(), z.literal('')])
  .optional()
  .nullable()
  .transform((v) => v || null);

export const eventInput = z.object({
  kind: z.enum(EVENT_KINDS),
  issuerId: z.uuid(),
  title: z.string().trim().min(1).max(300),
  referenceNo: optionalText(200),
  occurredOn: z.iso.date(),
  legalEntityId: optionalId,
  internalPicUserId: optionalId,
  regulatorContact: optionalText(300),
  description: optionalText(5000),
  parentId: optionalId,
  /** The response deadline from the regulator's letter (S5.2). */
  respondByOn: z
    .union([z.iso.date(), z.literal('')])
    .optional()
    .nullable()
    .transform((v) => v || null),
  /** Risk rating of the response obligation; required with a deadline. */
  responseRisk,
});
export type EventInput = z.input<typeof eventInput>;
type ParsedEvent = z.output<typeof eventInput>;

function parse(input: unknown): ParsedEvent {
  const r = eventInput.safeParse(input);
  if (!r.success) throw new EventError('invalid');
  return r.data;
}

/** Checks references and fills the legal entity when the company has only one. */
async function validate(tx: Tx, data: ParsedEvent, eventId: string | null) {
  if (data.respondByOn) {
    if (data.respondByOn < data.occurredOn) throw new EventError('respond_by');
    if (!data.internalPicUserId) throw new EventError('response_pic');
    if (!data.responseRisk) throw new EventError('response_risk');
  }
  const [reg] = await tx
    .select({ id: issuer.id })
    .from(issuer)
    .where(and(eq(issuer.id, data.issuerId), isNull(issuer.archivedAt)));
  if (!reg) throw new EventError('issuer');

  let legalEntityId = data.legalEntityId;
  if (legalEntityId) {
    const [e] = await tx
      .select({ id: legalEntity.id })
      .from(legalEntity)
      .where(and(eq(legalEntity.id, legalEntityId), isNull(legalEntity.archivedAt)));
    if (!e) throw new EventError('invalid');
  } else {
    // A company with exactly one legal entity does not need to choose.
    const entities = await tx
      .select({ id: legalEntity.id })
      .from(legalEntity)
      .where(isNull(legalEntity.archivedAt));
    if (entities.length !== 1) throw new EventError('entity_required');
    legalEntityId = entities[0]!.id;
  }

  if (data.internalPicUserId) {
    const [m] = await tx
      .select({ id: membership.userId })
      .from(membership)
      .where(and(eq(membership.userId, data.internalPicUserId), isNull(membership.archivedAt)));
    if (!m) throw new EventError('pic');
  }

  if (data.parentId) {
    const [parent] = await tx
      .select({ id: regulatoryEvent.id })
      .from(regulatoryEvent)
      .where(and(eq(regulatoryEvent.id, data.parentId), isNull(regulatoryEvent.archivedAt)));
    if (!parent) throw new EventError('parent');
    if (eventId) {
      const links = await tx
        .select({ id: regulatoryEvent.id, parentId: regulatoryEvent.parentId })
        .from(regulatoryEvent);
      const parentOf = new Map(links.map((l) => [l.id, l.parentId]));
      if (!canLinkParent(eventId, data.parentId, (id) => parentOf.get(id))) {
        throw new EventError('parent');
      }
    }
  }
  const { responseRisk: risk, ...fields } = data;
  return { fields: { ...fields, legalEntityId: legalEntityId! }, risk };
}

async function lockNextNumber(tx: Tx, tenantId: string): Promise<number> {
  // Per-tenant numbering: one writer at a time, released at commit.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'rcms.regulatory_event.number:' + tenantId}, 0))`,
  );
  const [last] = await tx.select({ n: max(regulatoryEvent.number) }).from(regulatoryEvent);
  return (last?.n ?? 0) + 1;
}

const TRACKED = [
  'kind',
  'issuerId',
  'title',
  'referenceNo',
  'occurredOn',
  'legalEntityId',
  'internalPicUserId',
  'regulatorContact',
  'description',
  'parentId',
  'respondByOn',
] as const;

/** Logs a new event (status open). */
export async function createEvent(
  db: Db,
  actor: Actor,
  input: unknown,
  text: EventResponseText,
  clock: Clock = {},
) {
  const data = parse(input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const { fields: valid, risk } = await validate(tx, data, null);
    const number = await lockNextNumber(tx, actor.tenantId);
    const [row] = await tx
      .insert(regulatoryEvent)
      .values({ tenantId: actor.tenantId, number, ...valid, createdBy: actor.userId })
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'regulatory_event.created',
      entityType: 'regulatory_event',
      entityId: row!.id,
      // The regulator contact is personal data: the audit notes only that it was set.
      after: {
        number,
        ...Object.fromEntries(TRACKED.map((k) => [k, valid[k]])),
        regulatorContact: valid.regulatorContact ? '(set)' : null,
        description: valid.description ? '(set)' : null,
      },
    });
    await syncResponseInTx(tx, actor, row!, risk, text, clock);
    return row!;
  });
}

async function loadEvent(tx: Tx, id: string) {
  if (!isId(id)) throw new EventError('not_found');
  const [row] = await tx
    .select()
    .from(regulatoryEvent)
    .where(and(eq(regulatoryEvent.id, id), isNull(regulatoryEvent.archivedAt)))
    .for('update');
  if (!row) throw new EventError('not_found');
  return row;
}

const auditValue = (k: (typeof TRACKED)[number], v: unknown) =>
  (k === 'regulatorContact' || k === 'description') && v ? '(set)' : (v ?? null);

/** Edits an event's details; the audit event lists what changed. */
export async function updateEvent(
  db: Db,
  actor: Actor,
  id: string,
  input: unknown,
  text: EventResponseText,
  clock: Clock = {},
) {
  const data = parse(input);
  return withTenant(db, actor.tenantId, async (tx) => {
    return (await updateEventInTx(tx, actor, id, data, text, clock)).event;
  });
}

/** The update itself, for callers that change other records in the same transaction (S7.5). */
export async function updateEventInTx(
  tx: Tx,
  actor: Actor,
  id: string,
  input: unknown,
  text: EventResponseText,
  clock: Clock = {},
) {
  const data = parse(input);
  const current = await loadEvent(tx, id);
  const { fields: valid, risk } = await validate(tx, data, id);
  const changed = TRACKED.filter((k) => (current[k] ?? null) !== (valid[k] ?? null));
  if (changed.length === 0) {
    // The risk rating lives on the response obligation and may change alone.
    await syncResponseInTx(tx, actor, current, risk, text, clock);
    return { event: current, changed };
  }
  const [row] = await tx
    .update(regulatoryEvent)
    .set(Object.fromEntries(changed.map((k) => [k, valid[k]])))
    .where(eq(regulatoryEvent.id, id))
    .returning();
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    action: 'regulatory_event.updated',
    entityType: 'regulatory_event',
    entityId: id,
    before: Object.fromEntries(changed.map((k) => [k, auditValue(k, current[k])])),
    after: Object.fromEntries(changed.map((k) => [k, auditValue(k, valid[k])])),
  });
  await syncResponseInTx(tx, actor, row!, risk, text, clock);
  return { event: row!, changed };
}

export const statusInput = z.object({
  status: z.enum(EVENT_STATUSES),
  /** Required when closing: the day the matter was closed. */
  closedOn: z
    .union([z.iso.date(), z.literal('')])
    .optional()
    .nullable()
    .transform((v) => v || null),
});

/** Moves an event between open, waiting for the regulator and closed. */
export async function setEventStatus(
  db: Db,
  actor: Actor,
  id: string,
  input: unknown,
  text: EventResponseText,
  clock: Clock = {},
) {
  const r = statusInput.safeParse(input);
  if (!r.success) throw new EventError('invalid');
  const { status } = r.data;
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadEvent(tx, id);
    const closedOn = status === 'closed' ? r.data.closedOn : null;
    if (status === 'closed' && !closedOn) throw new EventError('invalid');
    if (closedOn && closedOn < current.occurredOn) throw new EventError('closed_on');
    if (current.status === status && current.closedOn === closedOn) return current;
    const [row] = await tx
      .update(regulatoryEvent)
      .set({ status: status as EventStatus, closedOn })
      .where(eq(regulatoryEvent.id, id))
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'regulatory_event.status_changed',
      entityType: 'regulatory_event',
      entityId: id,
      before: { status: current.status, closedOn: current.closedOn },
      after: { status, closedOn },
    });
    // Closing completes the response deadline; reopening brings it back.
    if (status === 'closed') await finishResponseInTx(tx, actor, id);
    else if (current.status === 'closed')
      await syncResponseInTx(tx, actor, row!, null, text, clock);
    return row!;
  });
}

/** Archives an event logged by mistake. Follow-ups under it keep their own place. */
export async function archiveEvent(db: Db, actor: Actor, id: string) {
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadEvent(tx, id);
    await tx
      .update(regulatoryEvent)
      .set({ archivedAt: new Date() })
      .where(eq(regulatoryEvent.id, id));
    const live = await liveResponseInTx(tx, id);
    if (live) await retireInTx(tx, actor, live, 'event_archived');
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'regulatory_event.archived',
      entityType: 'regulatory_event',
      entityId: id,
      before: { number: current.number, title: current.title, status: current.status },
    });
  });
}

// ---------------------------------------------------------------- reading

export const eventFilters = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  kind: z.enum(EVENT_KINDS).optional().catch(undefined),
  /** "overdue": open events past their response deadline. */
  response: z.enum(['overdue', 'set']).optional().catch(undefined),
  status: z
    .enum([...EVENT_STATUSES, 'not_closed'])
    .optional()
    .catch(undefined),
  issuer: z.uuid().optional().catch(undefined),
  entity: z.uuid().optional().catch(undefined),
  pic: z.uuid().optional().catch(undefined),
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
});
export type EventFilters = z.output<typeof eventFilters>;

export function parseEventFilters(p: Record<string, string | undefined>): EventFilters {
  return eventFilters.parse(
    Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v || undefined])),
  );
}

const pic = alias(appUser, 'pic');

/** Active events, newest first, filtered. */
export async function listEvents(db: Db, tenantId: string, filters: EventFilters, today?: string) {
  const code = filters.q ? parseEventCode(filters.q) : null;
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: regulatoryEvent.id,
        number: regulatoryEvent.number,
        kind: regulatoryEvent.kind,
        title: regulatoryEvent.title,
        referenceNo: regulatoryEvent.referenceNo,
        occurredOn: regulatoryEvent.occurredOn,
        status: regulatoryEvent.status,
        respondByOn: regulatoryEvent.respondByOn,
        parentId: regulatoryEvent.parentId,
        issuerName: issuer.name,
        issuerShortName: issuer.shortName,
        picName: pic.fullName,
        legalEntityName: legalEntity.name,
      })
      .from(regulatoryEvent)
      .innerJoin(issuer, eq(issuer.id, regulatoryEvent.issuerId))
      .innerJoin(legalEntity, eq(legalEntity.id, regulatoryEvent.legalEntityId))
      .leftJoin(pic, eq(pic.id, regulatoryEvent.internalPicUserId))
      .where(
        and(
          isNull(regulatoryEvent.archivedAt),
          filters.kind ? eq(regulatoryEvent.kind, filters.kind) : undefined,
          filters.status === 'not_closed'
            ? ne(regulatoryEvent.status, 'closed')
            : filters.status
              ? eq(regulatoryEvent.status, filters.status)
              : undefined,
          filters.issuer ? eq(regulatoryEvent.issuerId, filters.issuer) : undefined,
          filters.entity ? eq(regulatoryEvent.legalEntityId, filters.entity) : undefined,
          filters.pic ? eq(regulatoryEvent.internalPicUserId, filters.pic) : undefined,
          filters.from ? gte(regulatoryEvent.occurredOn, filters.from) : undefined,
          filters.response
            ? and(isNotNull(regulatoryEvent.respondByOn), ne(regulatoryEvent.status, 'closed'))
            : undefined,
          filters.response === 'overdue' && today
            ? lt(regulatoryEvent.respondByOn, today)
            : undefined,
          filters.to ? lte(regulatoryEvent.occurredOn, filters.to) : undefined,
          filters.q
            ? or(
                ilike(regulatoryEvent.title, `%${filters.q}%`),
                ilike(regulatoryEvent.referenceNo, `%${filters.q}%`),
                code !== null ? eq(regulatoryEvent.number, code) : undefined,
              )
            : undefined,
        ),
      )
      .orderBy(desc(regulatoryEvent.occurredOn), desc(regulatoryEvent.number)),
  );
}

/** One event with its parent and follow-ups. */
export async function getEvent(db: Db, tenantId: string, id: string) {
  if (!isId(id)) return null;
  return withTenant(db, tenantId, async (tx) => {
    const creator = alias(appUser, 'creator');
    const [row] = await tx
      .select({
        event: regulatoryEvent,
        issuerName: issuer.name,
        issuerShortName: issuer.shortName,
        picName: pic.fullName,
        legalEntityName: legalEntity.name,
        createdByName: creator.fullName,
      })
      .from(regulatoryEvent)
      .innerJoin(issuer, eq(issuer.id, regulatoryEvent.issuerId))
      .innerJoin(legalEntity, eq(legalEntity.id, regulatoryEvent.legalEntityId))
      .leftJoin(pic, eq(pic.id, regulatoryEvent.internalPicUserId))
      .leftJoin(creator, eq(creator.id, regulatoryEvent.createdBy))
      .where(eq(regulatoryEvent.id, id));
    if (!row) return null;
    const related = {
      id: regulatoryEvent.id,
      number: regulatoryEvent.number,
      kind: regulatoryEvent.kind,
      title: regulatoryEvent.title,
      occurredOn: regulatoryEvent.occurredOn,
      status: regulatoryEvent.status,
    };
    const [parent] = row.event.parentId
      ? await tx
          .select(related)
          .from(regulatoryEvent)
          .where(
            and(eq(regulatoryEvent.id, row.event.parentId), isNull(regulatoryEvent.archivedAt)),
          )
      : [];
    const children = await tx
      .select(related)
      .from(regulatoryEvent)
      .where(and(eq(regulatoryEvent.parentId, id), isNull(regulatoryEvent.archivedAt)))
      .orderBy(asc(regulatoryEvent.occurredOn), asc(regulatoryEvent.number));
    // The live response obligation (S5.2), if the event has a deadline.
    const [response] = await tx
      .select({
        id: obligation.id,
        number: obligation.number,
        status: obligation.status,
        riskRating: obligation.riskRating,
      })
      .from(obligation)
      .where(
        and(
          eq(obligation.regulatoryEventId, id),
          ne(obligation.status, 'retired'),
          isNull(obligation.archivedAt),
        ),
      );
    const { event, ...names } = row;
    return { ...event, ...names, parent: parent ?? null, children, response: response ?? null };
  });
}

/** Choices for the event form: regulators, legal entities, members, recent events. */
export async function eventFormOptions(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const [issuers, entities, members, events, defaults] = await Promise.all([
      tx
        .select({
          id: issuer.id,
          name: issuer.name,
          shortName: issuer.shortName,
          kind: issuer.kind,
        })
        .from(issuer)
        .where(isNull(issuer.archivedAt))
        .orderBy(asc(issuer.name)),
      tx
        .select({ id: legalEntity.id, name: legalEntity.name })
        .from(legalEntity)
        .where(isNull(legalEntity.archivedAt))
        .orderBy(asc(legalEntity.name)),
      tx
        .select({ id: appUser.id, name: appUser.fullName })
        .from(membership)
        .innerJoin(appUser, eq(appUser.id, membership.userId))
        .where(and(isNull(membership.archivedAt), isNull(appUser.archivedAt)))
        .orderBy(asc(appUser.fullName)),
      tx
        .select({
          id: regulatoryEvent.id,
          number: regulatoryEvent.number,
          title: regulatoryEvent.title,
        })
        .from(regulatoryEvent)
        .where(isNull(regulatoryEvent.archivedAt))
        .orderBy(desc(regulatoryEvent.number))
        .limit(200),
      tx
        .select({ kind: eventResponseDefault.kind, days: eventResponseDefault.days })
        .from(eventResponseDefault),
    ]);
    const responseDefaults: Partial<Record<string, number>> = Object.fromEntries(
      defaults.map((d) => [d.kind, d.days]),
    );
    return { issuers, entities, members, events, responseDefaults };
  });
}
