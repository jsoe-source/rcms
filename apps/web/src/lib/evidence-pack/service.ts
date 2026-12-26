/**
 * Evidence pack (S6.3, docs/modules/evidence-pack.md, ADR 0043): everything an
 * auditor asks for about the deadlines due in a period, gathered in one read.
 * Per deadline: status and who submitted, returned, approved or waived it, the
 * evidence files, the obligation's source clause, the AI suggestions a person
 * accepted or rejected, and final letters (never drafts). Read-only; building
 * the ZIP and the audit record live in ./zip.ts and recordPackExport.
 */
import { recordAudit } from '@rcms/audit';
import {
  type CivilDate,
  EVIDENCE_PACK_MAX_BYTES,
  EVIDENCE_PACK_MAX_DEADLINES as EVIDENCE_PACK_ROW_CAP,
  jakartaToday,
  packSizeProblem,
  parsePackPeriod,
  type PackPeriod,
  type PackSizeProblem,
} from '@rcms/core';
import { type Db, schema, withTenant } from '@rcms/db';
import { and, asc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { NO_DEPARTMENT } from '../dashboard/service';

const {
  aiSuggestion,
  appUser,
  auditEvent,
  clause,
  department,
  evidence,
  obligation,
  occurrence,
  outgoingLetter,
  sourceDocument,
} = schema;

export interface PackParams {
  period: PackPeriod;
  /** A department id, NO_DEPARTMENT, or undefined for all. */
  departmentId?: string;
}

export interface Actor {
  tenantId: string;
  userId: string;
}

/** Turns raw search params into pack parameters; the period may carry a problem to show. */
export function parsePackParams(
  params: Record<string, string | undefined>,
  today: CivilDate = jakartaToday(new Date()),
): PackParams {
  const period = parsePackPeriod(params.from, params.to, today);
  const dept = params.department;
  const departmentId =
    dept === NO_DEPARTMENT || (dept && z.uuid().safeParse(dept).success) ? dept : undefined;
  return { period, ...(departmentId ? { departmentId } : {}) };
}

/** The steps of a deadline's approval flow that the pack lists. */
const FLOW_ACTIONS = [
  'occurrence.started',
  'occurrence.submitted',
  'occurrence.returned',
  'occurrence.approved',
  'occurrence.waived',
] as const;

/** The date a deadline is filed under: its due date, or the nominal date when undated. */
const packDate = sql<string>`coalesce(${occurrence.dueOn}, ${occurrence.nominalOn})`;

/**
 * Everything in the pack for a valid period. Rows past the deadline limit are
 * not loaded: the caller shows `problem` and asks for a shorter period.
 */
export async function getPackContents(
  db: Db,
  tenantId: string,
  p: { from: CivilDate; to: CivilDate; departmentId?: string },
) {
  return withTenant(db, tenantId, async (tx) => {
    const pic = alias(appUser, 'pic');
    const conditions = [
      gte(packDate, p.from),
      lte(packDate, p.to),
      ne(occurrence.status, 'cancelled'),
    ];
    if (p.departmentId === NO_DEPARTMENT) conditions.push(isNull(obligation.departmentId));
    else if (p.departmentId) conditions.push(eq(obligation.departmentId, p.departmentId));

    const deadlineRows = await tx
      .select({
        id: occurrence.id,
        dueOn: occurrence.dueOn,
        nominalOn: occurrence.nominalOn,
        status: occurrence.status,
        statusNote: occurrence.statusNote,
        obligationId: obligation.id,
        obligationNumber: obligation.number,
        title: obligation.title,
        riskRating: obligation.riskRating,
        origin: obligation.origin,
        regulatoryEventId: obligation.regulatoryEventId,
        sourceDocumentId: obligation.sourceDocumentId,
        sourceClauseId: obligation.sourceClauseId,
        departmentName: department.name,
        picName: pic.fullName,
      })
      .from(occurrence)
      .innerJoin(obligation, eq(obligation.id, occurrence.obligationId))
      .leftJoin(department, eq(department.id, obligation.departmentId))
      .leftJoin(pic, eq(pic.id, obligation.picUserId))
      .where(and(...conditions))
      .orderBy(asc(packDate), asc(obligation.number), asc(occurrence.seq))
      .limit(EVIDENCE_PACK_ROW_CAP + 1);

    const tooMany = deadlineRows.length > EVIDENCE_PACK_ROW_CAP;
    const deadlines = tooMany ? deadlineRows.slice(0, EVIDENCE_PACK_ROW_CAP) : deadlineRows;
    const occurrenceIds = deadlines.map((d) => d.id);
    const obligationIds = [...new Set(deadlines.map((d) => d.obligationId))];
    const eventIds = [
      ...new Set(deadlines.map((d) => d.regulatoryEventId).filter((v): v is string => !!v)),
    ];
    if (!occurrenceIds.length) {
      return emptyContents();
    }

    const flow = await tx
      .select({
        occurrenceId: auditEvent.entityId,
        action: auditEvent.action,
        occurredAt: auditEvent.occurredAt,
        actorName: appUser.fullName,
        after: auditEvent.after,
      })
      .from(auditEvent)
      .leftJoin(appUser, eq(appUser.id, auditEvent.actorUserId))
      .where(
        and(
          eq(auditEvent.entityType, 'occurrence'),
          inArray(auditEvent.entityId, occurrenceIds),
          inArray(auditEvent.action, [...FLOW_ACTIONS]),
        ),
      )
      .orderBy(asc(auditEvent.seq));

    const files = await tx
      .select({
        id: evidence.id,
        occurrenceId: evidence.occurrenceId,
        fileName: evidence.fileName,
        description: evidence.description,
        storageKey: evidence.storageKey,
        mimeType: evidence.mimeType,
        sizeBytes: evidence.sizeBytes,
        sha256: evidence.sha256,
        createdAt: evidence.createdAt,
        createdByName: appUser.fullName,
      })
      .from(evidence)
      .leftJoin(appUser, eq(appUser.id, evidence.createdBy))
      .where(and(inArray(evidence.occurrenceId, occurrenceIds), isNull(evidence.archivedAt)))
      .orderBy(asc(evidence.createdAt), asc(evidence.id));

    const sources = await tx
      .select({
        obligationId: obligation.id,
        documentNumber: sourceDocument.number,
        documentTitle: sourceDocument.title,
        documentReference: sourceDocument.reference,
        clauseReference: clause.reference,
        clauseHeading: clause.heading,
        clauseText: clause.text,
      })
      .from(obligation)
      .leftJoin(sourceDocument, eq(sourceDocument.id, obligation.sourceDocumentId))
      .leftJoin(clause, eq(clause.id, obligation.sourceClauseId))
      .where(inArray(obligation.id, obligationIds));

    const letterConditions = [inArray(outgoingLetter.occurrenceId, occurrenceIds)];
    if (eventIds.length) letterConditions.push(inArray(outgoingLetter.regulatoryEventId, eventIds));
    const letters = await tx
      .select({
        id: outgoingLetter.id,
        occurrenceId: outgoingLetter.occurrenceId,
        regulatoryEventId: outgoingLetter.regulatoryEventId,
        subject: outgoingLetter.subject,
        letterNumber: outgoingLetter.letterNumber,
        letterDate: outgoingLetter.letterDate,
        finalizedAt: outgoingLetter.finalizedAt,
        finalizedByName: appUser.fullName,
        aiSuggestionId: outgoingLetter.aiSuggestionId,
      })
      .from(outgoingLetter)
      .leftJoin(appUser, eq(appUser.id, outgoingLetter.finalizedBy))
      .where(
        and(
          eq(outgoingLetter.status, 'final'),
          isNull(outgoingLetter.archivedAt),
          or(...letterConditions),
        ),
      )
      .orderBy(asc(outgoingLetter.letterDate), asc(outgoingLetter.numberSeq));

    // AI suggestions a person decided that led to, or belong to, these
    // obligations, plus the drafts behind final letters. Pending ones are
    // not decisions and stay out.
    const letterSuggestionIds = letters
      .map((l) => l.aiSuggestionId)
      .filter((v): v is string => !!v);
    const suggestionScope = [
      inArray(aiSuggestion.obligationId, obligationIds),
      and(
        eq(aiSuggestion.resultEntityType, 'obligation'),
        inArray(aiSuggestion.resultEntityId, obligationIds),
      )!,
    ];
    if (letterSuggestionIds.length) {
      suggestionScope.push(inArray(aiSuggestion.id, letterSuggestionIds));
    }
    const ai = await tx
      .select({
        id: aiSuggestion.id,
        kind: aiSuggestion.kind,
        status: aiSuggestion.status,
        obligationId: aiSuggestion.obligationId,
        resultEntityType: aiSuggestion.resultEntityType,
        resultEntityId: aiSuggestion.resultEntityId,
        decidedAt: aiSuggestion.decidedAt,
        decidedByName: appUser.fullName,
        decisionNote: aiSuggestion.decisionNote,
      })
      .from(aiSuggestion)
      .leftJoin(appUser, eq(appUser.id, aiSuggestion.decidedBy))
      .where(and(ne(aiSuggestion.status, 'pending'), or(...suggestionScope)))
      .orderBy(asc(aiSuggestion.decidedAt), asc(aiSuggestion.id));

    // Which obligation each letter belongs to: a cover note through its
    // deadline, a response letter through its regulatory event.
    const letterObligation = new Map<string, string>();
    for (const l of letters) {
      const d = deadlines.find((x) =>
        l.occurrenceId ? x.id === l.occurrenceId : x.regulatoryEventId === l.regulatoryEventId,
      );
      if (d) letterObligation.set(l.id, d.obligationId);
    }
    const letterOfSuggestion = new Map(
      letters.filter((l) => l.aiSuggestionId).map((l) => [l.aiSuggestionId!, l.id]),
    );
    const aiDecisions = ai.map((s) => {
      const letterId = letterOfSuggestion.get(s.id);
      return {
        ...s,
        obligationId:
          s.obligationId ??
          (s.resultEntityType === 'obligation' ? s.resultEntityId : null) ??
          (letterId ? (letterObligation.get(letterId) ?? null) : null),
      };
    });

    const bytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
    return {
      deadlines,
      flow,
      files,
      sources,
      letters,
      aiDecisions,
      totals: { deadlines: deadlines.length, files: files.length, bytes, letters: letters.length },
      problem: packSizeProblem(tooMany ? EVIDENCE_PACK_ROW_CAP + 1 : deadlines.length, bytes),
    };
  });
}

function emptyContents() {
  return {
    deadlines: [],
    flow: [],
    files: [],
    sources: [],
    letters: [],
    aiDecisions: [],
    totals: { deadlines: 0, files: 0, bytes: 0, letters: 0 },
    problem: null as PackSizeProblem | null,
  };
}

/** The limit named in a size problem message: a deadline count or a size in MB. */
export function packLimitLabel(problem: PackSizeProblem): string {
  return problem === 'too_many_deadlines'
    ? String(EVIDENCE_PACK_ROW_CAP)
    : `${Math.round(EVIDENCE_PACK_MAX_BYTES / 1048576)} MB`;
}

export type PackContents = Awaited<ReturnType<typeof getPackContents>>;
export type PackDeadline = PackContents['deadlines'][number];

/**
 * Records that a person downloaded a pack: who, which period and filter, and
 * what it held. The ZIP itself is not kept; running the same pack again
 * rebuilds it from the records.
 */
export async function recordPackExport(
  db: Db,
  actor: Actor,
  p: { from: CivilDate; to: CivilDate; departmentId?: string },
  totals: PackContents['totals'] & { missing: number },
) {
  await withTenant(db, actor.tenantId, (tx) =>
    recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'evidence_pack.exported',
      entityType: 'tenant',
      entityId: actor.tenantId,
      after: {
        from: p.from,
        to: p.to,
        filters: p.departmentId ? { department: p.departmentId } : {},
        deadlines: totals.deadlines,
        files: totals.files,
        bytes: totals.bytes,
        letters: totals.letters,
        missingFiles: totals.missing,
      },
    }),
  );
}
