/**
 * Document versions, related documents and clause carry-over (R8.1,
 * docs/modules/document-repository.md, ADR 0015). Callers check permissions
 * first; everything here runs inside withTenant() and audits its writes in
 * the same transaction. The rules themselves live in @rcms/core.
 */
import { recordAudit } from '@rcms/audit';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import {
  DOCUMENT_RELATION_KINDS,
  jakartaToday,
  moveObligationsByDefault,
  standaloneStatus,
  versionLinkProblems,
  versionStatuses,
  type CivilDate,
  type DocumentRelationKind,
  type DocumentStatus,
  type VersionLinkProblem,
} from '@rcms/core';
import {
  aliasedTable,
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  max,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';
import { completeRenewalInTx } from './renewal';

const { clause, documentFamily, documentRelation, obligation, sourceDocument } = schema;

export interface Actor {
  tenantId: string;
  userId: string;
}

export type LinkProblem =
  | VersionLinkProblem
  | 'missing' // a document, family, clause or link was not found in this company
  | 'notInFamily' // the document has no version history
  | 'hasLaterVersion' // only the newest version can be removed or archived
  | 'notEarlierVersion' // clauses come only from an earlier version of the same history
  | 'relationDuplicate' // that link already exists
  | 'invalid';

export class LinkError extends Error {
  constructor(readonly problem: LinkProblem) {
    super(`Link rejected: ${problem}`);
    this.name = 'LinkError';
  }
}

const uuid = z.uuid();
const assertId = (id: string) => {
  if (!uuid.safeParse(id).success) throw new LinkError('missing');
};

async function lockDocument(tx: Tx, id: string) {
  const [doc] = await tx
    .select()
    .from(sourceDocument)
    .where(eq(sourceDocument.id, id))
    .for('update');
  if (!doc) throw new LinkError('missing');
  return doc;
}

async function hasSuccessor(tx: Tx, id: string) {
  const [row] = await tx
    .select({ id: sourceDocument.id })
    .from(sourceDocument)
    .where(eq(sourceDocument.supersedesId, id))
    .limit(1);
  return Boolean(row);
}

/**
 * Records `nextId` as the version after `previousId`, inside an open
 * transaction. Creates the version history when `previous` is standalone.
 */
export async function linkVersionInTx(tx: Tx, actor: Actor, previousId: string, nextId: string) {
  assertId(previousId);
  assertId(nextId);
  const previous = await lockDocument(tx, previousId);
  const next = await lockDocument(tx, nextId);
  const problems = versionLinkProblems(
    {
      id: previous.id,
      kind: previous.kind,
      archived: previous.archivedAt !== null,
      effectiveOn: previous.effectiveOn,
      familyId: previous.familyId,
      hasSuccessor: await hasSuccessor(tx, previous.id),
    },
    {
      id: next.id,
      kind: next.kind,
      archived: next.archivedAt !== null,
      effectiveOn: next.effectiveOn,
      familyId: next.familyId,
      hasSuccessor: false,
    },
  );
  if (problems.length > 0) throw new LinkError(problems[0]!);

  let familyId = previous.familyId;
  let previousNo = previous.versionNo ?? 1;
  if (!familyId) {
    const [family] = await tx
      .insert(documentFamily)
      .values({ tenantId: actor.tenantId, title: previous.title, createdBy: actor.userId })
      .returning();
    familyId = family!.id;
    previousNo = 1;
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'document_family.created',
      entityType: 'document_family',
      entityId: familyId,
      after: { title: family!.title },
    });
    await tx
      .update(sourceDocument)
      .set({ familyId, versionNo: 1 })
      .where(eq(sourceDocument.id, previous.id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'source_document.version_linked',
      entityType: 'source_document',
      entityId: previous.id,
      before: { familyId: null, versionNo: null },
      after: { familyId, versionNo: 1, supersedesId: null },
    });
  }
  const versionNo = previousNo + 1;
  await tx
    .update(sourceDocument)
    .set({ familyId, versionNo, supersedesId: previous.id })
    .where(eq(sourceDocument.id, next.id));
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    action: 'source_document.version_linked',
    entityType: 'source_document',
    entityId: next.id,
    before: { familyId: null, versionNo: null, supersedesId: null },
    after: { familyId, versionNo, supersedesId: previous.id },
  });
  // The earlier version has been renewed: its renewal deadline is done (R8.2).
  await completeRenewalInTx(tx, actor, previous.id, next.id);
  return { familyId, versionNo };
}

/** Links an already uploaded document as the next version of another. */
export async function linkVersion(
  db: Db,
  actor: Actor,
  input: { previousId: string; documentId: string },
) {
  return withTenant(db, actor.tenantId, (tx) =>
    linkVersionInTx(tx, actor, input.previousId, input.documentId),
  );
}

/**
 * Removes the newest version from its history, inside an open transaction.
 * When one version is left, the history is dissolved and archived.
 */
export async function unlinkVersionInTx(tx: Tx, actor: Actor, documentId: string) {
  assertId(documentId);
  const doc = await lockDocument(tx, documentId);
  if (!doc.familyId) throw new LinkError('notInFamily');
  if (await hasSuccessor(tx, doc.id)) throw new LinkError('hasLaterVersion');
  const familyId = doc.familyId;
  const clear = async (row: {
    id: string;
    versionNo: number | null;
    supersedesId: string | null;
  }) => {
    await tx
      .update(sourceDocument)
      .set({ familyId: null, versionNo: null, supersedesId: null })
      .where(eq(sourceDocument.id, row.id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'source_document.version_unlinked',
      entityType: 'source_document',
      entityId: row.id,
      before: { familyId, versionNo: row.versionNo, supersedesId: row.supersedesId },
      after: { familyId: null, versionNo: null, supersedesId: null },
    });
  };
  await clear(doc);
  const remaining = await tx
    .select({
      id: sourceDocument.id,
      versionNo: sourceDocument.versionNo,
      supersedesId: sourceDocument.supersedesId,
    })
    .from(sourceDocument)
    .where(eq(sourceDocument.familyId, familyId))
    .for('update');
  if (remaining.length <= 1) {
    for (const row of remaining) await clear(row);
    await tx
      .update(documentFamily)
      .set({ archivedAt: new Date() })
      .where(eq(documentFamily.id, familyId));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'document_family.archived',
      entityType: 'document_family',
      entityId: familyId,
      before: { archived: false },
      after: { archived: true },
    });
  }
}

export async function unlinkVersion(db: Db, actor: Actor, documentId: string) {
  return withTenant(db, actor.tenantId, (tx) => unlinkVersionInTx(tx, actor, documentId));
}

const familyTitle = z.string().trim().min(1).max(300);

export async function renameFamily(db: Db, actor: Actor, familyId: string, title: string) {
  assertId(familyId);
  const parsed = familyTitle.safeParse(title);
  if (!parsed.success) throw new LinkError('invalid');
  return withTenant(db, actor.tenantId, async (tx) => {
    const [current] = await tx
      .select()
      .from(documentFamily)
      .where(and(eq(documentFamily.id, familyId), isNull(documentFamily.archivedAt)))
      .for('update');
    if (!current) throw new LinkError('missing');
    if (current.title === parsed.data) return;
    await tx
      .update(documentFamily)
      .set({ title: parsed.data })
      .where(eq(documentFamily.id, familyId));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'document_family.updated',
      entityType: 'document_family',
      entityId: familyId,
      before: { title: current.title },
      after: { title: parsed.data },
    });
  });
}

export const relationInput = z.object({
  documentId: z.uuid(),
  relatedDocumentId: z.uuid(),
  kind: z.enum(DOCUMENT_RELATION_KINDS),
});

/** Adds a typed link from one active document to another (R8.1.5). */
export async function addRelation(db: Db, actor: Actor, input: z.input<typeof relationInput>) {
  const parsed = relationInput.safeParse(input);
  if (!parsed.success) throw new LinkError('invalid');
  const r = parsed.data;
  if (r.documentId === r.relatedDocumentId) throw new LinkError('same');
  return withTenant(db, actor.tenantId, async (tx) => {
    const docs = await tx
      .select({ id: sourceDocument.id })
      .from(sourceDocument)
      .where(
        and(
          inArray(sourceDocument.id, [r.documentId, r.relatedDocumentId]),
          isNull(sourceDocument.archivedAt),
        ),
      )
      .for('update');
    if (docs.length !== 2) throw new LinkError('missing');
    const [existing] = await tx
      .select({ id: documentRelation.id })
      .from(documentRelation)
      .where(
        and(
          eq(documentRelation.documentId, r.documentId),
          eq(documentRelation.relatedDocumentId, r.relatedDocumentId),
          eq(documentRelation.kind, r.kind),
          isNull(documentRelation.archivedAt),
        ),
      );
    if (existing) throw new LinkError('relationDuplicate');
    const [row] = await tx
      .insert(documentRelation)
      .values({ tenantId: actor.tenantId, ...r, createdBy: actor.userId })
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'document_relation.created',
      entityType: 'document_relation',
      entityId: row!.id,
      after: r,
    });
    return row!;
  });
}

/** Removes (archives) a link; the audit trail keeps its history. */
export async function removeRelation(db: Db, actor: Actor, relationId: string) {
  assertId(relationId);
  return withTenant(db, actor.tenantId, async (tx) => {
    const [row] = await tx
      .update(documentRelation)
      .set({ archivedAt: new Date() })
      .where(and(eq(documentRelation.id, relationId), isNull(documentRelation.archivedAt)))
      .returning();
    if (!row) throw new LinkError('missing');
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'document_relation.archived',
      entityType: 'document_relation',
      entityId: row.id,
      before: { archived: false },
      after: { archived: true },
    });
  });
}

/** Obligations that still count: not archived and not retired. */
const liveObligation = and(isNull(obligation.archivedAt), ne(obligation.status, 'retired'));

type DatedDoc = {
  id: string;
  versionNo: number | null;
  effectiveOn: string | null;
  expiresOn: string | null;
};

/** Status of every document of one family, or of one standalone document. */
function statusesOf(docs: readonly DatedDoc[], today: CivilDate) {
  if (docs.length === 1 && docs[0]!.versionNo === null) {
    return new Map([[docs[0]!.id, standaloneStatus(docs[0]!, today)]]);
  }
  return versionStatuses(
    docs.map((d) => ({ ...d, versionNo: d.versionNo ?? 1 })),
    today,
  );
}

/** Everything the document page shows about versions and links. */
export async function getLinkage(db: Db, tenantId: string, documentId: string, now = new Date()) {
  if (!uuid.safeParse(documentId).success) return null;
  const today = jakartaToday(now);
  return withTenant(db, tenantId, async (tx) => {
    const [doc] = await tx.select().from(sourceDocument).where(eq(sourceDocument.id, documentId));
    if (!doc) return null;

    let family: {
      id: string;
      title: string;
      versions: (DatedDoc & { title: string; status: DocumentStatus; versionNo: number })[];
    } | null = null;
    let status: DocumentStatus = standaloneStatus(doc, today);
    let obligationsOnOlderVersions = 0;
    if (doc.familyId) {
      const [fam] = await tx
        .select({ id: documentFamily.id, title: documentFamily.title })
        .from(documentFamily)
        .where(eq(documentFamily.id, doc.familyId));
      const versions = await tx
        .select({
          id: sourceDocument.id,
          title: sourceDocument.title,
          versionNo: sourceDocument.versionNo,
          effectiveOn: sourceDocument.effectiveOn,
          expiresOn: sourceDocument.expiresOn,
        })
        .from(sourceDocument)
        .where(eq(sourceDocument.familyId, doc.familyId))
        .orderBy(desc(sourceDocument.versionNo));
      const statuses = statusesOf(versions, today);
      status = statuses.get(doc.id)!;
      family = {
        id: fam!.id,
        title: fam!.title,
        versions: versions.map((v) => ({
          ...v,
          versionNo: v.versionNo!,
          status: statuses.get(v.id)!,
        })),
      };
      // On the newest version: obligations that still point to superseded versions.
      const newest = family.versions[0]!;
      const older = family.versions.filter((v) => v.status === 'superseded').map((v) => v.id);
      if (newest.id === doc.id && older.length > 0) {
        const [row] = await tx
          .select({ n: count() })
          .from(obligation)
          .where(and(inArray(obligation.sourceDocumentId, older), liveObligation));
        obligationsOnOlderVersions = row?.n ?? 0;
      }
    }
    const [own] = await tx
      .select({ n: count() })
      .from(obligation)
      .where(and(eq(obligation.sourceDocumentId, doc.id), liveObligation));

    const other = aliasedTable(sourceDocument, 'other');
    const relations = await tx
      .select({
        id: documentRelation.id,
        kind: documentRelation.kind,
        documentId: documentRelation.documentId,
        relatedDocumentId: documentRelation.relatedDocumentId,
        otherId: other.id,
        otherTitle: other.title,
        otherKind: other.kind,
        otherArchived: other.archivedAt,
      })
      .from(documentRelation)
      .innerJoin(
        other,
        or(
          and(
            eq(documentRelation.documentId, documentId),
            eq(other.id, documentRelation.relatedDocumentId),
          ),
          and(
            eq(documentRelation.relatedDocumentId, documentId),
            eq(other.id, documentRelation.documentId),
          ),
        ),
      )
      .where(isNull(documentRelation.archivedAt))
      .orderBy(asc(documentRelation.createdAt));

    return {
      status,
      family,
      isNewest: family ? family.versions[0]!.id === doc.id : true,
      /** Live obligations pointing to this document. */
      obligationCount: own?.n ?? 0,
      obligationsOnOlderVersions,
      relations: relations.map((r) => ({
        id: r.id,
        kind: r.kind as DocumentRelationKind,
        direction: r.documentId === documentId ? ('outgoing' as const) : ('incoming' as const),
        other: {
          id: r.otherId,
          title: r.otherTitle,
          kind: r.otherKind,
          archived: r.otherArchived !== null,
        },
      })),
    };
  });
}

/**
 * Documents that can take a new version: active, and standalone or the newest
 * of their history. Used by the upload form and "Link to an earlier version".
 */
export async function listVersionCandidates(db: Db, tenantId: string) {
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: sourceDocument.id,
        title: sourceDocument.title,
        kind: sourceDocument.kind,
        issuerId: sourceDocument.issuerId,
        legalEntityId: sourceDocument.legalEntityId,
        licenseTypeId: sourceDocument.licenseTypeId,
        licenseScope: sourceDocument.licenseScope,
        versionNo: sourceDocument.versionNo,
        familyTitle: documentFamily.title,
      })
      .from(sourceDocument)
      .leftJoin(documentFamily, eq(documentFamily.id, sourceDocument.familyId))
      .where(
        and(
          isNull(sourceDocument.archivedAt),
          // No later version supersedes it.
          sql`not exists (select 1 from rcms.source_document s where s.supersedes_id = ${sourceDocument.id})`,
        ),
      )
      .orderBy(asc(sourceDocument.title)),
  );
}

/** Active documents for the "related documents" picker. */
export async function listLinkableDocuments(db: Db, tenantId: string) {
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: sourceDocument.id,
        title: sourceDocument.title,
        kind: sourceDocument.kind,
        versionNo: sourceDocument.versionNo,
      })
      .from(sourceDocument)
      .where(isNull(sourceDocument.archivedAt))
      .orderBy(asc(sourceDocument.title)),
  );
}

/** Version, status and expiry for each listed document (for the document list). */
export async function versionInfo(
  tx: Tx,
  docs: readonly (DatedDoc & { familyId: string | null })[],
  today: CivilDate,
) {
  const familyIds = [...new Set(docs.map((d) => d.familyId).filter((f): f is string => !!f))];
  const members = familyIds.length
    ? await tx
        .select({
          id: sourceDocument.id,
          familyId: sourceDocument.familyId,
          versionNo: sourceDocument.versionNo,
          effectiveOn: sourceDocument.effectiveOn,
          expiresOn: sourceDocument.expiresOn,
        })
        .from(sourceDocument)
        .where(inArray(sourceDocument.familyId, familyIds))
    : [];
  const result = new Map<string, DocumentStatus>();
  for (const f of familyIds) {
    for (const [id, s] of statusesOf(
      members.filter((m) => m.familyId === f),
      today,
    )) {
      result.set(id, s);
    }
  }
  for (const d of docs) if (!d.familyId) result.set(d.id, standaloneStatus(d, today));
  return result;
}

/** What the "bring clauses forward" screen needs for one target version. */
export async function getCarryOptions(
  db: Db,
  tenantId: string,
  targetId: string,
  sourceId?: string,
  now = new Date(),
) {
  if (!uuid.safeParse(targetId).success) return null;
  const today = jakartaToday(now);
  return withTenant(db, tenantId, async (tx) => {
    const [target] = await tx
      .select()
      .from(sourceDocument)
      .where(and(eq(sourceDocument.id, targetId), isNull(sourceDocument.archivedAt)));
    if (!target?.familyId) return null;
    const versions = await tx
      .select({
        id: sourceDocument.id,
        title: sourceDocument.title,
        versionNo: sourceDocument.versionNo,
        effectiveOn: sourceDocument.effectiveOn,
        expiresOn: sourceDocument.expiresOn,
      })
      .from(sourceDocument)
      .where(eq(sourceDocument.familyId, target.familyId))
      .orderBy(desc(sourceDocument.versionNo));
    const statuses = statusesOf(versions, today);
    const sources = versions
      .filter((v) => v.versionNo! < target.versionNo!)
      .map((v) => ({ ...v, versionNo: v.versionNo!, status: statuses.get(v.id)! }));
    const source =
      sources.find((s) => s.id === sourceId) ??
      sources.find((s) => s.id === target.supersedesId) ??
      sources[0];
    const targetStatus = statuses.get(target.id)!;
    if (!source) {
      return { target: { ...target, status: targetStatus }, sources, source: null, clauses: [] };
    }

    const sourceClauses = await tx
      .select()
      .from(clause)
      .where(and(eq(clause.documentId, source.id), isNull(clause.archivedAt)))
      .orderBy(asc(clause.position));
    const carried = await tx
      .select({ from: clause.carriedFromClauseId })
      .from(clause)
      .where(
        and(
          eq(clause.documentId, target.id),
          isNull(clause.archivedAt),
          isNotNull(clause.carriedFromClauseId),
        ),
      );
    const carriedIds = new Set(carried.map((c) => c.from));
    const counts = sourceClauses.length
      ? await tx
          .select({ clauseId: obligation.sourceClauseId, n: count() })
          .from(obligation)
          .where(
            and(
              inArray(
                obligation.sourceClauseId,
                sourceClauses.map((c) => c.id),
              ),
              liveObligation,
            ),
          )
          .groupBy(obligation.sourceClauseId)
      : [];
    const moveDefault = moveObligationsByDefault(targetStatus);
    return {
      target: { ...target, status: targetStatus },
      sources,
      source,
      clauses: sourceClauses.map((c) => ({
        id: c.id,
        reference: c.reference,
        heading: c.heading,
        text: c.text,
        alreadyCarried: carriedIds.has(c.id),
        obligationCount: counts.find((x) => x.clauseId === c.id)?.n ?? 0,
        // Decided 8 December 2026: every clause starts ticked.
        selectedByDefault: !carriedIds.has(c.id),
        moveByDefault: moveDefault,
      })),
    };
  });
}

export const carryInput = z.object({
  targetId: z.uuid(),
  sourceId: z.uuid(),
  clauseIds: z.array(z.uuid()).max(2000),
  moveObligationsFor: z.array(z.uuid()).max(2000).default([]),
});

/**
 * Copies the chosen clauses of an earlier version into `targetId` (R8.1.6)
 * and, where asked, moves their live obligations to the copies.
 */
export async function carryClauses(db: Db, actor: Actor, input: z.input<typeof carryInput>) {
  const parsed = carryInput.safeParse(input);
  if (!parsed.success) throw new LinkError('invalid');
  const c = parsed.data;
  return withTenant(db, actor.tenantId, async (tx) => {
    const target = await lockDocument(tx, c.targetId);
    if (target.archivedAt || !target.familyId) throw new LinkError('notInFamily');
    const [source] = await tx
      .select()
      .from(sourceDocument)
      .where(eq(sourceDocument.id, c.sourceId));
    if (
      !source ||
      source.familyId !== target.familyId ||
      (source.versionNo ?? 0) >= (target.versionNo ?? 0)
    ) {
      throw new LinkError('notEarlierVersion');
    }
    const chosen = new Set(c.clauseIds);
    const move = new Set(c.moveObligationsFor);
    const sourceClauses = (
      await tx
        .select()
        .from(clause)
        .where(and(eq(clause.documentId, source.id), isNull(clause.archivedAt)))
        .orderBy(asc(clause.position))
    ).filter((s) => chosen.has(s.id));
    const already = new Set(
      (
        await tx
          .select({ from: clause.carriedFromClauseId })
          .from(clause)
          .where(and(eq(clause.documentId, target.id), isNull(clause.archivedAt)))
      ).map((r) => r.from),
    );
    const [last] = await tx
      .select({ position: max(clause.position) })
      .from(clause)
      .where(eq(clause.documentId, target.id));
    let position = last?.position ?? 0;
    let carried = 0;
    let moved = 0;
    for (const s of sourceClauses) {
      if (already.has(s.id)) continue;
      position += 1;
      const [copy] = await tx
        .insert(clause)
        .values({
          tenantId: actor.tenantId,
          documentId: target.id,
          reference: s.reference,
          heading: s.heading,
          text: s.text,
          position,
          carriedFromClauseId: s.id,
          createdBy: actor.userId,
        })
        .returning();
      carried += 1;
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'clause.carried_forward',
        entityType: 'clause',
        entityId: copy!.id,
        after: {
          documentId: target.id,
          carriedFromClauseId: s.id,
          fromDocumentId: source.id,
          reference: copy!.reference,
          position,
        },
      });
      if (!move.has(s.id)) continue;
      const followers = await tx
        .update(obligation)
        .set({ sourceDocumentId: target.id, sourceClauseId: copy!.id })
        .where(and(eq(obligation.sourceClauseId, s.id), liveObligation))
        .returning({ id: obligation.id });
      for (const o of followers) {
        moved += 1;
        await recordAudit(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: 'obligation.updated',
          entityType: 'obligation',
          entityId: o.id,
          before: { sourceDocumentId: source.id, sourceClauseId: s.id },
          after: { sourceDocumentId: target.id, sourceClauseId: copy!.id },
        });
      }
    }
    return { carried, moved };
  });
}

/** For carried clauses on a document page: where each came from, and whether it was edited since. */
export async function carriedSources(db: Db, tenantId: string, clauseIds: string[]) {
  if (clauseIds.length === 0) return new Map<string, CarriedSource>();
  const rows = await withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: clause.id,
        reference: clause.reference,
        text: clause.text,
        documentId: sourceDocument.id,
        versionNo: sourceDocument.versionNo,
        documentTitle: sourceDocument.title,
      })
      .from(clause)
      .innerJoin(sourceDocument, eq(sourceDocument.id, clause.documentId))
      .where(inArray(clause.id, clauseIds)),
  );
  return new Map(rows.map((r) => [r.id, r]));
}
export type CarriedSource = {
  id: string;
  reference: string;
  text: string;
  documentId: string;
  versionNo: number | null;
  documentTitle: string;
};
