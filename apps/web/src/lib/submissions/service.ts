/**
 * Submission packs (S8.3, ADR 0039). Each obligation has a checklist of
 * required items; for each deadline a person ticks the items that are ready,
 * optionally pointing at the evidence file that covers each. AI may suggest
 * items from the source clause; a person picks which to add (CLAUDE.md rule 1).
 * The cover note is an outgoing letter tied to the deadline (letters/outgoing).
 */
import {
  AiUnavailableError,
  getAiSettings,
  type ModelClient,
  requiredItems as requiredItemsTemplate,
  requiredItemsSchema,
  runAi,
} from '@rcms/ai';
import { recordAudit } from '@rcms/audit';
import { aiFeatureOn, canChangeEvidence, findQuote, type Role } from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, asc, desc, eq, inArray, isNull, max } from 'drizzle-orm';
import { z } from 'zod';

const {
  aiSuggestion,
  appUser,
  clause,
  evidence,
  issuer,
  obligation,
  occurrence,
  requiredItem,
  sourceDocument,
  submissionCheck,
} = schema;

export interface SubmissionActor {
  tenantId: string;
  userId: string;
  role: Role;
}

export type SubmissionProblem =
  'invalid' | 'not_found' | 'locked' | 'not_assigned' | 'decided' | 'too_many';

export class SubmissionError extends Error {
  constructor(readonly problem: SubmissionProblem) {
    super(`Submission pack refused: ${problem}`);
    this.name = 'SubmissionError';
  }
}

/** Most required items one obligation can have. */
export const MAX_REQUIRED_ITEMS = 30;

const isId = (v: string) => z.uuid().safeParse(v).success;
const labelInput = z.string().trim().min(1).max(300);

async function loadObligation(tx: Tx, obligationId: string) {
  if (!isId(obligationId)) return null;
  const [row] = await tx
    .select()
    .from(obligation)
    .where(and(eq(obligation.id, obligationId), isNull(obligation.archivedAt)));
  return row ?? null;
}

async function liveItems(tx: Tx, obligationId: string) {
  return tx
    .select()
    .from(requiredItem)
    .where(and(eq(requiredItem.obligationId, obligationId), isNull(requiredItem.archivedAt)))
    .orderBy(asc(requiredItem.position), asc(requiredItem.createdAt));
}

async function insertItems(
  tx: Tx,
  actor: { tenantId: string; userId: string },
  obligationId: string,
  labels: string[],
  aiSuggestionId: string | null,
) {
  const existing = await liveItems(tx, obligationId);
  if (existing.length + labels.length > MAX_REQUIRED_ITEMS) throw new SubmissionError('too_many');
  const [top] = await tx
    .select({ position: max(requiredItem.position) })
    .from(requiredItem)
    .where(eq(requiredItem.obligationId, obligationId));
  let position = top?.position ?? 0;
  const rows = labels.length
    ? await tx
        .insert(requiredItem)
        .values(
          labels.map((label) => ({
            tenantId: actor.tenantId,
            obligationId,
            label,
            position: ++position,
            aiSuggestionId,
            createdBy: actor.userId,
          })),
        )
        .returning()
    : [];
  for (const row of rows) {
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'required_item.created',
      entityType: 'required_item',
      entityId: row.id,
      after: { obligationId, label: row.label, aiSuggestionId },
    });
  }
  return rows;
}

/** The obligation's live required items, in order. */
export async function listRequiredItems(db: Db, tenantId: string, obligationId: string) {
  if (!isId(obligationId)) return [];
  return withTenant(db, tenantId, (tx) => liveItems(tx, obligationId));
}

/** A person adds one required item to an obligation's checklist. */
export async function addRequiredItem(
  db: Db,
  actor: { tenantId: string; userId: string },
  obligationId: string,
  label: unknown,
) {
  const parsed = labelInput.safeParse(label);
  if (!parsed.success) throw new SubmissionError('invalid');
  return withTenant(db, actor.tenantId, async (tx) => {
    if (!(await loadObligation(tx, obligationId))) throw new SubmissionError('not_found');
    const [row] = await insertItems(tx, actor, obligationId, [parsed.data], null);
    return row!;
  });
}

/** Archives a required item; ticks already made for past deadlines stay in history. */
export async function archiveRequiredItem(
  db: Db,
  actor: { tenantId: string; userId: string },
  itemId: string,
) {
  if (!isId(itemId)) throw new SubmissionError('not_found');
  return withTenant(db, actor.tenantId, async (tx) => {
    const [row] = await tx
      .update(requiredItem)
      .set({ archivedAt: new Date(), archivedBy: actor.userId })
      .where(and(eq(requiredItem.id, itemId), isNull(requiredItem.archivedAt)))
      .returning();
    if (!row) throw new SubmissionError('not_found');
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'required_item.archived',
      entityType: 'required_item',
      entityId: row.id,
      before: { obligationId: row.obligationId, label: row.label },
    });
    return row;
  });
}

// ------------------------------------------------ AI suggestions

/** What is stored in `ai_suggestion.payload`: the items, and whether each quote is in the clause. */
export const itemsPayload = z.object({
  answer: requiredItemsSchema,
  quoteFound: z.array(z.boolean()),
});
export type ItemsPayload = z.infer<typeof itemsPayload>;

const pendingItemsFor = (obligationId: string) =>
  and(
    eq(aiSuggestion.obligationId, obligationId),
    eq(aiSuggestion.kind, 'required_items'),
    eq(aiSuggestion.status, 'pending'),
    isNull(aiSuggestion.archivedAt),
  );

export type ItemsOutcome =
  | { status: 'ok'; suggestionId: string }
  | { status: 'refused' | 'invalid_output' | 'error' | 'over_cap' };

/**
 * Asks AI to suggest required items from the obligation's clause and its
 * "evidence required" text. Stores a pending suggestion, replacing an
 * undecided one. Nothing is added until a person picks items.
 */
export async function suggestRequiredItems(
  db: Db,
  actor: { tenantId: string; userId: string },
  obligationId: string,
  options: { client?: ModelClient } = {},
): Promise<ItemsOutcome> {
  const loaded = await withTenant(db, actor.tenantId, async (tx) => {
    const o = await loadObligation(tx, obligationId);
    if (!o) return null;
    const [c] = o.sourceClauseId
      ? await tx
          .select({ heading: clause.heading, text: clause.text })
          .from(clause)
          .where(eq(clause.id, o.sourceClauseId))
      : [];
    const items = await liveItems(tx, obligationId);
    return { o, clause: c ?? null, existing: items.map((i) => i.label) };
  });
  if (!loaded) throw new SubmissionError('not_found');
  const settings = await getAiSettings(db, actor.tenantId);
  if (!settings.enabled) throw new AiUnavailableError('ai_off');
  if (!aiFeatureOn(settings, 'submission_pack')) throw new AiUnavailableError('feature_off');

  const { o, existing } = loaded;
  const c = loaded.clause;
  const result = await runAi(
    db,
    actor.tenantId,
    requiredItemsTemplate,
    {
      obligationId: o.id,
      obligationTitle: o.title,
      evidenceRequired: o.evidenceRequired,
      description: o.description,
      clause: c ? { heading: c.heading ?? o.title, text: c.text } : null,
      existing,
    },
    { userId: actor.userId, client: options.client },
  );
  if (result.status !== 'ok') return { status: result.status };
  const quoteFound = result.data.items.map((i) =>
    i.quote && c ? findQuote(c.text, i.quote) !== null : i.quote === null,
  );
  return withTenant(db, actor.tenantId, async (tx) => {
    if (!(await loadObligation(tx, obligationId))) throw new SubmissionError('not_found');
    await tx
      .update(aiSuggestion)
      .set({ archivedAt: new Date() })
      .where(pendingItemsFor(obligationId));
    const payload: ItemsPayload = { answer: result.data, quoteFound };
    const [row] = await tx
      .insert(aiSuggestion)
      .values({
        tenantId: actor.tenantId,
        kind: 'required_items',
        aiCallId: result.callId,
        obligationId,
        sourceDocumentId: o.sourceDocumentId,
        clauseId: o.sourceClauseId,
        payload,
        createdBy: actor.userId,
      })
      .returning({ id: aiSuggestion.id });
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'obligation.ai_items_suggested',
      entityType: 'obligation',
      entityId: obligationId,
      after: {
        aiCallId: result.callId,
        suggestionId: row!.id,
        items: result.data.items.length,
        quotesNotFound: quoteFound.filter((f) => !f).length,
      },
    });
    return { status: 'ok' as const, suggestionId: row!.id };
  });
}

/** The latest undecided item suggestion for an obligation, or null. */
export async function getPendingItems(db: Db, tenantId: string, obligationId: string) {
  if (!isId(obligationId)) return null;
  const [row] = await withTenant(db, tenantId, (tx) =>
    tx
      .select()
      .from(aiSuggestion)
      .where(pendingItemsFor(obligationId))
      .orderBy(desc(aiSuggestion.createdAt), desc(aiSuggestion.id))
      .limit(1),
  );
  if (!row) return null;
  const payload = itemsPayload.safeParse(row.payload);
  return payload.success ? { id: row.id, createdAt: row.createdAt, ...payload.data } : null;
}

async function loadPendingItems(tx: Tx, suggestionId: string) {
  if (!isId(suggestionId)) return null;
  const [row] = await tx
    .select()
    .from(aiSuggestion)
    .where(
      and(
        eq(aiSuggestion.id, suggestionId),
        eq(aiSuggestion.kind, 'required_items'),
        isNull(aiSuggestion.archivedAt),
      ),
    )
    .for('update');
  if (!row || !row.obligationId) return null;
  const payload = itemsPayload.safeParse(row.payload);
  return payload.success ? { row, obligationId: row.obligationId, payload: payload.data } : null;
}

/**
 * A person adds the suggested items they picked (by position), possibly
 * reworded. The suggestion is accepted; the rest are not added.
 */
export async function acceptRequiredItems(
  db: Db,
  actor: { tenantId: string; userId: string },
  suggestionId: string,
  picked: { index: number; label: string }[],
) {
  return withTenant(db, actor.tenantId, async (tx) => {
    const found = await loadPendingItems(tx, suggestionId);
    if (!found) throw new SubmissionError('not_found');
    if (found.row.status !== 'pending') throw new SubmissionError('decided');
    const count = found.payload.answer.items.length;
    const labels: string[] = [];
    for (const p of picked) {
      const label = labelInput.safeParse(p.label);
      if (!Number.isInteger(p.index) || p.index < 0 || p.index >= count || !label.success) {
        throw new SubmissionError('invalid');
      }
      labels.push(label.data);
    }
    const rows = await insertItems(tx, actor, found.obligationId, labels, suggestionId);
    const edited = picked.filter(
      (p) => p.label.trim() !== found.payload.answer.items[p.index]!.label,
    ).length;
    await tx
      .update(aiSuggestion)
      .set({
        status: 'accepted',
        decidedBy: actor.userId,
        decidedAt: new Date(),
        decisionNote: `Added ${rows.length} of ${count}${edited ? `, ${edited} reworded` : ''}`,
        resultEntityType: 'obligation',
        resultEntityId: found.obligationId,
      })
      .where(eq(aiSuggestion.id, suggestionId));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'obligation.ai_items_accepted',
      entityType: 'obligation',
      entityId: found.obligationId,
      after: { suggestionId, added: rows.length, of: count, reworded: edited },
    });
    return rows;
  });
}

/** A person discards an item suggestion; nothing is added. */
export async function rejectRequiredItems(
  db: Db,
  actor: { tenantId: string; userId: string },
  suggestionId: string,
) {
  await withTenant(db, actor.tenantId, async (tx) => {
    const found = await loadPendingItems(tx, suggestionId);
    if (!found) throw new SubmissionError('not_found');
    if (found.row.status !== 'pending') throw new SubmissionError('decided');
    await tx
      .update(aiSuggestion)
      .set({ status: 'rejected', decidedBy: actor.userId, decidedAt: new Date() })
      .where(eq(aiSuggestion.id, suggestionId));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'obligation.ai_items_rejected',
      entityType: 'obligation',
      entityId: found.obligationId,
      after: { suggestionId },
    });
  });
}

// ------------------------------------------------ the pack for one deadline

/** Locks the deadline and checks the actor may change its checklist now (same rules as evidence). */
async function lockOccurrence(tx: Tx, actor: SubmissionActor, occurrenceId: string) {
  if (!isId(occurrenceId)) throw new SubmissionError('not_found');
  const [row] = await tx
    .select({
      status: occurrence.status,
      obligationId: occurrence.obligationId,
      picUserId: obligation.picUserId,
      backupPicUserId: obligation.backupPicUserId,
    })
    .from(occurrence)
    .innerJoin(obligation, eq(obligation.id, occurrence.obligationId))
    .where(eq(occurrence.id, occurrenceId))
    .for('update');
  if (!row) throw new SubmissionError('not_found');
  if (
    actor.role === 'pic' &&
    actor.userId !== row.picUserId &&
    actor.userId !== row.backupPicUserId
  ) {
    throw new SubmissionError('not_assigned');
  }
  if (!canChangeEvidence(row.status)) throw new SubmissionError('locked');
  return row;
}

/**
 * Ticks (or unticks) one required item for one deadline, with the evidence
 * file that covers it and an optional note. Unticking archives the tick.
 */
export async function setItemCheck(
  db: Db,
  actor: SubmissionActor,
  occurrenceId: string,
  itemId: string,
  input: { checked: boolean; evidenceId?: string | null; note?: string | null },
) {
  const note = input.note?.trim() || null;
  if ((note && note.length > 500) || !isId(itemId)) throw new SubmissionError('invalid');
  const evidenceId = input.evidenceId || null;
  if (evidenceId && !isId(evidenceId)) throw new SubmissionError('invalid');
  return withTenant(db, actor.tenantId, async (tx) => {
    const target = await lockOccurrence(tx, actor, occurrenceId);
    const [item] = await tx
      .select()
      .from(requiredItem)
      .where(
        and(
          eq(requiredItem.id, itemId),
          eq(requiredItem.obligationId, target.obligationId),
          isNull(requiredItem.archivedAt),
        ),
      );
    if (!item) throw new SubmissionError('not_found');
    if (evidenceId) {
      const [file] = await tx
        .select({ id: evidence.id })
        .from(evidence)
        .where(
          and(
            eq(evidence.id, evidenceId),
            eq(evidence.occurrenceId, occurrenceId),
            isNull(evidence.archivedAt),
          ),
        );
      if (!file) throw new SubmissionError('invalid');
    }
    const [live] = await tx
      .select()
      .from(submissionCheck)
      .where(
        and(
          eq(submissionCheck.occurrenceId, occurrenceId),
          eq(submissionCheck.requiredItemId, itemId),
          isNull(submissionCheck.archivedAt),
        ),
      )
      .for('update');
    const same =
      live && live.evidenceId === evidenceId && (live.note ?? null) === note && input.checked;
    if (same || (!live && !input.checked)) return;
    if (live) {
      await tx
        .update(submissionCheck)
        .set({ archivedAt: new Date(), archivedBy: actor.userId })
        .where(eq(submissionCheck.id, live.id));
    }
    if (input.checked) {
      await tx.insert(submissionCheck).values({
        tenantId: actor.tenantId,
        occurrenceId,
        requiredItemId: itemId,
        evidenceId,
        note,
        checkedBy: actor.userId,
      });
    }
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: input.checked ? 'submission_check.checked' : 'submission_check.unchecked',
      entityType: 'occurrence',
      entityId: occurrenceId,
      after: { requiredItemId: itemId, label: item.label, evidenceId, note },
    });
  });
}

/** Everything the submission pack page shows for one deadline. */
export async function getSubmissionPack(db: Db, tenantId: string, occurrenceId: string) {
  if (!isId(occurrenceId)) return null;
  return withTenant(db, tenantId, async (tx) => {
    const [occ] = await tx
      .select({
        id: occurrence.id,
        dueOn: occurrence.dueOn,
        nominalOn: occurrence.nominalOn,
        status: occurrence.status,
        obligationId: occurrence.obligationId,
      })
      .from(occurrence)
      .where(eq(occurrence.id, occurrenceId));
    if (!occ) return null;
    const o = await loadObligation(tx, occ.obligationId);
    if (!o) return null;
    const [regulator] = o.sourceDocumentId
      ? await tx
          .select({ name: issuer.name, shortName: issuer.shortName })
          .from(sourceDocument)
          .innerJoin(issuer, eq(issuer.id, sourceDocument.issuerId))
          .where(eq(sourceDocument.id, o.sourceDocumentId))
      : [];
    const items = await liveItems(tx, o.id);
    const checks = await tx
      .select({
        requiredItemId: submissionCheck.requiredItemId,
        evidenceId: submissionCheck.evidenceId,
        note: submissionCheck.note,
        checkedAt: submissionCheck.checkedAt,
        checkedByName: appUser.fullName,
      })
      .from(submissionCheck)
      .leftJoin(appUser, eq(appUser.id, submissionCheck.checkedBy))
      .where(
        and(eq(submissionCheck.occurrenceId, occurrenceId), isNull(submissionCheck.archivedAt)),
      );
    const files = await tx
      .select({
        id: evidence.id,
        fileName: evidence.fileName,
        description: evidence.description,
      })
      .from(evidence)
      .where(and(eq(evidence.occurrenceId, occurrenceId), isNull(evidence.archivedAt)))
      .orderBy(asc(evidence.createdAt));
    const byItem = new Map(checks.map((c) => [c.requiredItemId, c]));
    const rows = items.map((i) => ({ ...i, check: byItem.get(i.id) ?? null }));
    return {
      occurrence: occ,
      obligation: o,
      regulator: regulator ?? null,
      items: rows,
      evidence: files,
      ready: rows.filter((r) => r.check).length,
    };
  });
}

/** For each deadline, how many of its obligation's live items are ticked, and how many there are. */
export async function packProgress(db: Db, tenantId: string, occurrenceIds: string[]) {
  const result = new Map<string, { ready: number; total: number }>();
  const ids = occurrenceIds.filter(isId);
  if (!ids.length) return result;
  return withTenant(db, tenantId, async (tx) => {
    const rows = await tx
      .select({ occurrenceId: occurrence.id, itemId: requiredItem.id })
      .from(occurrence)
      .innerJoin(
        requiredItem,
        and(
          eq(requiredItem.obligationId, occurrence.obligationId),
          isNull(requiredItem.archivedAt),
        ),
      )
      .where(inArray(occurrence.id, ids));
    const ticked = await tx
      .select({
        occurrenceId: submissionCheck.occurrenceId,
        itemId: submissionCheck.requiredItemId,
      })
      .from(submissionCheck)
      .where(and(inArray(submissionCheck.occurrenceId, ids), isNull(submissionCheck.archivedAt)));
    const done = new Set(ticked.map((r) => `${r.occurrenceId}:${r.itemId}`));
    for (const r of rows) {
      const p = result.get(r.occurrenceId) ?? { ready: 0, total: 0 };
      p.total += 1;
      if (done.has(`${r.occurrenceId}:${r.itemId}`)) p.ready += 1;
      result.set(r.occurrenceId, p);
    }
    return result;
  });
}
