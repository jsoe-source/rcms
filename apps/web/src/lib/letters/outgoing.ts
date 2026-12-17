/**
 * Outgoing letters (S8.2, ADR 0038): the company's response to a regulatory
 * event, or the cover note sent with a submission for one deadline (S8.3,
 * ADR 0039). A person creates, edits and finalizes the letter. AI may only draft
 * the body, as an `ai_suggestion` of kind `letter_body`; a person inserts it
 * (or not) and edits it (CLAUDE.md rule 1). Finalizing takes the next number
 * from a per-entity, per-year counter and locks the letter. RCMS never sends
 * a letter: a person sends the signed copy and logs it as a child event.
 */
import {
  AiUnavailableError,
  getAiSettings,
  LETTER_BODY_MAX_CHARS,
  letterBody,
  letterBodySchema,
  type LetterBodyOutput,
  type LetterBodySource,
  type ModelClient,
  runAi,
} from '@rcms/ai';
import { recordAudit } from '@rcms/audit';
import {
  aiFeatureOn,
  attachmentLine,
  bodyParagraphs,
  coverNoteBody,
  buildLetter,
  type CivilDate,
  EXPECTS_REPLY,
  finalizeProblems,
  formatLetterDate,
  formatLetterNumber,
  joinParagraphs,
  type LetterLanguage,
  type LetterLayout,
  LETTER_LANGUAGES,
  textLines,
} from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { ObjectStorage } from '../documents/storage';
import { letterPayload, LetterError, readLetterText } from '../events/letter-reader';
import type { Actor } from '../events/service';
import { type Clock, todayOf } from '../occurrences/service';
import { letterTemplateInTx, type LetterTemplate } from './templates';

const {
  aiSuggestion,
  appUser,
  eventFile,
  evidence,
  issuer,
  letterNumberCounter,
  membership,
  obligation,
  occurrence,
  outgoingLetter,
  person,
  regulatoryEvent,
  requiredItem,
  sourceDocument,
} = schema;

export type OutgoingProblem =
  | 'not_found'
  | 'invalid'
  | 'no_template'
  | 'not_draft'
  | 'empty_body'
  | 'placeholders'
  | 'number_taken'
  | 'too_long'
  | 'decided'
  | 'wrong_kind';

export class OutgoingLetterError extends Error {
  constructor(
    readonly problem: OutgoingProblem,
    readonly placeholders: string[] = [],
  ) {
    super(`Outgoing letter refused: ${problem}`);
    this.name = 'OutgoingLetterError';
  }
}

const isId = (v: string) => z.uuid().safeParse(v).success;

const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);

export const letterFieldsInput = z.object({
  subject: z.string().trim().min(1).max(500),
  addressee: z.string().trim().min(1).max(1000),
  attachment: optional(300),
  body: z
    .string()
    .max(30000)
    .transform((v) => joinParagraphs(bodyParagraphs(v))),
  cc: optional(1000),
  signatoryName: optional(200),
  signatoryTitle: optional(200),
});
export type LetterFieldsInput = z.input<typeof letterFieldsInput>;

const FIELDS = [
  'subject',
  'addressee',
  'attachment',
  'body',
  'cc',
  'signatoryName',
  'signatoryTitle',
] as const;

async function loadEvent(tx: Tx, eventId: string) {
  if (!isId(eventId)) return null;
  const [row] = await tx
    .select({
      id: regulatoryEvent.id,
      number: regulatoryEvent.number,
      kind: regulatoryEvent.kind,
      title: regulatoryEvent.title,
      referenceNo: regulatoryEvent.referenceNo,
      occurredOn: regulatoryEvent.occurredOn,
      description: regulatoryEvent.description,
      regulatorContact: regulatoryEvent.regulatorContact,
      legalEntityId: regulatoryEvent.legalEntityId,
      issuerId: regulatoryEvent.issuerId,
      issuerName: issuer.name,
      issuerShortName: issuer.shortName,
    })
    .from(regulatoryEvent)
    .innerJoin(issuer, eq(issuer.id, regulatoryEvent.issuerId))
    .where(and(eq(regulatoryEvent.id, eventId), isNull(regulatoryEvent.archivedAt)));
  return row ?? null;
}

/**
 * One deadline with what a cover note needs: the obligation, the regulator
 * (the issuer of the obligation's source document, else of its regulatory
 * event) and the obligation's required items.
 */
async function loadCover(tx: Tx, occurrenceId: string) {
  if (!isId(occurrenceId)) return null;
  const [row] = await tx
    .select({
      id: occurrence.id,
      dueOn: occurrence.dueOn,
      status: occurrence.status,
      obligationId: obligation.id,
      obligationTitle: obligation.title,
      legalEntityId: obligation.legalEntityId,
      sourceDocumentId: obligation.sourceDocumentId,
      regulatoryEventId: obligation.regulatoryEventId,
    })
    .from(occurrence)
    .innerJoin(obligation, eq(obligation.id, occurrence.obligationId))
    .where(and(eq(occurrence.id, occurrenceId), isNull(obligation.archivedAt)));
  if (!row) return null;
  const regulatorCols = { id: issuer.id, name: issuer.name, shortName: issuer.shortName };
  const [fromDocument] = row.sourceDocumentId
    ? await tx
        .select(regulatorCols)
        .from(sourceDocument)
        .innerJoin(issuer, eq(issuer.id, sourceDocument.issuerId))
        .where(eq(sourceDocument.id, row.sourceDocumentId))
    : [];
  const [fromEvent] =
    !fromDocument && row.regulatoryEventId
      ? await tx
          .select(regulatorCols)
          .from(regulatoryEvent)
          .innerJoin(issuer, eq(issuer.id, regulatoryEvent.issuerId))
          .where(eq(regulatoryEvent.id, row.regulatoryEventId))
      : [];
  const items = await tx
    .select({ id: requiredItem.id, label: requiredItem.label })
    .from(requiredItem)
    .where(and(eq(requiredItem.obligationId, row.obligationId), isNull(requiredItem.archivedAt)))
    .orderBy(asc(requiredItem.position), asc(requiredItem.createdAt));
  return { ...row, regulator: fromDocument ?? fromEvent ?? null, items };
}

async function loadLetter(tx: Tx, letterId: string, lock = false) {
  if (!isId(letterId)) return null;
  const q = tx
    .select()
    .from(outgoingLetter)
    .where(and(eq(outgoingLetter.id, letterId), isNull(outgoingLetter.archivedAt)));
  const [row] = await (lock ? q.for('update') : q);
  return row ?? null;
}

export type OutgoingLetterRow = typeof outgoingLetter.$inferSelect;

/** Starting values for a new response letter; anything unknown is a visible placeholder. */
export function responseDefaults(
  event: NonNullable<Awaited<ReturnType<typeof loadEvent>>>,
  language: LetterLanguage,
) {
  const id = language === 'id';
  const ref = event.referenceNo ?? (id ? '[nomor surat]' : '[letter number]');
  const date = formatLetterDate(event.occurredOn as CivilDate, language);
  return {
    subject: id ? `Tanggapan atas Surat Nomor ${ref}` : `Response to Letter No. ${ref}`,
    addressee: [
      event.regulatorContact?.trim() || (id ? '[Nama dan jabatan penerima]' : '[Recipient]'),
      event.issuerName,
      id ? '[Alamat]' : '[Address]',
    ].join('\n'),
    body: id
      ? `Menunjuk surat ${event.issuerShortName ?? event.issuerName} Nomor ${ref} tanggal ${date} perihal ${event.title}, bersama ini kami sampaikan hal-hal sebagai berikut.\n\n[Isi tanggapan]\n\nDemikian kami sampaikan. Atas perhatian Bapak/Ibu, kami ucapkan terima kasih.`
      : `With reference to the letter from ${event.issuerShortName ?? event.issuerName} No. ${ref} dated ${date} regarding ${event.title}, we respond as follows.\n\n[Response]\n\nThank you for your attention.`,
  };
}

/**
 * Starts a response letter for an event in the chosen language, from the
 * legal entity's template. Refuses when there is no template yet.
 */
export async function createResponseLetter(
  db: Db,
  actor: Actor,
  eventId: string,
  language: unknown,
): Promise<OutgoingLetterRow> {
  const lang = z.enum(LETTER_LANGUAGES).safeParse(language);
  if (!lang.success) throw new OutgoingLetterError('invalid');
  return withTenant(db, actor.tenantId, async (tx) => {
    const event = await loadEvent(tx, eventId);
    if (!event) throw new OutgoingLetterError('not_found');
    if (!EXPECTS_REPLY.includes(event.kind)) throw new OutgoingLetterError('wrong_kind');
    const template = await letterTemplateInTx(tx, event.legalEntityId, lang.data);
    if (!template) throw new OutgoingLetterError('no_template');
    const d = responseDefaults(event, lang.data);
    const [row] = await tx
      .insert(outgoingLetter)
      .values({
        tenantId: actor.tenantId,
        regulatoryEventId: event.id,
        legalEntityId: event.legalEntityId,
        language: lang.data,
        ...d,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'outgoing_letter.created',
      entityType: 'outgoing_letter',
      entityId: row!.id,
      after: { regulatoryEventId: event.id, language: lang.data },
    });
    return row!;
  });
}

/** Starting values for a cover note, written by code from the required items. */
export function coverDefaults(
  cover: NonNullable<Awaited<ReturnType<typeof loadCover>>>,
  language: LetterLanguage,
) {
  const id = language === 'id';
  const labels = cover.items.map((i) => i.label);
  return {
    subject: id ? `Penyampaian ${cover.obligationTitle}` : `Submission: ${cover.obligationTitle}`,
    addressee: [
      id ? '[Nama dan jabatan penerima]' : '[Recipient]',
      cover.regulator?.name ?? (id ? '[Nama instansi]' : '[Organization]'),
      id ? '[Alamat]' : '[Address]',
    ].join('\n'),
    attachment: labels.length ? attachmentLine(labels.length, language) : null,
    body: coverNoteBody(language, {
      obligationTitle: cover.obligationTitle,
      dueOn: (cover.dueOn as CivilDate | null) ?? null,
      items: labels,
    }),
  };
}

/**
 * Starts a cover note for one deadline in the chosen language, from the
 * obligation's legal entity template. Refuses when there is no template yet.
 */
export async function createCoverNote(
  db: Db,
  actor: Actor,
  occurrenceId: string,
  language: unknown,
): Promise<OutgoingLetterRow> {
  const lang = z.enum(LETTER_LANGUAGES).safeParse(language);
  if (!lang.success) throw new OutgoingLetterError('invalid');
  return withTenant(db, actor.tenantId, async (tx) => {
    const cover = await loadCover(tx, occurrenceId);
    if (!cover) throw new OutgoingLetterError('not_found');
    const template = await letterTemplateInTx(tx, cover.legalEntityId, lang.data);
    if (!template) throw new OutgoingLetterError('no_template');
    const [row] = await tx
      .insert(outgoingLetter)
      .values({
        tenantId: actor.tenantId,
        occurrenceId: cover.id,
        legalEntityId: cover.legalEntityId,
        language: lang.data,
        ...coverDefaults(cover, lang.data),
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'outgoing_letter.created',
      entityType: 'outgoing_letter',
      entityId: row!.id,
      after: { occurrenceId: cover.id, language: lang.data, items: cover.items.length },
    });
    return row!;
  });
}

/**
 * Saves a person's edits to a draft letter. The audit records which fields
 * changed; the body is recorded by length only, never its text.
 */
export async function updateLetter(
  db: Db,
  actor: Actor,
  letterId: string,
  input: unknown,
): Promise<OutgoingLetterRow> {
  const r = letterFieldsInput.safeParse(input);
  if (!r.success) throw new OutgoingLetterError('invalid');
  const values = r.data;
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadLetter(tx, letterId, true);
    if (!current) throw new OutgoingLetterError('not_found');
    if (current.status !== 'draft') throw new OutgoingLetterError('not_draft');
    const changed = FIELDS.filter((k) => (current[k] ?? null) !== (values[k] ?? null));
    if (!changed.length) return current;
    const [row] = await tx
      .update(outgoingLetter)
      .set({ ...values, updatedAt: new Date(), updatedBy: actor.userId })
      .where(eq(outgoingLetter.id, current.id))
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'outgoing_letter.updated',
      entityType: 'outgoing_letter',
      entityId: current.id,
      after: { changed, bodyLength: values.body.length },
    });
    return row!;
  });
}

/** Archives a draft letter that will not be sent. Final letters stay. */
export async function archiveLetter(db: Db, actor: Actor, letterId: string) {
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadLetter(tx, letterId, true);
    if (!current) throw new OutgoingLetterError('not_found');
    if (current.status !== 'draft') throw new OutgoingLetterError('not_draft');
    await tx
      .update(outgoingLetter)
      .set({ archivedAt: new Date(), updatedAt: new Date(), updatedBy: actor.userId })
      .where(eq(outgoingLetter.id, current.id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'outgoing_letter.archived',
      entityType: 'outgoing_letter',
      entityId: current.id,
    });
    return subjectHref(current);
  });
}

/** Where a letter belongs: its event's letters, or its deadline's submission pack. */
export function subjectHref(letter: Pick<OutgoingLetterRow, 'regulatoryEventId' | 'occurrenceId'>) {
  return letter.regulatoryEventId
    ? `/events/${letter.regulatoryEventId}#letters`
    : `/deadlines/${letter.occurrenceId}/pack#cover`;
}

function layoutOf(
  letter: OutgoingLetterRow,
  template: LetterTemplate,
  date: CivilDate,
): LetterLayout {
  return buildLetter(template, {
    date: (letter.letterDate as CivilDate | null) ?? date,
    number: letter.letterNumber,
    attachment: letter.attachment,
    subject: letter.subject,
    addressee: textLines(letter.addressee),
    body: bodyParagraphs(letter.body),
    cc: textLines(letter.cc),
    signatoryName: letter.signatoryName,
    signatoryTitle: letter.signatoryTitle,
  });
}

/**
 * Marks a draft final: checks it has a body and no [placeholders], takes the
 * next number for the legal entity and year, and locks the letter. One
 * transaction, audited.
 */
export async function finalizeLetter(
  db: Db,
  actor: Actor,
  letterId: string,
  clock: Clock = {},
): Promise<OutgoingLetterRow> {
  const today = todayOf(clock);
  try {
    return await withTenant(db, actor.tenantId, async (tx) => {
      const current = await loadLetter(tx, letterId, true);
      if (!current) throw new OutgoingLetterError('not_found');
      if (current.status !== 'draft') throw new OutgoingLetterError('not_draft');
      const template = await letterTemplateInTx(tx, current.legalEntityId, current.language);
      if (!template) throw new OutgoingLetterError('no_template');
      const check = finalizeProblems(layoutOf(current, template, today));
      if (check.problem) throw new OutgoingLetterError(check.problem, check.placeholders);
      const year = Number(today.slice(0, 4));
      // One statement takes the next number, so two people finalizing at once never share one.
      const [counter] = await tx
        .insert(letterNumberCounter)
        .values({
          tenantId: actor.tenantId,
          legalEntityId: current.legalEntityId,
          year,
          lastSeq: 1,
        })
        .onConflictDoUpdate({
          target: [
            letterNumberCounter.tenantId,
            letterNumberCounter.legalEntityId,
            letterNumberCounter.year,
          ],
          set: { lastSeq: sql`${letterNumberCounter.lastSeq} + 1`, updatedAt: new Date() },
        })
        .returning({ seq: letterNumberCounter.lastSeq });
      const seq = counter!.seq;
      const number = formatLetterNumber(template.numberFormat, seq, today);
      const [row] = await tx
        .update(outgoingLetter)
        .set({
          status: 'final',
          letterNumber: number,
          letterDate: today,
          numberSeq: seq,
          finalizedAt: new Date(),
          finalizedBy: actor.userId,
          updatedAt: new Date(),
          updatedBy: actor.userId,
        })
        .where(eq(outgoingLetter.id, current.id))
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'outgoing_letter.finalized',
        entityType: 'outgoing_letter',
        entityId: current.id,
        after: { letterNumber: number, letterDate: today, seq, templateId: template.id },
      });
      return row!;
    });
  } catch (error) {
    // The format has no {year} and the number was already used in an earlier year.
    if ((error as { code?: string }).code === '23505')
      throw new OutgoingLetterError('number_taken');
    throw error;
  }
}

/** The event's letters, newest first. */
export async function listEventLetters(db: Db, tenantId: string, eventId: string) {
  return listLetters(db, tenantId, 'event', eventId);
}

/** The deadline's cover notes, newest first. */
export async function listOccurrenceLetters(db: Db, tenantId: string, occurrenceId: string) {
  return listLetters(db, tenantId, 'occurrence', occurrenceId);
}

async function listLetters(
  db: Db,
  tenantId: string,
  kind: 'event' | 'occurrence',
  subjectId: string,
) {
  if (!isId(subjectId)) return [];
  const column = kind === 'event' ? outgoingLetter.regulatoryEventId : outgoingLetter.occurrenceId;
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: outgoingLetter.id,
        language: outgoingLetter.language,
        status: outgoingLetter.status,
        subject: outgoingLetter.subject,
        letterNumber: outgoingLetter.letterNumber,
        letterDate: outgoingLetter.letterDate,
        updatedAt: outgoingLetter.updatedAt,
      })
      .from(outgoingLetter)
      .where(and(eq(column, subjectId), isNull(outgoingLetter.archivedAt)))
      .orderBy(desc(outgoingLetter.createdAt)),
  );
}

/**
 * One letter with what it answers (an event, or a deadline for a cover
 * note), its template and layout (today's date until it is final).
 */
export async function getLetter(db: Db, tenantId: string, letterId: string, clock: Clock = {}) {
  const today = todayOf(clock);
  return withTenant(db, tenantId, async (tx) => {
    const letter = await loadLetter(tx, letterId);
    if (!letter) return null;
    const event = letter.regulatoryEventId ? await loadEvent(tx, letter.regulatoryEventId) : null;
    const cover = letter.occurrenceId ? await loadCover(tx, letter.occurrenceId) : null;
    if (!event && !cover) return null;
    const template = await letterTemplateInTx(tx, letter.legalEntityId, letter.language);
    const layout = template ? layoutOf(letter, template, today) : null;
    const [finalizer] = letter.finalizedBy
      ? await tx
          .select({ name: appUser.fullName })
          .from(appUser)
          .where(eq(appUser.id, letter.finalizedBy))
      : [];
    return {
      letter,
      event,
      cover,
      template,
      layout,
      check: layout ? finalizeProblems(layout) : null,
      finalizedByName: finalizer?.name ?? null,
    };
  });
}

// ------------------------------------------------ AI body draft

/** What is stored in `ai_suggestion.payload` for a body draft. */
export const bodyPayload = z.object({
  letterId: z.uuid(),
  letterFileId: z.uuid().nullable(),
  sources: z.array(z.object({ id: z.string(), label: z.string() })),
  answer: letterBodySchema,
});
export type BodyPayload = z.infer<typeof bodyPayload>;

/**
 * What the model may cite, besides the letter and the person's points: the
 * asks from the reviewed letter summary, evidence on the event and on its
 * response obligation, and that obligation. Labels only, never file contents.
 */
async function draftSources(tx: Tx, eventId: string, letterFileId: string | null) {
  const [summary] = await tx
    .select({ payload: aiSuggestion.payload })
    .from(aiSuggestion)
    .where(
      and(
        eq(aiSuggestion.regulatoryEventId, eventId),
        eq(aiSuggestion.kind, 'letter_summary'),
        eq(aiSuggestion.status, 'accepted'),
        isNull(aiSuggestion.archivedAt),
      ),
    )
    .orderBy(desc(aiSuggestion.decidedAt))
    .limit(1);
  const parsed = summary ? letterPayload.safeParse(summary.payload) : null;
  const asks = (parsed?.success ? parsed.data.answer.asks : []).map((a, i) => ({
    id: `A${i + 1}`,
    what: a.what,
    quote: a.quote,
  }));

  const files = await tx
    .select({ id: eventFile.id, fileName: eventFile.fileName, description: eventFile.description })
    .from(eventFile)
    .where(and(eq(eventFile.eventId, eventId), isNull(eventFile.archivedAt)))
    .orderBy(asc(eventFile.createdAt));
  const obligations = await tx
    .select({ id: obligation.id, title: obligation.title, status: obligation.status })
    .from(obligation)
    .where(and(eq(obligation.regulatoryEventId, eventId), isNull(obligation.archivedAt)));
  const evidenceRows = obligations.length
    ? await tx
        .select({
          fileName: evidence.fileName,
          description: evidence.description,
          dueOn: occurrence.dueOn,
        })
        .from(evidence)
        .innerJoin(occurrence, eq(occurrence.id, evidence.occurrenceId))
        .where(
          and(
            inArray(
              occurrence.obligationId,
              obligations.map((o) => o.id),
            ),
            isNull(evidence.archivedAt),
          ),
        )
        .orderBy(asc(evidence.createdAt))
    : [];

  const sources: LetterBodySource[] = [];
  let e = 0;
  for (const f of files) {
    if (f.id === letterFileId) continue;
    sources.push({
      id: `E${++e}`,
      label: `file on the event: ${f.fileName}${f.description ? ` (${f.description})` : ''}`,
    });
  }
  for (const v of evidenceRows) {
    sources.push({
      id: `E${++e}`,
      label: `evidence for the response deadline${v.dueOn ? ` due ${v.dueOn}` : ''}: ${v.fileName}${v.description ? ` (${v.description})` : ''}`,
    });
  }
  obligations.forEach((o, i) =>
    sources.push({ id: `O${i + 1}`, label: `obligation "${o.title}" (status ${o.status})` }),
  );
  return { asks, sources };
}

/**
 * What the model may cite for a cover note: the obligation's required items
 * (I…), the evidence files on the deadline (E…) and the obligation (O1).
 * Labels only, never file contents.
 */
async function coverSources(
  tx: Tx,
  cover: NonNullable<Awaited<ReturnType<typeof loadCover>>>,
): Promise<LetterBodySource[]> {
  const files = await tx
    .select({ fileName: evidence.fileName, description: evidence.description })
    .from(evidence)
    .where(and(eq(evidence.occurrenceId, cover.id), isNull(evidence.archivedAt)))
    .orderBy(asc(evidence.createdAt));
  return [
    ...cover.items.map((item, i) => ({ id: `I${i + 1}`, label: `required item: ${item.label}` })),
    ...files.map((f, i) => ({
      id: `E${i + 1}`,
      label: `evidence file for this deadline: ${f.fileName}${f.description ? ` (${f.description})` : ''}`,
    })),
    { id: 'O1', label: `obligation "${cover.obligationTitle}"` },
  ];
}

const pendingBodyFor = (letterId: string) =>
  and(
    eq(aiSuggestion.kind, 'letter_body'),
    eq(aiSuggestion.status, 'pending'),
    isNull(aiSuggestion.archivedAt),
    sql`${aiSuggestion.payload}->>'letterId' = ${letterId}`,
  );

/** Names of members and staff, so masking catches them in the model's input. */
async function knownNames(tx: Tx) {
  const [members, people] = await Promise.all([
    tx
      .select({ name: appUser.fullName })
      .from(membership)
      .innerJoin(appUser, eq(appUser.id, membership.userId)),
    tx.select({ name: person.fullName }).from(person),
  ]);
  return [...members, ...people].flatMap((r) => (r.name ? [r.name] : []));
}

export type BodyDraftOutcome =
  | { status: 'ok'; suggestionId: string }
  | { status: 'refused' | 'invalid_output' | 'error' | 'over_cap' };

/**
 * Asks AI to draft the letter's body from the event, an optional letter file,
 * the person's points and the evidence list (for a cover note: the deadline,
 * its required items and evidence; no letter file). Stores a pending suggestion,
 * replacing an undecided one; the letter itself does not change.
 */
export async function draftBodyWithAi(
  db: Db,
  storage: ObjectStorage,
  actor: Actor,
  letterId: string,
  input: { fileId?: string | null; points?: string },
  options: { client?: ModelClient } = {},
): Promise<BodyDraftOutcome> {
  const points = (input.points ?? '').trim().slice(0, 10_000);
  const loaded = await withTenant(db, actor.tenantId, async (tx) => {
    const letter = await loadLetter(tx, letterId);
    if (!letter) return null;
    const names = await knownNames(tx);
    if (letter.occurrenceId) {
      const cover = await loadCover(tx, letter.occurrenceId);
      if (!cover || input.fileId) return null;
      const sources = await coverSources(tx, cover);
      return { letter, event: null, cover, file: null, asks: [], sources, names };
    }
    const event = letter.regulatoryEventId ? await loadEvent(tx, letter.regulatoryEventId) : null;
    if (!event) return null;
    const file =
      input.fileId && isId(input.fileId)
        ? ((
            await tx
              .select()
              .from(eventFile)
              .where(
                and(
                  eq(eventFile.id, input.fileId),
                  eq(eventFile.eventId, event.id),
                  isNull(eventFile.archivedAt),
                ),
              )
          )[0] ?? null)
        : null;
    if (input.fileId && !file) return null;
    const { asks, sources } = await draftSources(tx, event.id, file?.id ?? null);
    return { letter, event, cover: null, file, asks, sources, names };
  });
  if (!loaded) throw new OutgoingLetterError('not_found');
  const { letter, event, cover, file, asks, sources, names } = loaded;
  if (letter.status !== 'draft') throw new OutgoingLetterError('not_draft');
  // Checked before reading any file, so a switched-off feature costs nothing.
  const settings = await getAiSettings(db, actor.tenantId);
  if (!settings.enabled) throw new AiUnavailableError('ai_off');
  if (!aiFeatureOn(settings, 'letter_drafting')) throw new AiUnavailableError('feature_off');

  let text: string | null = null;
  if (file) {
    try {
      text = await readLetterText(storage, file);
    } catch (error) {
      if (error instanceof LetterError) throw new OutgoingLetterError('invalid');
      throw error;
    }
  }
  if ((text?.length ?? 0) + points.length > LETTER_BODY_MAX_CHARS) {
    throw new OutgoingLetterError('too_long');
  }

  const result = await runAi(
    db,
    actor.tenantId,
    letterBody,
    event
      ? {
          purpose: 'response',
          eventId: event.id,
          eventTitle: event.title,
          regulator: [event.issuerShortName, event.issuerName].filter(Boolean).join(' · '),
          language: letter.language,
          subject: letter.subject,
          letterReference: event.referenceNo,
          letterDate: event.occurredOn,
          letter: file && text ? { fileName: file.fileName, text } : null,
          eventNotes: event.description,
          asks,
          points,
          sources,
        }
      : {
          purpose: 'cover_note',
          eventId: cover!.obligationId,
          eventTitle: cover!.obligationTitle,
          regulator:
            [cover!.regulator?.shortName, cover!.regulator?.name].filter(Boolean).join(' · ') ||
            'the regulator',
          language: letter.language,
          subject: letter.subject,
          letterReference: null,
          letterDate: cover!.dueOn ?? 'a date not yet set',
          letter: null,
          eventNotes: null,
          asks: [],
          points,
          sources,
        },
    { userId: actor.userId, names, client: options.client },
  );
  if (result.status !== 'ok') return { status: result.status };

  const known = new Set([
    ...(file && text ? ['L'] : []),
    ...asks.map((a) => a.id),
    ...(points ? ['P'] : []),
    ...sources.map((s) => s.id),
  ]);
  const answer: LetterBodyOutput = {
    ...result.data,
    // Citations to sources that were never given are dropped, so the page never shows a false source.
    paragraphs: result.data.paragraphs.map((p) => ({
      ...p,
      sources: p.sources.filter((s) => known.has(s)),
    })),
    attachments: result.data.attachments.filter((s) => s.startsWith('E') && known.has(s)),
  };
  const allSources = [
    ...(file && text ? [{ id: 'L', label: file.fileName }] : []),
    ...asks.map((a) => ({ id: a.id, label: a.what })),
    ...(points ? [{ id: 'P', label: 'points' }] : []),
    ...sources,
  ];

  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadLetter(tx, letterId, true);
    if (!current) throw new OutgoingLetterError('not_found');
    if (current.status !== 'draft') throw new OutgoingLetterError('not_draft');
    await tx.update(aiSuggestion).set({ archivedAt: new Date() }).where(pendingBodyFor(letterId));
    const payload: BodyPayload = {
      letterId,
      letterFileId: file?.id ?? null,
      sources: allSources,
      answer,
    };
    const [row] = await tx
      .insert(aiSuggestion)
      .values({
        tenantId: actor.tenantId,
        kind: 'letter_body',
        aiCallId: result.callId,
        regulatoryEventId: current.regulatoryEventId,
        obligationId: cover?.obligationId ?? null,
        payload,
        createdBy: actor.userId,
      })
      .returning({ id: aiSuggestion.id });
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'outgoing_letter.ai_body_drafted',
      entityType: 'outgoing_letter',
      entityId: letterId,
      // Counts and ids only: no letter text in the audit log.
      after: {
        aiCallId: result.callId,
        suggestionId: row!.id,
        letterFileId: file?.id ?? null,
        paragraphs: answer.paragraphs.length,
        openQuestions: answer.openQuestions.length,
      },
    });
    return { status: 'ok' as const, suggestionId: row!.id };
  });
}

/** The latest undecided body draft for a letter, or null. */
export async function getPendingBody(db: Db, tenantId: string, letterId: string) {
  if (!isId(letterId)) return null;
  const [row] = await withTenant(db, tenantId, (tx) =>
    tx
      .select()
      .from(aiSuggestion)
      .where(pendingBodyFor(letterId))
      .orderBy(desc(aiSuggestion.createdAt), desc(aiSuggestion.id))
      .limit(1),
  );
  if (!row) return null;
  const payload = bodyPayload.safeParse(row.payload);
  return payload.success ? { id: row.id, createdAt: row.createdAt, ...payload.data } : null;
}

async function loadPendingBody(tx: Tx, letterId: string, suggestionId: string) {
  if (!isId(suggestionId)) return null;
  const [row] = await tx
    .select()
    .from(aiSuggestion)
    .where(
      and(
        eq(aiSuggestion.id, suggestionId),
        eq(aiSuggestion.kind, 'letter_body'),
        isNull(aiSuggestion.archivedAt),
      ),
    )
    .for('update');
  if (!row) return null;
  const payload = bodyPayload.safeParse(row.payload);
  if (!payload.success || payload.data.letterId !== letterId) return null;
  return { row, payload: payload.data };
}

/**
 * A person puts the AI body draft into the letter (replacing its body), and
 * may add the suggested attachments line. The draft is marked accepted. The
 * letter stays a draft for the person to edit.
 */
export async function insertAiBody(
  db: Db,
  actor: Actor,
  letterId: string,
  suggestionId: string,
): Promise<OutgoingLetterRow> {
  return withTenant(db, actor.tenantId, async (tx) => {
    const letter = await loadLetter(tx, letterId, true);
    if (!letter) throw new OutgoingLetterError('not_found');
    if (letter.status !== 'draft') throw new OutgoingLetterError('not_draft');
    const found = await loadPendingBody(tx, letterId, suggestionId);
    if (!found) throw new OutgoingLetterError('not_found');
    if (found.row.status !== 'pending') throw new OutgoingLetterError('decided');
    const body = joinParagraphs(found.payload.answer.paragraphs.map((p) => p.text));
    const [row] = await tx
      .update(outgoingLetter)
      .set({ body, aiSuggestionId: suggestionId, updatedAt: new Date(), updatedBy: actor.userId })
      .where(eq(outgoingLetter.id, letterId))
      .returning();
    await tx
      .update(aiSuggestion)
      .set({
        status: 'accepted',
        decidedBy: actor.userId,
        decidedAt: new Date(),
        resultEntityType: 'outgoing_letter',
        resultEntityId: letterId,
      })
      .where(eq(aiSuggestion.id, suggestionId));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'outgoing_letter.ai_body_inserted',
      entityType: 'outgoing_letter',
      entityId: letterId,
      after: { suggestionId, bodyLength: body.length },
    });
    return row!;
  });
}

/** A person discards the AI body draft; the letter does not change. */
export async function discardAiBody(
  db: Db,
  actor: Actor,
  letterId: string,
  suggestionId: string,
  note: string | null,
) {
  await withTenant(db, actor.tenantId, async (tx) => {
    const found = await loadPendingBody(tx, letterId, suggestionId);
    if (!found) throw new OutgoingLetterError('not_found');
    if (found.row.status !== 'pending') throw new OutgoingLetterError('decided');
    await tx
      .update(aiSuggestion)
      .set({
        status: 'rejected',
        decidedBy: actor.userId,
        decidedAt: new Date(),
        decisionNote: note?.trim().slice(0, 1000) || null,
      })
      .where(eq(aiSuggestion.id, suggestionId));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'outgoing_letter.ai_body_discarded',
      entityType: 'outgoing_letter',
      entityId: letterId,
      after: { suggestionId },
    });
  });
}
