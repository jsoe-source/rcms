/**
 * Reading a document's text and turning it into clauses (S7.2, ADR 0033).
 *
 * 1. `readDocumentText` extracts the file's text once and stores it.
 * 2. `getClauseSplit` runs the rule-based splitter on the stored text. It is
 *    deterministic, so proposals are recomputed rather than stored.
 * 3. `addSplitClauses` saves the clauses a person ticked.
 * 4. When the rules cannot split a document, `proposeClausesWithAi` asks the
 *    model where clauses start (only if the company switched clause_splitting
 *    on). Its proposals are `ai_suggestion` rows until a person accepts or
 *    rejects them in `decideAiClauses` (CLAUDE.md rule 1).
 *
 * Callers check permissions first: obligation.write for reading and rule-based
 * clauses, ai.review for anything AI.
 */
import { createHash } from 'node:crypto';
import {
  AiUnavailableError,
  CLAUSE_SPLITTING_MAX_CHARS,
  clauseSplitting,
  isAiFeatureOn,
  type ModelClient,
  runAi,
} from '@rcms/ai';
import { recordAudit } from '@rcms/audit';
import {
  canDecideSuggestion,
  cutAtAnchors,
  type ProposedClause,
  sameClauseReference,
  type SplitResult,
  splitIntoClauses,
} from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import {
  ExtractionError,
  extractDocumentText,
  type ExtractionStatus,
  isExtractable,
} from '@rcms/docs-pipeline';
import { and, asc, eq, isNull, max } from 'drizzle-orm';
import { z } from 'zod';
import type { ObjectStorage } from './storage';

const { aiSuggestion, appUser, clause, documentText, membership, person, sourceDocument } = schema;

export interface Actor {
  tenantId: string;
  userId: string;
}

export type TextStatus = ExtractionStatus | 'failed';

export class ClauseSplitError extends Error {
  constructor(
    readonly problem:
      'not_found' | 'not_extractable' | 'no_text' | 'stale' | 'nothing_selected' | 'too_long',
  ) {
    super(`Clause split refused: ${problem}`);
    this.name = 'ClauseSplitError';
  }
}

async function loadDocument(tx: Tx, documentId: string, lock = false) {
  const q = tx
    .select({
      id: sourceDocument.id,
      title: sourceDocument.title,
      mimeType: sourceDocument.mimeType,
      storageKey: sourceDocument.storageKey,
    })
    .from(sourceDocument)
    .where(and(eq(sourceDocument.id, documentId), isNull(sourceDocument.archivedAt)));
  const [doc] = await (lock ? q.for('update') : q);
  return doc ?? null;
}

async function loadText(tx: Tx, documentId: string) {
  const [row] = await tx.select().from(documentText).where(eq(documentText.documentId, documentId));
  return row ?? null;
}

/**
 * Extracts and stores the file's text. Does nothing if text was already read
 * successfully (a file never changes); a failed read is tried again.
 */
export async function readDocumentText(
  db: Db,
  storage: ObjectStorage,
  actor: Actor,
  documentId: string,
): Promise<TextStatus> {
  if (!z.uuid().safeParse(documentId).success) throw new ClauseSplitError('not_found');
  const doc = await withTenant(db, actor.tenantId, (tx) => loadDocument(tx, documentId));
  if (!doc) throw new ClauseSplitError('not_found');
  if (!isExtractable(doc.mimeType)) throw new ClauseSplitError('not_extractable');
  const existing = await withTenant(db, actor.tenantId, (tx) => loadText(tx, documentId));
  if (existing && existing.status !== 'failed') return existing.status;

  // Reading the file happens outside the transaction; it can take a few seconds.
  let values: Omit<typeof documentText.$inferInsert, 'tenantId' | 'documentId'>;
  const bytes = await storage.read(doc.storageKey);
  if (!bytes) {
    values = {
      status: 'failed',
      errorCode: 'file_missing',
      method: null,
      pages: [],
      scannedPages: [],
    };
  } else {
    try {
      const r = await extractDocumentText(bytes, doc.mimeType);
      values = {
        status: r.status,
        method: r.method,
        pages: r.pages,
        scannedPages: r.scannedPages,
        errorCode: null,
      };
    } catch (e) {
      const code = e instanceof ExtractionError ? e.code : 'unreadable';
      values = { status: 'failed', errorCode: code, method: null, pages: [], scannedPages: [] };
    }
  }

  return withTenant(db, actor.tenantId, async (tx) => {
    if (!(await loadDocument(tx, documentId, true))) throw new ClauseSplitError('not_found');
    const current = await loadText(tx, documentId);
    if (current && current.status !== 'failed') return current.status;
    const row = { ...values, extractedAt: new Date(), extractedBy: actor.userId };
    if (current) {
      await tx.update(documentText).set(row).where(eq(documentText.id, current.id));
    } else {
      await tx.insert(documentText).values({ tenantId: actor.tenantId, documentId, ...row });
    }
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'source_document.text_extracted',
      entityType: 'source_document',
      entityId: documentId,
      // Counts only: document text never goes into the audit log.
      after: {
        status: values.status,
        method: values.method ?? null,
        errorCode: values.errorCode ?? null,
        pageCount: values.pages?.length ?? 0,
        scannedPages: values.scannedPages ?? [],
      },
    });
    return values.status;
  });
}

/** Fingerprint of a proposal list, so a form submits against the list it showed. */
export function proposalFingerprint(proposals: readonly ProposedClause[]): string {
  const h = createHash('sha256');
  for (const p of proposals) h.update(`${p.reference}\u0000${p.text}\u0001`);
  return h.digest('hex').slice(0, 32);
}

export interface SplitProposal extends ProposedClause {
  index: number;
  /** An active clause of the document already has this reference. */
  alreadyExists: boolean;
}

export interface PendingAiClause {
  id: string;
  reference: string;
  heading: string | null;
  text: string;
  page: number;
  alreadyExists: boolean;
}

export interface ClauseSplitView {
  document: { id: string; title: string; mimeType: string };
  extractable: boolean;
  text: {
    status: TextStatus;
    errorCode: string | null;
    pageCount: number;
    scannedPages: number[];
    charCount: number;
  } | null;
  split: (Omit<SplitResult, 'clauses'> & { fingerprint: string }) | null;
  proposals: SplitProposal[];
  existingClauseCount: number;
  aiAvailable: boolean;
  aiPending: PendingAiClause[];
}

const aiClausePayload = z.object({
  reference: z.string(),
  heading: z.string().nullable(),
  text: z.string(),
  page: z.number().int(),
});

async function activeReferences(tx: Tx, documentId: string) {
  const rows = await tx
    .select({ reference: clause.reference })
    .from(clause)
    .where(and(eq(clause.documentId, documentId), isNull(clause.archivedAt)));
  return rows.map((r) => r.reference);
}

const exists = (refs: readonly string[], reference: string) =>
  refs.some((r) => sameClauseReference(r, reference));

/** Everything the "Read clauses" page shows. Null if the document is not found. */
export async function getClauseSplit(
  db: Db,
  tenantId: string,
  documentId: string,
): Promise<ClauseSplitView | null> {
  if (!z.uuid().safeParse(documentId).success) return null;
  const view = await withTenant(db, tenantId, async (tx) => {
    const doc = await loadDocument(tx, documentId);
    if (!doc) return null;
    const text = await loadText(tx, documentId);
    const refs = await activeReferences(tx, documentId);
    const pending = await tx
      .select({ id: aiSuggestion.id, payload: aiSuggestion.payload })
      .from(aiSuggestion)
      .where(
        and(
          eq(aiSuggestion.sourceDocumentId, documentId),
          eq(aiSuggestion.kind, 'clause_boundary'),
          eq(aiSuggestion.status, 'pending'),
          isNull(aiSuggestion.archivedAt),
        ),
      )
      .orderBy(asc(aiSuggestion.id));
    return { doc, text, refs, pending };
  });
  if (!view) return null;
  const { doc, text, refs, pending } = view;

  const usable = text && (text.status === 'ok' || text.status === 'partial_scan');
  const result = usable ? splitIntoClauses(text.pages) : null;
  const aiAvailable = usable ? await isAiFeatureOn(db, tenantId, 'clause_splitting') : false;

  return {
    document: { id: doc.id, title: doc.title, mimeType: doc.mimeType },
    extractable: isExtractable(doc.mimeType),
    text: text
      ? {
          status: text.status,
          errorCode: text.errorCode,
          pageCount: text.pages.length,
          scannedPages: text.scannedPages,
          charCount: text.pages.reduce((n, p) => n + p.length, 0),
        }
      : null,
    split: result
      ? {
          version: result.version,
          structure: result.structure,
          confidence: result.confidence,
          issues: result.issues,
          fingerprint: proposalFingerprint(result.clauses),
        }
      : null,
    proposals: (result?.clauses ?? []).map((c, index) => ({
      ...c,
      index,
      alreadyExists: exists(refs, c.reference),
    })),
    existingClauseCount: refs.length,
    aiAvailable,
    aiPending: pending.flatMap((s) => {
      const p = aiClausePayload.safeParse(s.payload);
      return p.success
        ? [{ id: s.id, ...p.data, alreadyExists: exists(refs, p.data.reference) }]
        : [];
    }),
  };
}

async function insertClauses(
  tx: Tx,
  actor: Actor,
  documentId: string,
  clauses: readonly ProposedClause[],
  source: Record<string, unknown>,
) {
  const [last] = await tx
    .select({ position: max(clause.position) })
    .from(clause)
    .where(eq(clause.documentId, documentId));
  let position = last?.position ?? 0;
  const ids: string[] = [];
  for (const c of clauses) {
    position += 1;
    const [row] = await tx
      .insert(clause)
      .values({
        tenantId: actor.tenantId,
        documentId,
        reference: c.reference,
        heading: c.heading,
        text: c.text,
        position,
        createdBy: actor.userId,
      })
      .returning({ id: clause.id });
    ids.push(row!.id);
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'clause.created',
      entityType: 'clause',
      entityId: row!.id,
      after: { documentId, reference: c.reference, heading: c.heading, position, ...source },
    });
  }
  return ids;
}

export const addSplitClausesInput = z.object({
  documentId: z.uuid(),
  fingerprint: z.string().min(1).max(64),
  picks: z.array(z.coerce.number().int().min(0)).max(5_000),
});

/**
 * Saves the rule-based clauses a person ticked, after the existing clauses.
 * Refuses ('stale') if the proposals changed since the page was shown.
 * Clauses whose reference already exists are skipped, never overwritten.
 */
export async function addSplitClauses(
  db: Db,
  actor: Actor,
  input: z.input<typeof addSplitClausesInput>,
): Promise<number> {
  const c = addSplitClausesInput.parse(input);
  return withTenant(db, actor.tenantId, async (tx) => {
    if (!(await loadDocument(tx, c.documentId, true))) throw new ClauseSplitError('not_found');
    const text = await loadText(tx, c.documentId);
    if (!text || (text.status !== 'ok' && text.status !== 'partial_scan')) {
      throw new ClauseSplitError('no_text');
    }
    const result = splitIntoClauses(text.pages);
    if (proposalFingerprint(result.clauses) !== c.fingerprint) throw new ClauseSplitError('stale');
    const refs = await activeReferences(tx, c.documentId);
    const picked = new Set(c.picks);
    const chosen = result.clauses.filter((p, i) => picked.has(i) && !exists(refs, p.reference));
    if (chosen.length === 0) throw new ClauseSplitError('nothing_selected');
    await insertClauses(tx, actor, c.documentId, chosen, {
      source: 'rule_split',
      splitterVersion: result.version,
      structure: result.structure,
    });
    return chosen.length;
  });
}

/** Names of the company's members and staff, masked before text goes to a model. */
async function knownNames(tx: Tx) {
  const [members, people] = await Promise.all([
    tx
      .select({ name: appUser.fullName })
      .from(membership)
      .innerJoin(appUser, eq(appUser.id, membership.userId)),
    tx.select({ name: person.fullName }).from(person),
  ]);
  return [...members, ...people].map((r) => r.name).filter((n): n is string => Boolean(n));
}

export type AiProposalOutcome =
  | { status: 'ok'; proposed: number; missing: number }
  | { status: 'refused' | 'invalid_output' | 'error' | 'over_cap' | 'empty' };

/**
 * Asks the model where the document's clauses start and stores the result as
 * pending suggestions, replacing earlier pending ones for this document.
 * Throws AiUnavailableError when AI or the clause_splitting switch is off.
 */
export async function proposeClausesWithAi(
  db: Db,
  actor: Actor,
  documentId: string,
  options: { client?: ModelClient } = {},
): Promise<AiProposalOutcome> {
  if (!z.uuid().safeParse(documentId).success) throw new ClauseSplitError('not_found');
  const loaded = await withTenant(db, actor.tenantId, async (tx) => {
    const doc = await loadDocument(tx, documentId);
    const text = doc ? await loadText(tx, documentId) : null;
    return doc ? { doc, text, names: await knownNames(tx) } : null;
  });
  if (!loaded) throw new ClauseSplitError('not_found');
  const { doc, text, names } = loaded;
  if (!text || (text.status !== 'ok' && text.status !== 'partial_scan')) {
    throw new ClauseSplitError('no_text');
  }
  const joined = text.pages.join('\n\n');
  if (joined.length > CLAUSE_SPLITTING_MAX_CHARS) throw new ClauseSplitError('too_long');
  if (!(await isAiFeatureOn(db, actor.tenantId, 'clause_splitting'))) {
    throw new AiUnavailableError('feature_off');
  }

  const result = await runAi(
    db,
    actor.tenantId,
    clauseSplitting,
    { documentId: doc.id, title: doc.title, text: joined },
    { userId: actor.userId, names, client: options.client },
  );
  if (result.status !== 'ok') return { status: result.status };

  const { clauses, missing } = cutAtAnchors(text.pages, result.data.clauses);
  return withTenant(db, actor.tenantId, async (tx) => {
    if (!(await loadDocument(tx, documentId, true))) throw new ClauseSplitError('not_found');
    // A new run replaces suggestions nobody decided on yet.
    await tx
      .update(aiSuggestion)
      .set({ archivedAt: new Date() })
      .where(
        and(
          eq(aiSuggestion.sourceDocumentId, documentId),
          eq(aiSuggestion.kind, 'clause_boundary'),
          eq(aiSuggestion.status, 'pending'),
          isNull(aiSuggestion.archivedAt),
        ),
      );
    for (const c of clauses) {
      await tx.insert(aiSuggestion).values({
        tenantId: actor.tenantId,
        kind: 'clause_boundary',
        aiCallId: result.callId,
        sourceDocumentId: documentId,
        payload: c,
        createdBy: actor.userId,
      });
    }
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'source_document.ai_clauses_proposed',
      entityType: 'source_document',
      entityId: documentId,
      after: { aiCallId: result.callId, proposed: clauses.length, notFound: missing.length },
    });
    if (clauses.length === 0) return { status: 'empty' as const };
    return { status: 'ok' as const, proposed: clauses.length, missing: missing.length };
  });
}

export const decideAiClausesInput = z.object({
  documentId: z.uuid(),
  /** Pending suggestions shown on the page; ticked ones are accepted, the rest rejected. */
  shown: z.array(z.uuid()).min(1).max(1_000),
  accept: z.array(z.uuid()).max(1_000),
});

/**
 * Accepts the AI-proposed clauses a person ticked (creating clauses) and
 * rejects the rest of those shown. Each decision is audited.
 */
export async function decideAiClauses(
  db: Db,
  actor: Actor,
  input: z.input<typeof decideAiClausesInput>,
): Promise<{ accepted: number; rejected: number }> {
  const c = decideAiClausesInput.parse(input);
  const accept = new Set(c.accept);
  return withTenant(db, actor.tenantId, async (tx) => {
    if (!(await loadDocument(tx, c.documentId, true))) throw new ClauseSplitError('not_found');
    const rows = await tx
      .select()
      .from(aiSuggestion)
      .where(
        and(
          eq(aiSuggestion.sourceDocumentId, c.documentId),
          eq(aiSuggestion.kind, 'clause_boundary'),
          isNull(aiSuggestion.archivedAt),
        ),
      )
      .orderBy(asc(aiSuggestion.id))
      .for('update');
    const shown = rows.filter((r) => c.shown.includes(r.id));
    if (
      shown.length !== new Set(c.shown).size ||
      shown.some((r) => !canDecideSuggestion(r.status))
    ) {
      throw new ClauseSplitError('stale');
    }
    const refs = await activeReferences(tx, c.documentId);
    const now = new Date();
    let accepted = 0;
    let rejected = 0;
    for (const s of shown) {
      const payload = aiClausePayload.parse(s.payload);
      const take = accept.has(s.id) && !exists(refs, payload.reference);
      let clauseId: string | null = null;
      if (take) {
        const created = await insertClauses(tx, actor, c.documentId, [payload], {
          source: 'ai_suggestion',
          aiSuggestionId: s.id,
        });
        clauseId = created[0] ?? null;
        refs.push(payload.reference);
        accepted++;
      } else {
        rejected++;
      }
      await tx
        .update(aiSuggestion)
        .set({
          status: take ? 'accepted' : 'rejected',
          decidedBy: actor.userId,
          decidedAt: now,
          resultEntityType: take ? 'clause' : null,
          resultEntityId: clauseId,
        })
        .where(eq(aiSuggestion.id, s.id));
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: take ? 'ai_suggestion.accepted' : 'ai_suggestion.rejected',
        entityType: 'ai_suggestion',
        entityId: s.id,
        before: { status: 'pending' },
        after: {
          status: take ? 'accepted' : 'rejected',
          kind: 'clause_boundary',
          reference: payload.reference,
          clauseId,
        },
      });
    }
    return { accepted, rejected };
  });
}
