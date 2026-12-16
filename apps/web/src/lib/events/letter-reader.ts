/**
 * Regulator letter reader (S7.5, ADR 0036). AI reads a letter attached to a
 * regulatory event and drafts a summary, the reference number, each thing the
 * regulator asks for (with its exact words) and the deadline wording. The
 * draft is an `ai_suggestion` (kind `letter_summary`) and changes nothing.
 * A person with `ai.review` and `obligation.write` reviews it and applies it:
 * only that step updates the event and, through the normal S5.2 flow, its
 * response obligation, in one transaction with the audit (CLAUDE.md rule 1).
 *
 * The model reports the deadline as written ("10 hari kerja sejak tanggal
 * surat"); RCMS counts the days on the company calendar (`countPeriod`), and
 * the person confirms the date (CLAUDE.md rule 2).
 */
import {
  AiUnavailableError,
  getAiSettings,
  LETTER_MAX_CHARS,
  letterSummary,
  letterSummarySchema,
  type LetterSummaryOutput,
  type ModelClient,
  runAi,
} from '@rcms/ai';
import { recordAudit } from '@rcms/audit';
import {
  aiFeatureOn,
  type CivilDate,
  countPeriod,
  type CollectiveLeavePolicy,
  findQuote,
  type HolidayEntry,
  indonesiaCalendar,
} from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { ExtractionError, extractDocumentText, isExtractable } from '@rcms/docs-pipeline';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { ObjectStorage } from '../documents/storage';
import type { Clock } from '../occurrences/service';
import type { EventResponseText } from './response';
import { type Actor, updateEventInTx } from './service';

const { aiSuggestion, appUser, eventFile, issuer, membership, person, regulatoryEvent, tenant } =
  schema;

export type LetterProblem =
  | 'not_found'
  | 'not_extractable'
  | 'file_missing'
  | 'unreadable'
  | 'no_text'
  | 'too_long'
  | 'decided'
  | 'stale';

export class LetterError extends Error {
  constructor(readonly problem: LetterProblem) {
    super(`Letter reader refused: ${problem}`);
    this.name = 'LetterError';
  }
}

/** What is stored in `ai_suggestion.payload`: which file was read, and the model's answer. */
export const letterPayload = z.object({
  fileId: z.uuid(),
  fileName: z.string(),
  answer: letterSummarySchema,
});
export type LetterPayload = z.infer<typeof letterPayload>;

const isId = (v: string) => z.uuid().safeParse(v).success;

async function loadEvent(tx: Tx, eventId: string, lock = false) {
  if (!isId(eventId)) return null;
  const q = tx
    .select()
    .from(regulatoryEvent)
    .where(and(eq(regulatoryEvent.id, eventId), isNull(regulatoryEvent.archivedAt)));
  const [row] = await (lock ? q.for('update') : q);
  return row ?? null;
}

async function loadFile(tx: Tx, eventId: string, fileId: string) {
  if (!isId(fileId)) return null;
  const [row] = await tx
    .select()
    .from(eventFile)
    .where(
      and(eq(eventFile.id, fileId), eq(eventFile.eventId, eventId), isNull(eventFile.archivedAt)),
    );
  return row ?? null;
}

/** The event's files that RCMS can read text from (PDF, Word, plain text), newest first. */
export async function letterFiles(db: Db, tenantId: string, eventId: string) {
  if (!isId(eventId)) return [];
  const rows = await withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: eventFile.id,
        fileName: eventFile.fileName,
        description: eventFile.description,
        mimeType: eventFile.mimeType,
      })
      .from(eventFile)
      .where(and(eq(eventFile.eventId, eventId), isNull(eventFile.archivedAt)))
      .orderBy(desc(eventFile.createdAt)),
  );
  return rows.filter((r) => isExtractable(r.mimeType));
}

/** Reads a letter's text from storage. Nothing is stored; it is read again for review. */
export async function readLetterText(
  storage: ObjectStorage,
  file: { storageKey: string; mimeType: string },
) {
  if (!isExtractable(file.mimeType)) throw new LetterError('not_extractable');
  const bytes = await storage.read(file.storageKey);
  if (!bytes) throw new LetterError('file_missing');
  try {
    const r = await extractDocumentText(bytes, file.mimeType);
    const text = r.pages.join('\n\n').trim();
    if (!text) throw new LetterError('no_text');
    return text;
  } catch (error) {
    if (error instanceof LetterError) throw error;
    if (error instanceof ExtractionError) throw new LetterError('unreadable');
    throw error;
  }
}

const pendingFor = (eventId: string) =>
  and(
    eq(aiSuggestion.regulatoryEventId, eventId),
    eq(aiSuggestion.kind, 'letter_summary'),
    eq(aiSuggestion.status, 'pending'),
    isNull(aiSuggestion.archivedAt),
  );

export type ReadOutcome =
  | { status: 'ok'; suggestionId: string }
  | { status: 'refused' | 'invalid_output' | 'error' | 'over_cap' };

/**
 * Asks AI to read one of the event's files and stores the draft, replacing an
 * undecided one. Throws AiUnavailableError when AI or letter_summary is off,
 * and LetterError when the file cannot be read.
 */
export async function readLetterWithAi(
  db: Db,
  storage: ObjectStorage,
  actor: Actor,
  eventId: string,
  fileId: string,
  options: { client?: ModelClient } = {},
): Promise<ReadOutcome> {
  const loaded = await withTenant(db, actor.tenantId, async (tx) => {
    const event = await loadEvent(tx, eventId);
    if (!event) return null;
    const file = await loadFile(tx, eventId, fileId);
    if (!file) return null;
    const [reg] = await tx
      .select({ name: issuer.name, shortName: issuer.shortName })
      .from(issuer)
      .where(eq(issuer.id, event.issuerId));
    const [members, people] = await Promise.all([
      tx
        .select({ name: appUser.fullName })
        .from(membership)
        .innerJoin(appUser, eq(appUser.id, membership.userId)),
      tx.select({ name: person.fullName }).from(person),
    ]);
    const names = [...members, ...people].flatMap((r) => (r.name ? [r.name] : []));
    return { event, file, reg, names };
  });
  if (!loaded) throw new LetterError('not_found');
  const { event, file, reg, names } = loaded;
  // Checked before reading the file, so a switched-off feature costs nothing.
  const settings = await getAiSettings(db, actor.tenantId);
  if (!settings.enabled) throw new AiUnavailableError('ai_off');
  if (!aiFeatureOn(settings, 'letter_summary')) throw new AiUnavailableError('feature_off');

  const text = await readLetterText(storage, file);
  if (text.length > LETTER_MAX_CHARS) throw new LetterError('too_long');

  const result = await runAi(
    db,
    actor.tenantId,
    letterSummary,
    {
      eventId: event.id,
      eventTitle: event.title,
      regulator: reg ? [reg.shortName, reg.name].filter(Boolean).join(' · ') : 'the regulator',
      fileName: file.fileName,
      text,
    },
    { userId: actor.userId, names, client: options.client },
  );
  if (result.status !== 'ok') return { status: result.status };

  return withTenant(db, actor.tenantId, async (tx) => {
    if (!(await loadEvent(tx, eventId, true))) throw new LetterError('not_found');
    await tx.update(aiSuggestion).set({ archivedAt: new Date() }).where(pendingFor(eventId));
    const payload: LetterPayload = {
      fileId: file.id,
      fileName: file.fileName,
      answer: result.data,
    };
    const [row] = await tx
      .insert(aiSuggestion)
      .values({
        tenantId: actor.tenantId,
        kind: 'letter_summary',
        aiCallId: result.callId,
        regulatoryEventId: eventId,
        payload,
        createdBy: actor.userId,
      })
      .returning({ id: aiSuggestion.id });
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'regulatory_event.ai_letter_read',
      entityType: 'regulatory_event',
      entityId: eventId,
      // Counts and ids only: letter text never goes into the audit log.
      after: {
        aiCallId: result.callId,
        suggestionId: row!.id,
        fileId: file.id,
        asks: result.data.asks.length,
        deadlineFound: result.data.responseDeadline !== null,
      },
    });
    return { status: 'ok' as const, suggestionId: row!.id };
  });
}

/** The due date RCMS proposes from the deadline wording, or why it cannot. */
export type DeadlineProposal =
  | { kind: 'none' }
  | { kind: 'fixed'; date: CivilDate }
  | {
      kind: 'counted';
      date: CivilDate;
      from: CivilDate;
      count: number;
      unit: 'working_days' | 'calendar_days';
      skipped: HolidayEntry[];
      countsFrom: 'letter_date' | 'receipt_date' | 'other' | null;
    }
  | { kind: 'needs_policy' }
  | { kind: 'calendar_missing' }
  | { kind: 'not_countable' };

/**
 * Turns the model's deadline fields into a date, deterministically. Periods are
 * counted from the event date (the date the person logged for the letter);
 * the page says which date was used so the person can correct it.
 */
export function proposeDeadline(
  deadline: LetterSummaryOutput['responseDeadline'],
  eventDate: CivilDate,
  policy: CollectiveLeavePolicy | null,
): DeadlineProposal {
  if (!deadline) return { kind: 'none' };
  if (deadline.fixedDate) {
    return deadline.fixedDate >= eventDate
      ? { kind: 'fixed', date: deadline.fixedDate }
      : { kind: 'not_countable' };
  }
  if (!deadline.count || !deadline.unit) return { kind: 'not_countable' };
  if (deadline.unit === 'working_days' && !policy) return { kind: 'needs_policy' };
  const r = countPeriod(
    eventDate,
    deadline.count,
    deadline.unit,
    indonesiaCalendar(policy ?? 'non_business_day'),
  );
  if (r.status === 'calendar_missing') return { kind: 'calendar_missing' };
  if (r.status !== 'ok') return { kind: 'not_countable' };
  return {
    kind: 'counted',
    date: r.date,
    from: eventDate,
    count: deadline.count,
    unit: deadline.unit,
    skipped: r.skipped,
    countsFrom: deadline.countsFrom,
  };
}

export interface LetterMark {
  start: number;
  end: number;
  kind: 'ask' | 'deadline';
  /** 1-based number of the ask, for the marker on the letter. */
  n?: number;
}

/**
 * The review page: the latest draft for the event (pending, or the last
 * applied one), the letter text with the asks and deadline marked, and the
 * date RCMS proposes. Null when the event has no draft.
 */
export async function getLetterReview(
  db: Db,
  storage: ObjectStorage,
  tenantId: string,
  eventId: string,
) {
  if (!isId(eventId)) return null;
  const loaded = await withTenant(db, tenantId, async (tx) => {
    const event = await loadEvent(tx, eventId);
    if (!event) return null;
    const [row] = await tx
      .select()
      .from(aiSuggestion)
      .where(
        and(
          eq(aiSuggestion.regulatoryEventId, eventId),
          eq(aiSuggestion.kind, 'letter_summary'),
          inArray(aiSuggestion.status, ['pending', 'accepted']),
          isNull(aiSuggestion.archivedAt),
        ),
      )
      .orderBy(desc(aiSuggestion.createdAt), desc(aiSuggestion.id))
      .limit(1);
    if (!row) return { event, row: null, file: null, policy: null };
    const payload = letterPayload.safeParse(row.payload);
    const file = payload.success ? await loadFile(tx, eventId, payload.data.fileId) : null;
    const [t] = await tx.select({ policy: tenant.collectiveLeavePolicy }).from(tenant);
    return { event, row, file, policy: t?.policy ?? null };
  });
  if (!loaded) return null;
  const { event, row, file, policy } = loaded;
  if (!row) return { event, draft: null };
  const payload = letterPayload.safeParse(row.payload);
  if (!payload.success) return { event, draft: null };
  const { answer } = payload.data;

  let text: string | null = null;
  if (file) {
    try {
      text = await readLetterText(storage, file);
    } catch (error) {
      if (!(error instanceof LetterError)) throw error;
    }
  }
  const marks: LetterMark[] = [];
  if (text) {
    answer.asks.forEach((a, i) => {
      const at = findQuote(text, a.quote);
      if (at) marks.push({ ...at, kind: 'ask', n: i + 1 });
    });
    const d = answer.responseDeadline && findQuote(text, answer.responseDeadline.quote);
    if (d) marks.push({ ...d, kind: 'deadline' });
  }
  return {
    event,
    draft: {
      id: row.id,
      status: row.status as 'pending' | 'accepted',
      decidedAt: row.decidedAt,
      fileName: payload.data.fileName,
      fileAvailable: file !== null,
      answer,
      text,
      marks: nonOverlapping(marks),
      /** Asks whose words were not found in the letter (the model changed them). */
      unquotedAsks: answer.asks.flatMap((a, i) =>
        text && findQuote(text, a.quote) ? [] : [i + 1],
      ),
      deadline: proposeDeadline(answer.responseDeadline, event.occurredOn, policy),
    },
  };
}

/** Keeps marks in order and drops any that overlap an earlier one. */
function nonOverlapping(marks: LetterMark[]) {
  const sorted = [...marks].sort((a, b) => a.start - b.start);
  const kept: LetterMark[] = [];
  for (const m of sorted) {
    const last = kept[kept.length - 1];
    if (!last || m.start >= last.end) kept.push(m);
  }
  return kept;
}

/** Splits letter text into plain and marked parts for display. */
export function letterParts(text: string, marks: readonly LetterMark[]) {
  const parts: { text: string; mark: LetterMark | null }[] = [];
  let at = 0;
  for (const m of marks) {
    if (m.start > at) parts.push({ text: text.slice(at, m.start), mark: null });
    parts.push({ text: text.slice(m.start, m.end), mark: m });
    at = m.end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), mark: null });
  return parts;
}

export const applyLetterInput = z.object({
  suggestionId: z.uuid(),
  description: z.string().trim().min(1).max(5000),
  referenceNo: z.string().trim().max(200),
  respondByOn: z.union([z.iso.date(), z.literal('')]),
  responseRisk: z.string(),
});
export type ApplyLetterInput = z.input<typeof applyLetterInput>;

/**
 * Applies a reviewed draft to its event: description, reference number and
 * response deadline (which creates or moves the response obligation, S5.2).
 * Other event fields are kept. The draft is marked accepted in the same
 * transaction; the audit records which proposed values the person changed.
 */
export async function applyLetterSummary(
  db: Db,
  actor: Actor,
  input: ApplyLetterInput,
  text: EventResponseText,
  clock: Clock = {},
) {
  const r = applyLetterInput.safeParse(input);
  if (!r.success) throw new LetterError('stale');
  const data = r.data;
  return withTenant(db, actor.tenantId, async (tx) => {
    const [row] = await tx
      .select()
      .from(aiSuggestion)
      .where(
        and(
          eq(aiSuggestion.id, data.suggestionId),
          eq(aiSuggestion.kind, 'letter_summary'),
          isNull(aiSuggestion.archivedAt),
        ),
      )
      .for('update');
    if (!row || !row.regulatoryEventId) throw new LetterError('not_found');
    if (row.status !== 'pending') throw new LetterError('decided');
    const { answer } = letterPayload.parse(row.payload);
    const event = await loadEvent(tx, row.regulatoryEventId, true);
    if (!event) throw new LetterError('not_found');
    const [t] = await tx.select({ policy: tenant.collectiveLeavePolicy }).from(tenant);
    const proposed = proposeDeadline(answer.responseDeadline, event.occurredOn, t?.policy ?? null);
    const proposedDate =
      proposed.kind === 'fixed' || proposed.kind === 'counted' ? proposed.date : null;

    const { changed } = await updateEventInTx(
      tx,
      actor,
      event.id,
      {
        kind: event.kind,
        issuerId: event.issuerId,
        title: event.title,
        referenceNo: data.referenceNo,
        occurredOn: event.occurredOn,
        legalEntityId: event.legalEntityId,
        internalPicUserId: event.internalPicUserId ?? '',
        regulatorContact: event.regulatorContact ?? '',
        description: data.description,
        parentId: event.parentId ?? '',
        respondByOn: data.respondByOn,
        responseRisk: data.responseRisk,
      },
      text,
      clock,
    );

    const edited = [
      data.description !== answer.summary.trim() ? 'summary' : null,
      data.referenceNo !== (answer.referenceNo ?? '') ? 'referenceNo' : null,
      (data.respondByOn || null) !== proposedDate ? 'respondByOn' : null,
    ].filter((x): x is string => x !== null);
    await tx
      .update(aiSuggestion)
      .set({
        status: 'accepted',
        decidedBy: actor.userId,
        decidedAt: new Date(),
        decisionNote: edited.length ? `edited: ${edited.join(', ')}` : null,
        resultEntityType: 'regulatory_event',
        resultEntityId: event.id,
      })
      .where(eq(aiSuggestion.id, row.id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'regulatory_event.ai_letter_applied',
      entityType: 'regulatory_event',
      entityId: event.id,
      after: {
        suggestionId: row.id,
        aiCallId: row.aiCallId,
        changedFields: [...changed],
        editedFromDraft: edited,
        respondByOn: data.respondByOn || null,
        proposedRespondByOn: proposedDate,
      },
    });
    return { eventId: event.id, changed, edited };
  });
}

/** Discards a draft, with an optional reason. */
export async function rejectLetterSummary(
  db: Db,
  actor: Actor,
  suggestionId: string,
  reason: string,
) {
  if (!isId(suggestionId)) throw new LetterError('not_found');
  return withTenant(db, actor.tenantId, async (tx) => {
    const [row] = await tx
      .select()
      .from(aiSuggestion)
      .where(
        and(
          eq(aiSuggestion.id, suggestionId),
          eq(aiSuggestion.kind, 'letter_summary'),
          isNull(aiSuggestion.archivedAt),
        ),
      )
      .for('update');
    if (!row || !row.regulatoryEventId) throw new LetterError('not_found');
    if (row.status !== 'pending') throw new LetterError('decided');
    const note = reason.trim().slice(0, 500) || null;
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
      action: 'regulatory_event.ai_letter_rejected',
      entityType: 'regulatory_event',
      entityId: row.regulatoryEventId,
      after: { suggestionId: row.id, aiCallId: row.aiCallId, reason: note ? '(given)' : null },
    });
    return row.regulatoryEventId;
  });
}

/**
 * One ask with its own deadline, as values for the obligation form. Works for
 * a pending or applied draft. Null if not found.
 */
export async function getLetterAskForForm(
  db: Db,
  tenantId: string,
  suggestionId: string,
  askNumber: number,
) {
  if (!isId(suggestionId) || !Number.isInteger(askNumber) || askNumber < 1) return null;
  return withTenant(db, tenantId, async (tx) => {
    const [row] = await tx
      .select()
      .from(aiSuggestion)
      .where(
        and(
          eq(aiSuggestion.id, suggestionId),
          eq(aiSuggestion.kind, 'letter_summary'),
          inArray(aiSuggestion.status, ['pending', 'accepted']),
          isNull(aiSuggestion.archivedAt),
        ),
      );
    const payload = row ? letterPayload.safeParse(row.payload) : null;
    if (!row?.regulatoryEventId || !payload?.success) return null;
    const ask = payload.data.answer.asks[askNumber - 1];
    if (!ask) return null;
    const event = await loadEvent(tx, row.regulatoryEventId);
    if (!event) return null;
    return { event, ask };
  });
}

/** For the event page: the latest draft's status and when it was applied, if any. */
export async function letterDraftStatus(db: Db, tenantId: string, eventId: string) {
  if (!isId(eventId)) return null;
  const [row] = await withTenant(db, tenantId, (tx) =>
    tx
      .select({ status: aiSuggestion.status, decidedAt: aiSuggestion.decidedAt })
      .from(aiSuggestion)
      .where(
        and(
          eq(aiSuggestion.regulatoryEventId, eventId),
          eq(aiSuggestion.kind, 'letter_summary'),
          inArray(aiSuggestion.status, ['pending', 'accepted']),
          isNull(aiSuggestion.archivedAt),
        ),
      )
      .orderBy(desc(aiSuggestion.createdAt), desc(aiSuggestion.id))
      .limit(1),
  );
  return row ? { status: row.status as 'pending' | 'accepted', decidedAt: row.decidedAt } : null;
}
