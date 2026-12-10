/**
 * Response deadlines of regulatory events (S5.2, docs/modules/regulatory-events.md,
 * ADR 0028). The deadline is typed per event from the regulator's letter; the
 * company's default days per event type in Settings only prefill the form.
 * A deadline becomes a one-off obligation (origin regulatory_event) owned by
 * the event's internal PIC, so reminders, escalation and evidence work as for
 * any other obligation. Deterministic; every write is audited.
 */
import { recordAudit } from '@rcms/audit';
import {
  activationProblems,
  EVENT_KINDS,
  type EventKind,
  eventCode,
  MAX_RESPONSE_DAYS,
  RISK_RATINGS,
  type RiskRating,
} from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import { finishRenewalInTx, type ObligationRow } from '../documents/renewal';
import {
  activateInTx,
  insertObligations,
  type ParsedInput,
  retireInTx,
  updateObligationInTx,
  validate,
} from '../obligations/service';
import { type Clock, companyPolicy, todayOf } from '../occurrences/service';

const { eventResponseDefault, obligation } = schema;

interface Actor {
  tenantId: string;
  userId: string;
}

/** Words for a new response obligation, in the language of the person saving it. */
export interface EventResponseText {
  title: (code: string, eventTitle: string) => string;
  evidence: string;
}

type EventRow = typeof schema.regulatoryEvent.$inferSelect;

/** The live response obligation of an event, locked for the change. */
export async function liveResponseInTx(
  tx: Tx,
  eventId: string,
): Promise<ObligationRow | undefined> {
  const [row] = await tx
    .select()
    .from(obligation)
    .where(
      and(
        eq(obligation.regulatoryEventId, eventId),
        ne(obligation.status, 'retired'),
        isNull(obligation.archivedAt),
      ),
    )
    .for('update');
  return row;
}

/**
 * Brings an event's response obligation in line with the event: created when
 * a deadline is set, moved when the deadline, PIC or risk changes, retired
 * when the deadline is cleared or the event is closed or archived. `risk` is
 * the rating from the form; when left out (a reopened event) the last
 * response obligation's rating is reused.
 */
export async function syncResponseInTx(
  tx: Tx,
  actor: Actor,
  event: EventRow,
  risk: RiskRating | null,
  text: EventResponseText,
  clock: Clock = {},
) {
  const live = await liveResponseInTx(tx, event.id);
  const tracked = event.respondByOn && event.status !== 'closed' && !event.archivedAt;
  if (!tracked) {
    if (live) await retireInTx(tx, actor, live, 'response_deadline_removed');
    return null;
  }
  let riskRating = risk ?? live?.riskRating ?? null;
  if (!riskRating) {
    const [last] = await tx
      .select({ riskRating: obligation.riskRating })
      .from(obligation)
      .where(eq(obligation.regulatoryEventId, event.id))
      .orderBy(desc(obligation.createdAt))
      .limit(1);
    riskRating = last?.riskRating ?? null;
  }
  // The form asks for a risk rating with every deadline; without one there is nothing to create.
  if (!riskRating) return null;

  const data: ParsedInput = {
    title: live?.title ?? text.title(eventCode(event.number), event.title),
    description: live?.description ?? null,
    legalEntityId: event.legalEntityId,
    sourceDocumentId: null,
    sourceClauseId: null,
    sourceAttachmentId: null,
    departmentId: live?.departmentId ?? null,
    picUserId: event.internalPicUserId,
    backupPicUserId:
      live?.backupPicUserId && live.backupPicUserId !== event.internalPicUserId
        ? live.backupPicUserId
        : null,
    frequency: 'once',
    firstDueOn: event.respondByOn,
    // The date comes from the regulator's letter: it is kept as written.
    businessDayRule: 'keep',
    riskRating,
    evidenceRequired: live?.evidenceRequired ?? text.evidence,
  };
  const validated = await validate(tx, data);
  const policy = await companyPolicy(tx, actor.tenantId);
  let row: ObligationRow;
  if (live) {
    row = await updateObligationInTx(tx, actor, live, validated, clock);
  } else {
    const [created] = await insertObligations(
      tx,
      actor,
      [{ data: validated, audit: { regulatoryEventId: event.id } }],
      'regulatory_event',
    );
    const [linked] = await tx
      .update(obligation)
      .set({ regulatoryEventId: event.id })
      .where(eq(obligation.id, created!.id))
      .returning();
    row = linked!;
  }
  if (
    row.status === 'draft' &&
    !activationProblems(row, { collectiveLeavePolicy: policy }).length
  ) {
    row = await activateInTx(tx, actor, row, policy, todayOf(clock));
  }
  return row;
}

/** Closing an event completes its open response deadline and retires the obligation. */
export async function finishResponseInTx(tx: Tx, actor: Actor, eventId: string) {
  const live = await liveResponseInTx(tx, eventId);
  if (live) {
    await finishRenewalInTx(
      tx,
      actor,
      live,
      'event_closed',
      { regulatoryEventId: eventId },
      'event_closed',
    );
  }
}

// ------------------------------------------------------- company defaults

export const responseDefaultInput = z.object({
  kind: z.enum(EVENT_KINDS),
  days: z.coerce.number().int().min(0).max(MAX_RESPONSE_DAYS),
});

/** Default response days per event type; types without a default are left out. */
export async function listResponseDefaults(
  db: Db,
  tenantId: string,
): Promise<Partial<Record<EventKind, number>>> {
  const rows = await withTenant(db, tenantId, (tx) =>
    tx
      .select({ kind: eventResponseDefault.kind, days: eventResponseDefault.days })
      .from(eventResponseDefault),
  );
  return Object.fromEntries(rows.map((r) => [r.kind, r.days]));
}

/** Sets the default response days for one event type (Settings → Event response times). */
export async function setResponseDefault(db: Db, actor: Actor, input: unknown) {
  const parsed = responseDefaultInput.safeParse(input);
  if (!parsed.success) return { ok: false as const };
  const { kind, days } = parsed.data;
  await withTenant(db, actor.tenantId, async (tx) => {
    const [current] = await tx
      .select()
      .from(eventResponseDefault)
      .where(eq(eventResponseDefault.kind, kind))
      .for('update');
    let id = current?.id;
    if (current) {
      if (current.days === days) return;
      await tx
        .update(eventResponseDefault)
        .set({ days })
        .where(eq(eventResponseDefault.id, current.id));
    } else {
      const [row] = await tx
        .insert(eventResponseDefault)
        .values({ tenantId: actor.tenantId, kind, days, createdBy: actor.userId })
        .returning({ id: eventResponseDefault.id });
      id = row!.id;
    }
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'event_response_default.set',
      entityType: 'event_response_default',
      entityId: id!,
      before: current ? { days: current.days } : undefined,
      after: { kind, days },
    });
  });
  return { ok: true as const };
}

export const responseRisk = z
  .union([z.enum(RISK_RATINGS), z.literal('')])
  .optional()
  .nullable()
  .transform((v) => v || null);
