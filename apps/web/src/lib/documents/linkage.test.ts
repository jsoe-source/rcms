/** Integration tests for document versions, links and clause carry-over (R8.1). */
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, expectDbError, testDatabaseUrl } from '@rcms/db/testing';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addRelation,
  carryClauses,
  getCarryOptions,
  getLinkage,
  LinkError,
  linkVersion,
  listVersionCandidates,
  removeRelation,
  renameFamily,
  unlinkVersion,
} from './linkage';
import {
  addClause,
  archiveDocument,
  completeUpload,
  getDocument,
  listDocuments,
  prepareUpload,
  UploadError,
} from './service';
import { MemoryStorage } from './storage';

const { appUser, auditEvent, legalEntity, obligation, sourceDocument, tenant } = schema;
const PDF = 'application/pdf';
const pdf = (body: string) => new TextEncoder().encode(`%PDF-1.7\n${body}`);
// A fixed "now" (Jakarta 8 December 2026) so statuses do not depend on the run date.
const NOW = new Date('2026-12-08T05:00:00Z');

describe.skipIf(!testDatabaseUrl)('document versions and links', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const storage = new MemoryStorage();
  const ids = {
    tA: '01970000-0000-7000-8000-00000000e00a',
    tB: '01970000-0000-7000-8000-00000000e00b',
    entA: '01970000-0000-7000-8000-00000000e0ea',
    userA: '01970000-0000-7000-8000-00000000e0aa',
    userB: '01970000-0000-7000-8000-00000000e0bb',
  };
  const actorA = { tenantId: ids.tA, userId: ids.userA };
  const actorB = { tenantId: ids.tB, userId: ids.userB };
  const docs: Record<string, string> = {};

  async function upload(
    actor: typeof actorA,
    name: string,
    extra: Partial<Parameters<typeof completeUpload>[3]> = {},
  ) {
    const bytes = pdf(name);
    const { path } = await prepareUpload(storage, actor, {
      fileName: `${name}.pdf`,
      size: bytes.byteLength,
      mimeType: PDF,
    });
    storage.objects.set(path, bytes);
    const r = await completeUpload(db, storage, actor, {
      key: path,
      fileName: `${name}.pdf`,
      mimeType: PDF,
      kind: 'contract',
      title: name,
      // Renewal obligations have their own tests (renewal.test.ts).
      renewal: extra.expiresOn ? { plan: 'not_renewed', reason: 'Test fixture' } : undefined,
      ...extra,
    });
    docs[name] = r.id;
    return { ...r, key: path };
  }

  const versionOf = async (id: string) => {
    const [row] = await withTenant(db, ids.tA, (tx) =>
      tx
        .select({
          familyId: sourceDocument.familyId,
          versionNo: sourceDocument.versionNo,
          supersedesId: sourceDocument.supersedesId,
        })
        .from(sourceDocument)
        .where(eq(sourceDocument.id, id)),
    );
    return row!;
  };

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Link A', slug: 'link-a' },
        { id: ids.tB, name: 'Link B', slug: 'link-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.userA, email: 'la@example.test', fullName: 'A' },
        { id: ids.userB, email: 'lb@example.test', fullName: 'B' },
      ]);
      await tx
        .insert(legalEntity)
        .values({ id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' });
    });
  });

  afterAll(async () => {
    await client.end();
  });

  it('keeps an uploaded document standalone unless a version is chosen', async () => {
    await upload(actorA, 'Deed of establishment (placeholder)', { kind: 'deed' });
    const deed = docs['Deed of establishment (placeholder)']!;
    expect(await versionOf(deed)).toEqual({ familyId: null, versionNo: null, supersedesId: null });
    const linkage = await getLinkage(db, ids.tA, deed, NOW);
    expect(linkage).toMatchObject({ family: null, status: 'current', relations: [] });
  });

  it('creates a version history when a renewal is uploaded as a new version', async () => {
    await upload(actorA, 'Supplier X 2025', {
      effectiveOn: '2025-01-01',
      expiresOn: '2025-12-31',
    });
    await upload(actorA, 'Supplier X 2026', {
      effectiveOn: '2026-01-01',
      expiresOn: '2026-12-31',
      previousVersionId: docs['Supplier X 2025'],
    });
    const v1 = await versionOf(docs['Supplier X 2025']!);
    const v2 = await versionOf(docs['Supplier X 2026']!);
    expect(v1).toMatchObject({ versionNo: 1, supersedesId: null });
    expect(v2).toEqual({
      familyId: v1.familyId,
      versionNo: 2,
      supersedesId: docs['Supplier X 2025'],
    });

    const linkage = await getLinkage(db, ids.tA, docs['Supplier X 2026']!, NOW);
    expect(linkage?.family?.title).toBe('Supplier X 2025');
    expect(linkage?.family?.versions.map((v) => [v.versionNo, v.status])).toEqual([
      [2, 'current'],
      [1, 'superseded'],
    ]);
    const events = await withTenant(db, ids.tA, (tx) =>
      tx.select().from(auditEvent).where(eq(auditEvent.action, 'source_document.version_linked')),
    );
    expect(events).toHaveLength(2);
  });

  it('refuses a link that breaks the rules, and keeps the rejected file out', async () => {
    // Different type.
    const r = upload(actorA, 'License renewal', {
      kind: 'license',
      previousVersionId: docs['Supplier X 2026'],
    });
    await expect(r).rejects.toEqual(new UploadError('version'));
    const [row] = await withTenant(db, ids.tA, (tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(sourceDocument)
        .where(eq(sourceDocument.title, 'License renewal')),
    );
    expect(row!.n).toBe(0);
    // Not the newest version.
    await upload(actorA, 'Stray contract');
    await expect(
      linkVersion(db, actorA, {
        previousId: docs['Supplier X 2025']!,
        documentId: docs['Stray contract']!,
      }),
    ).rejects.toEqual(new LinkError('notLatest'));
    // Expiry before effective date.
    await expect(
      upload(actorA, 'Bad dates', { effectiveOn: '2027-01-01', expiresOn: '2026-01-01' }),
    ).rejects.toEqual(new UploadError('dates'));
    // Only standalone documents and the newest of each history can take a new version.
    const candidates = (await listVersionCandidates(db, ids.tA)).map((c) => c.title);
    expect(candidates).toContain('Supplier X 2026');
    expect(candidates).not.toContain('Supplier X 2025');
  });

  it('links an already uploaded document later, then undoes it', async () => {
    await linkVersion(db, actorA, {
      previousId: docs['Supplier X 2026']!,
      documentId: docs['Stray contract']!,
    });
    expect(await versionOf(docs['Stray contract']!)).toMatchObject({ versionNo: 3 });
    // Only the newest can leave the history.
    await expect(unlinkVersion(db, actorA, docs['Supplier X 2026']!)).rejects.toEqual(
      new LinkError('hasLaterVersion'),
    );
    await unlinkVersion(db, actorA, docs['Stray contract']!);
    expect(await versionOf(docs['Stray contract']!)).toEqual({
      familyId: null,
      versionNo: null,
      supersedesId: null,
    });
  });

  it('dissolves a history of one, and archives only the newest version', async () => {
    await upload(actorA, 'Lease 2025');
    await upload(actorA, 'Lease 2026', { previousVersionId: docs['Lease 2025'] });
    await expect(archiveDocument(db, actorA, docs['Lease 2025']!)).rejects.toEqual(
      new LinkError('hasLaterVersion'),
    );
    expect(await archiveDocument(db, actorA, docs['Lease 2026']!)).toBe(true);
    // Lease 2025 is standalone again; the history is archived.
    expect(await versionOf(docs['Lease 2025']!)).toMatchObject({ familyId: null });
    const actions = (
      await withTenant(db, ids.tA, (tx) => tx.select({ a: auditEvent.action }).from(auditEvent))
    ).map((e) => e.a);
    expect(actions).toContain('document_family.archived');
  });

  it('renames a history', async () => {
    const linkage = await getLinkage(db, ids.tA, docs['Supplier X 2026']!, NOW);
    await renameFamily(db, actorA, linkage!.family!.id, 'Supplier X Service Agreement');
    expect((await getLinkage(db, ids.tA, docs['Supplier X 2025']!, NOW))?.family?.title).toBe(
      'Supplier X Service Agreement',
    );
    await expect(renameFamily(db, actorA, linkage!.family!.id, ' ')).rejects.toEqual(
      new LinkError('invalid'),
    );
  });

  it('adds typed links shown from both sides, once per type', async () => {
    await upload(actorA, 'Addendum 1');
    const rel = await addRelation(db, actorA, {
      documentId: docs['Addendum 1']!,
      relatedDocumentId: docs['Supplier X 2026']!,
      kind: 'amends',
    });
    await expect(
      addRelation(db, actorA, {
        documentId: docs['Addendum 1']!,
        relatedDocumentId: docs['Supplier X 2026']!,
        kind: 'amends',
      }),
    ).rejects.toEqual(new LinkError('relationDuplicate'));
    await expect(
      addRelation(db, actorA, {
        documentId: docs['Addendum 1']!,
        relatedDocumentId: docs['Addendum 1']!,
        kind: 'relates_to',
      }),
    ).rejects.toEqual(new LinkError('same'));
    const from = await getLinkage(db, ids.tA, docs['Addendum 1']!, NOW);
    const to = await getLinkage(db, ids.tA, docs['Supplier X 2026']!, NOW);
    expect(from?.relations).toMatchObject([
      { kind: 'amends', direction: 'outgoing', other: { title: 'Supplier X 2026' } },
    ]);
    expect(to?.relations).toMatchObject([
      { kind: 'amends', direction: 'incoming', other: { title: 'Addendum 1' } },
    ]);
    await removeRelation(db, actorA, rel.id);
    expect((await getLinkage(db, ids.tA, docs['Addendum 1']!, NOW))?.relations).toEqual([]);
  });

  it('never links across companies', async () => {
    await upload(actorB, 'Other company contract');
    await expect(
      linkVersion(db, actorB, {
        previousId: docs['Supplier X 2026']!,
        documentId: docs['Other company contract']!,
      }),
    ).rejects.toEqual(new LinkError('missing'));
    await expect(
      addRelation(db, actorB, {
        documentId: docs['Other company contract']!,
        relatedDocumentId: docs['Supplier X 2026']!,
        kind: 'relates_to',
      }),
    ).rejects.toEqual(new LinkError('missing'));
    // Even a direct write cannot point at another company's document.
    await expectDbError(
      withTenant(db, ids.tB, (tx) =>
        tx
          .update(sourceDocument)
          .set({ supersedesId: docs['Supplier X 2026']!, familyId: null })
          .where(eq(sourceDocument.id, docs['Other company contract']!)),
      ),
      /source_document_version_shape|supersedes_same_tenant/,
    );
    expect(await getLinkage(db, ids.tB, docs['Supplier X 2026']!, NOW)).toBeNull();
  });

  it('carries the chosen clauses forward and moves obligations only when asked', async () => {
    const v1 = docs['Supplier X 2026']!;
    const c1 = await addClause(db, actorA, {
      documentId: v1,
      reference: 'Clause 1',
      text: 'Definitions',
    });
    const c4 = await addClause(db, actorA, {
      documentId: v1,
      reference: 'Clause 4',
      text: 'Service levels',
    });
    const c7 = await addClause(db, actorA, { documentId: v1, reference: 'Clause 7', text: 'Fees' });
    // withSystem: fixture obligations on two clauses.
    await withSystem(db, async (tx) => {
      await tx.insert(obligation).values([
        {
          tenantId: ids.tA,
          number: 1,
          legalEntityId: ids.entA,
          title: 'Meet SLA',
          sourceDocumentId: v1,
          sourceClauseId: c4!.id,
          frequency: 'monthly',
          riskRating: 'medium',
        },
        {
          tenantId: ids.tA,
          number: 2,
          legalEntityId: ids.entA,
          title: 'Pay fees',
          sourceDocumentId: v1,
          sourceClauseId: c7!.id,
          frequency: 'annual',
          riskRating: 'low',
        },
      ]);
    });
    await upload(actorA, 'Supplier X 2027', {
      effectiveOn: '2027-01-01',
      expiresOn: '2027-12-31',
      previousVersionId: v1,
    });
    const v2 = docs['Supplier X 2027']!;

    const options = await getCarryOptions(db, ids.tA, v2, undefined, NOW);
    expect(options?.source?.id).toBe(v1);
    expect(options?.target.status).toBe('upcoming');
    expect(
      options?.clauses.map((c) => [
        c.reference,
        c.obligationCount,
        c.selectedByDefault,
        c.moveByDefault,
      ]),
    ).toEqual([
      ['Clause 1', 0, true, false],
      ['Clause 4', 1, true, false],
      ['Clause 7', 1, true, false],
    ]);

    const result = await carryClauses(db, actorA, {
      targetId: v2,
      sourceId: v1,
      clauseIds: [c1!.id, c4!.id],
      moveObligationsFor: [c4!.id],
    });
    expect(result).toEqual({ carried: 2, moved: 1 });
    const target = await getDocument(db, ids.tA, v2);
    expect(target?.clauses.map((c) => [c.reference, c.carriedFromClauseId])).toEqual([
      ['Clause 1', c1!.id],
      ['Clause 4', c4!.id],
    ]);
    const obligations = await withTenant(db, ids.tA, (tx) =>
      tx.select().from(obligation).orderBy(obligation.number),
    );
    expect(obligations[0]).toMatchObject({
      sourceDocumentId: v2,
      sourceClauseId: target!.clauses[1]!.id,
    });
    expect(obligations[1]).toMatchObject({ sourceDocumentId: v1, sourceClauseId: c7!.id });
    // The earlier version keeps its clauses unchanged.
    expect((await getDocument(db, ids.tA, v1))?.clauses).toHaveLength(3);

    // Carrying again skips what is already there.
    const again = await carryClauses(db, actorA, {
      targetId: v2,
      sourceId: v1,
      clauseIds: [c1!.id, c7!.id],
    });
    expect(again).toEqual({ carried: 1, moved: 0 });
    // Clauses only come from an earlier version of the same history.
    await expect(
      carryClauses(db, actorA, { targetId: v1, sourceId: v2, clauseIds: [] }),
    ).rejects.toEqual(new LinkError('notEarlierVersion'));

    const events = await withTenant(db, ids.tA, (tx) =>
      tx.select().from(auditEvent).where(eq(auditEvent.action, 'clause.carried_forward')),
    );
    expect(events).toHaveLength(3);
    const moved = await withTenant(db, ids.tA, (tx) =>
      tx
        .select()
        .from(auditEvent)
        .where(
          and(
            eq(auditEvent.action, 'obligation.updated'),
            eq(auditEvent.entityId, obligations[0]!.id),
          ),
        ),
    );
    expect(moved[0]).toMatchObject({ after: { sourceDocumentId: v2 } });
  });

  it('shows version and status in the list and hides superseded versions on request', async () => {
    const list = await listDocuments(db, ids.tA, {}, NOW);
    const row = (title: string) => list.find((d) => d.title === title);
    expect(row('Supplier X 2025')).toMatchObject({ versionNo: 1, status: 'superseded' });
    expect(row('Supplier X 2026')).toMatchObject({ versionNo: 2, status: 'current' });
    expect(row('Supplier X 2027')).toMatchObject({ versionNo: 3, status: 'upcoming' });
    expect(row('Deed of establishment (placeholder)')).toMatchObject({
      versionNo: null,
      status: 'current',
    });
    const latest = (await listDocuments(db, ids.tA, { latestOnly: true }, NOW)).map((d) => d.title);
    expect(latest).not.toContain('Supplier X 2025');
    expect(latest).toContain('Supplier X 2026');
    expect(
      await withTenant(db, ids.tA, (tx) => verifyAuditChain(tx, ids.tA)).then((r) => r.ok),
    ).toBe(true);
  });
});

describe('relation kinds', () => {
  it('match the database enum', async () => {
    const { DOCUMENT_RELATION_KINDS } = await import('@rcms/core');
    expect([...schema.documentRelationKindEnum.enumValues]).toEqual([...DOCUMENT_RELATION_KINDS]);
  });
});
