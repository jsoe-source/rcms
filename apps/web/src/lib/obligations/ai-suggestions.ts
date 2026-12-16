/**
 * Obligation highlighting (S7.3, ADR 0034). AI reads a document's clauses and
 * proposes the obligations they create. Each proposal is an `ai_suggestion`
 * (kind `obligation`) tied to its clause. A person with `ai.review` either
 * rejects it or opens it in the obligation form, edits it and saves: only that
 * save creates an obligation (origin `ai_confirmed`), in the same transaction
 * that marks the suggestion accepted (CLAUDE.md rule 1).
 */
import {
  AiUnavailableError,
  getAiSettings,
  isAiFeatureOn,
  type ModelClient,
  OBLIGATION_BATCH_MAX_CHARS,
  obligationExtraction,
  type ObligationExtractionOutput,
  runAi,
} from '@rcms/ai';
import { recordAudit } from '@rcms/audit';
import { aiFeatureOn, findQuote, FREQUENCIES } from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import {
  insertObligation,
  lockNextNumber,
  obligationInput,
  type ObligationInput,
  validate,
} from './service';

const { aiSuggestion, appUser, clause, legalEntity, membership, obligation, person } = schema;
const { sourceDocument } = schema;

export interface Actor {
  tenantId: string;
  userId: string;
}

export class SuggestionError extends Error {
  constructor(readonly problem: 'not_found' | 'no_clauses' | 'decided' | 'stale') {
    super(`Suggestion refused: ${problem}`);
    this.name = 'SuggestionError';
  }
}

/** What the model proposed for one obligation, as stored in `ai_suggestion.payload`. */
export const obligationPayload = z.object({
  title: z.string(),
  summary: z.string(),
  appliesTo: z.string().nullable(),
  frequency: z.enum(FREQUENCIES).nullable(),
  deadlineText: z.string().nullable(),
  evidence: z.string().nullable(),
  quote: z.string(),
});
export type ObligationPayload = z.infer<typeof obligationPayload>;

type ClauseForAi = { id: string; reference: string; heading: string | null; text: string };

/**
 * Groups clauses into batches of at most `maxChars` characters, keeping
 * document order. A single clause longer than that gets a batch of its own.
 */
export function batchClauses<T extends { text: string }>(clauses: readonly T[], maxChars: number) {
  const batches: T[][] = [];
  let current: T[] = [];
  let size = 0;
  for (const c of clauses) {
    if (current.length && size + c.text.length > maxChars) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(c);
    size += c.text.length;
  }
  if (current.length) batches.push(current);
  return batches;
}

/** Runs tasks with at most `limit` at a time, keeping result order. */
async function inPool<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!);
    }
  });
  await Promise.all(workers);
  return results;
}

const pendingFor = (documentId: string) =>
  and(
    eq(aiSuggestion.sourceDocumentId, documentId),
    eq(aiSuggestion.kind, 'obligation'),
    eq(aiSuggestion.status, 'pending'),
    isNull(aiSuggestion.archivedAt),
  );

async function loadDocument(tx: Tx, documentId: string, lock = false) {
  const q = tx
    .select({ id: sourceDocument.id, title: sourceDocument.title, kind: sourceDocument.kind })
    .from(sourceDocument)
    .where(and(eq(sourceDocument.id, documentId), isNull(sourceDocument.archivedAt)));
  const [doc] = await (lock ? q.for('update') : q);
  return doc ?? null;
}

async function activeClauses(tx: Tx, documentId: string): Promise<ClauseForAi[]> {
  return tx
    .select({
      id: clause.id,
      reference: clause.reference,
      heading: clause.heading,
      text: clause.text,
    })
    .from(clause)
    .where(and(eq(clause.documentId, documentId), isNull(clause.archivedAt)))
    .orderBy(asc(clause.position));
}

export type ProposeOutcome =
  | { status: 'ok'; proposed: number; clauses: number; failedBatches: number }
  | { status: 'none_found'; failedBatches: number }
  | { status: 'refused' | 'invalid_output' | 'error' | 'over_cap' };

/**
 * Asks AI which clauses create obligations and stores its proposals, replacing
 * undecided ones for this document. Long documents go in batches (three at a
 * time). Throws AiUnavailableError when AI or obligation_extraction is off.
 */
export async function proposeObligationsWithAi(
  db: Db,
  actor: Actor,
  documentId: string,
  options: { client?: ModelClient } = {},
): Promise<ProposeOutcome> {
  if (!z.uuid().safeParse(documentId).success) throw new SuggestionError('not_found');
  const loaded = await withTenant(db, actor.tenantId, async (tx) => {
    const doc = await loadDocument(tx, documentId);
    if (!doc) return null;
    const [clauses, entities, members, people] = await Promise.all([
      activeClauses(tx, documentId),
      tx
        .select({ sector: legalEntity.sector, regulators: legalEntity.regulators })
        .from(legalEntity)
        .where(isNull(legalEntity.archivedAt)),
      tx
        .select({ name: appUser.fullName })
        .from(membership)
        .innerJoin(appUser, eq(appUser.id, membership.userId)),
      tx.select({ name: person.fullName }).from(person),
    ]);
    const names = [...members, ...people].flatMap((r) => (r.name ? [r.name] : []));
    return { doc, clauses, entities, names };
  });
  if (!loaded) throw new SuggestionError('not_found');
  const { doc, clauses, entities, names } = loaded;
  if (clauses.length === 0) throw new SuggestionError('no_clauses');
  // Checked before any batch runs, so a switched-off feature costs nothing.
  const settings = await getAiSettings(db, actor.tenantId);
  if (!settings.enabled) throw new AiUnavailableError('ai_off');
  if (!aiFeatureOn(settings, 'obligation_extraction')) throw new AiUnavailableError('feature_off');

  const company = {
    sectors: [...new Set(entities.map((e) => e.sector))],
    regulators: [...new Set(entities.flatMap((e) => e.regulators))],
  };
  const keyed = clauses.map((c, i) => ({ ...c, key: `C${i + 1}` }));
  const batches = batchClauses(keyed, OBLIGATION_BATCH_MAX_CHARS);
  const results = await inPool(batches, 3, (batch) =>
    runAi(
      db,
      actor.tenantId,
      obligationExtraction,
      {
        documentId: doc.id,
        title: doc.title,
        documentKind: doc.kind,
        company,
        clauses: batch.map(({ key, reference, heading, text }) => ({
          key,
          reference,
          heading,
          text,
        })),
      },
      { userId: actor.userId, names, client: options.client },
    ),
  );

  const byKey = new Map(keyed.map((c) => [c.key, c]));
  const found: { clauseId: string; payload: ObligationPayload; callId: string }[] = [];
  let failedBatches = 0;
  results.forEach((r, i) => {
    if (r.status !== 'ok') {
      failedBatches++;
      return;
    }
    const allowed = new Set(batches[i]!.map((c) => c.key));
    for (const item of (r.data as ObligationExtractionOutput).clauses) {
      const c = byKey.get(item.key);
      // A key from another batch, or one the model made up, is ignored.
      if (!c || !allowed.has(item.key)) continue;
      for (const o of item.obligations)
        found.push({ clauseId: c.id, payload: o, callId: r.callId });
    }
  });
  if (failedBatches === results.length) {
    const first = results[0]!;
    return { status: first.status as 'refused' | 'invalid_output' | 'error' | 'over_cap' };
  }

  return withTenant(db, actor.tenantId, async (tx) => {
    if (!(await loadDocument(tx, documentId, true))) throw new SuggestionError('not_found');
    await tx.update(aiSuggestion).set({ archivedAt: new Date() }).where(pendingFor(documentId));
    for (const f of found) {
      await tx.insert(aiSuggestion).values({
        tenantId: actor.tenantId,
        kind: 'obligation',
        aiCallId: f.callId,
        sourceDocumentId: documentId,
        clauseId: f.clauseId,
        payload: f.payload,
        createdBy: actor.userId,
      });
    }
    const clauseCount = new Set(found.map((f) => f.clauseId)).size;
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'source_document.ai_obligations_proposed',
      entityType: 'source_document',
      entityId: documentId,
      after: {
        aiCallIds: results.map((r) => r.callId),
        clausesRead: clauses.length,
        proposed: found.length,
        clausesWithObligations: clauseCount,
        failedBatches,
      },
    });
    if (found.length === 0) return { status: 'none_found' as const, failedBatches };
    return { status: 'ok' as const, proposed: found.length, clauses: clauseCount, failedBatches };
  });
}

export interface ReviewSuggestion extends ObligationPayload {
  id: string;
  /** Where the quote sits in the clause text; null if the model changed the words. */
  highlight: { start: number; end: number } | null;
}

export interface ReviewClause {
  id: string;
  reference: string;
  heading: string | null;
  text: string;
  obligationCount: number;
  suggestions: ReviewSuggestion[];
}

/** The review page: clauses with pending proposals, highlighted, plus counts. */
export async function getObligationReview(db: Db, tenantId: string, documentId: string) {
  if (!z.uuid().safeParse(documentId).success) return null;
  const data = await withTenant(db, tenantId, async (tx) => {
    const doc = await loadDocument(tx, documentId);
    if (!doc) return null;
    const clauses = await activeClauses(tx, documentId);
    const pending = await tx
      .select({
        id: aiSuggestion.id,
        clauseId: aiSuggestion.clauseId,
        payload: aiSuggestion.payload,
      })
      .from(aiSuggestion)
      .where(pendingFor(documentId))
      .orderBy(asc(aiSuggestion.id));
    const linked = clauses.length
      ? await tx
          .select({ clauseId: obligation.sourceClauseId })
          .from(obligation)
          .where(
            and(
              inArray(
                obligation.sourceClauseId,
                clauses.map((c) => c.id),
              ),
              isNull(obligation.archivedAt),
            ),
          )
      : [];
    const decided = await tx
      .select({ status: aiSuggestion.status })
      .from(aiSuggestion)
      .where(
        and(
          eq(aiSuggestion.sourceDocumentId, documentId),
          eq(aiSuggestion.kind, 'obligation'),
          inArray(aiSuggestion.status, ['accepted', 'rejected']),
        ),
      );
    return { doc, clauses, pending, linked, decided };
  });
  if (!data) return null;
  const { doc, clauses, pending, linked, decided } = data;

  const obligationsByClause = new Map<string, number>();
  for (const l of linked) {
    if (l.clauseId)
      obligationsByClause.set(l.clauseId, (obligationsByClause.get(l.clauseId) ?? 0) + 1);
  }
  const byClause = new Map<string, ReviewSuggestion[]>();
  for (const s of pending) {
    const parsed = obligationPayload.safeParse(s.payload);
    const c = clauses.find((x) => x.id === s.clauseId);
    if (!parsed.success || !c) continue;
    const list = byClause.get(c.id) ?? [];
    list.push({ id: s.id, ...parsed.data, highlight: findQuote(c.text, parsed.data.quote) });
    byClause.set(c.id, list);
  }
  return {
    document: doc,
    clauseCount: clauses.length,
    aiAvailable: await isAiFeatureOn(db, tenantId, 'obligation_extraction'),
    accepted: decided.filter((d) => d.status === 'accepted').length,
    rejected: decided.filter((d) => d.status === 'rejected').length,
    clauses: clauses
      .filter((c) => byClause.has(c.id))
      .map((c): ReviewClause => ({
        ...c,
        obligationCount: obligationsByClause.get(c.id) ?? 0,
        suggestions: byClause.get(c.id)!,
      })),
  };
}

async function loadPending(tx: Tx, suggestionId: string, lock = false) {
  if (!z.uuid().safeParse(suggestionId).success) return null;
  const q = tx
    .select()
    .from(aiSuggestion)
    .where(
      and(
        eq(aiSuggestion.id, suggestionId),
        eq(aiSuggestion.kind, 'obligation'),
        isNull(aiSuggestion.archivedAt),
      ),
    );
  const [row] = await (lock ? q.for('update') : q);
  return row ?? null;
}

/** Builds the obligation description from a proposal: what, who and the deadline wording. */
export function describeProposal(
  p: ObligationPayload,
  labels: { appliesTo: string; deadline: string },
) {
  return [
    p.summary,
    p.appliesTo ? `${labels.appliesTo}: ${p.appliesTo}` : null,
    p.deadlineText ? `${labels.deadline}: "${p.deadlineText}"` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * A pending proposal as obligation form values. Null if it is not pending
 * (already decided, replaced or not found).
 */
export async function getSuggestionForForm(db: Db, tenantId: string, suggestionId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const row = await loadPending(tx, suggestionId);
    if (!row || row.status !== 'pending' || !row.clauseId || !row.sourceDocumentId) return null;
    const payload = obligationPayload.safeParse(row.payload);
    if (!payload.success) return null;
    const [c] = await tx
      .select({ reference: clause.reference, text: clause.text })
      .from(clause)
      .where(eq(clause.id, row.clauseId));
    return {
      id: row.id,
      documentId: row.sourceDocumentId,
      clauseId: row.clauseId,
      clauseReference: c?.reference ?? null,
      clauseText: c?.text ?? null,
      payload: payload.data,
    };
  });
}

const EDITABLE = ['title', 'description', 'frequency', 'evidenceRequired'] as const;

/**
 * Creates an obligation from a proposal, as edited by the person, and marks the
 * proposal accepted in the same transaction. The obligation starts as a draft
 * with origin `ai_confirmed`; the audit records which proposed fields were changed.
 */
export async function acceptObligationSuggestion(
  db: Db,
  actor: Actor,
  suggestionId: string,
  input: ObligationInput,
  proposedDescription: string,
) {
  const parsed = obligationInput.parse(input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const row = await loadPending(tx, suggestionId, true);
    if (!row) throw new SuggestionError('not_found');
    if (row.status !== 'pending') throw new SuggestionError('decided');
    const payload = obligationPayload.parse(row.payload);
    // The obligation must point to the clause the proposal is about.
    if (parsed.sourceClauseId !== row.clauseId) throw new SuggestionError('stale');
    const data = await validate(tx, parsed);
    const proposed: Record<(typeof EDITABLE)[number], string | null> = {
      title: payload.title,
      description: proposedDescription,
      frequency: payload.frequency,
      evidenceRequired: payload.evidence,
    };
    const changed = EDITABLE.filter((k) => (data[k] ?? null) !== proposed[k]);
    const number = await lockNextNumber(tx, actor.tenantId);
    const created = await insertObligation(tx, actor, data, {
      number,
      origin: 'ai_confirmed',
      audit: { aiSuggestionId: row.id, aiCallId: row.aiCallId },
    });
    await tx
      .update(aiSuggestion)
      .set({
        status: 'accepted',
        decidedBy: actor.userId,
        decidedAt: new Date(),
        decisionNote: changed.length ? `Edited: ${changed.join(', ')}` : null,
        resultEntityType: 'obligation',
        resultEntityId: created.id,
      })
      .where(eq(aiSuggestion.id, row.id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'ai_suggestion.accepted',
      entityType: 'ai_suggestion',
      entityId: row.id,
      before: { status: 'pending' },
      after: {
        status: 'accepted',
        kind: 'obligation',
        obligationId: created.id,
        editedFields: changed,
      },
    });
    return created;
  });
}

/** Rejects a proposal, with an optional reason. Audited. */
export async function rejectObligationSuggestion(
  db: Db,
  actor: Actor,
  suggestionId: string,
  reason: string,
) {
  const note = z.string().trim().max(500).parse(reason) || null;
  return withTenant(db, actor.tenantId, async (tx) => {
    const row = await loadPending(tx, suggestionId, true);
    if (!row) throw new SuggestionError('not_found');
    if (row.status !== 'pending') throw new SuggestionError('decided');
    await tx
      .update(aiSuggestion)
      .set({
        status: 'rejected',
        decidedBy: actor.userId,
        decidedAt: new Date(),
        decisionNote: note,
      })
      .where(eq(aiSuggestion.id, row.id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'ai_suggestion.rejected',
      entityType: 'ai_suggestion',
      entityId: row.id,
      before: { status: 'pending' },
      after: { status: 'rejected', kind: 'obligation', reason: note },
    });
    return row.sourceDocumentId;
  });
}
