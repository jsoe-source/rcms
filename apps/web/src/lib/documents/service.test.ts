/** Integration tests for source documents (see packages/db/src/test-db.ts for requirements). */
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addClause,
  archiveDocument,
  completeUpload,
  documentDownloadUrl,
  getDocument,
  listDocuments,
  prepareUpload,
  UploadError,
} from './service';
import {
  createObligation,
  documentObligationSummary,
  listObligations,
} from '../obligations/service';
import { MemoryStorage } from './storage';

const { appUser, auditEvent, legalEntity, sourceDocument, tenant } = schema;
const PDF = 'application/pdf';
const pdf = (body: string) => new TextEncoder().encode(`%PDF-1.7\n${body}`);

describe.skipIf(!testDatabaseUrl)('source documents', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  let storage: MemoryStorage;
  const ids = {
    tenantA: '01970000-0000-7000-8000-00000000d00a',
    tenantB: '01970000-0000-7000-8000-00000000d00b',
    entityA: '01970000-0000-7000-8000-00000000d0ea',
    entityB: '01970000-0000-7000-8000-00000000d0eb',
    userA: '01970000-0000-7000-8000-00000000d0aa',
    userB: '01970000-0000-7000-8000-00000000d0bb',
  };
  const actorA = { tenantId: ids.tenantA, userId: ids.userA };
  const actorB = { tenantId: ids.tenantB, userId: ids.userB };

  /** Simulates the browser: prepare, upload bytes to the issued key, complete. */
  async function upload(
    actor = actorA,
    bytes = pdf('rules'),
    extra: Partial<Parameters<typeof completeUpload>[3]> = {},
  ) {
    const fileName = extra.fileName ?? 'rules.pdf';
    const mimeType = extra.mimeType ?? PDF;
    const { path } = await prepareUpload(storage, actor, {
      fileName,
      size: bytes.byteLength,
      mimeType,
    });
    storage.objects.set(path, bytes);
    const result = await completeUpload(db, storage, actor, {
      key: path,
      fileName,
      mimeType,
      kind: 'regulation',
      title: 'Placeholder regulation (not a real number)',
      issuedOn: '2026-01-15',
      ...extra,
    });
    return { ...result, key: path };
  }

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tenantA, name: 'Doc A', slug: 'doc-a' },
        { id: ids.tenantB, name: 'Doc B', slug: 'doc-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.userA, email: 'da@example.test', fullName: 'A' },
        { id: ids.userB, email: 'db@example.test', fullName: 'B' },
      ]);
      await tx.insert(legalEntity).values([
        { id: ids.entityA, tenantId: ids.tenantA, name: 'Entity A', sector: 'multifinance' },
        { id: ids.entityB, tenantId: ids.tenantB, name: 'Entity B', sector: 'insurance' },
      ]);
    });
  });

  beforeEach(() => {
    storage = new MemoryStorage();
  });

  afterAll(async () => {
    await client.end();
  });

  it('records an upload with its fingerprint and audits it', async () => {
    const r = await upload(actorA, pdf('first'), { legalEntityId: ids.entityA });
    expect(r.status).toBe('created');
    const doc = await getDocument(db, ids.tenantA, r.id);
    expect(doc).toMatchObject({
      kind: 'regulation',
      issuerId: null,
      issuedOn: '2026-01-15',
      legalEntityName: 'Entity A',
      sizeBytes: pdf('first').byteLength,
      createdBy: ids.userA,
    });
    expect(doc?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(doc?.storageKey).toBe(r.key);
    expect(doc?.storageKey.startsWith(`tenants/${ids.tenantA}/documents/`)).toBe(true);

    const events = await withTenant(db, ids.tenantA, (tx) => tx.select().from(auditEvent));
    expect(events.at(-1)).toMatchObject({
      action: 'source_document.uploaded',
      actorUserId: ids.userA,
      entityId: r.id,
      after: { sha256: doc?.sha256 },
    });
  });

  it('returns the existing document for the same file and discards the copy', async () => {
    const first = await upload(actorA, pdf('same bytes'));
    const second = await upload(actorA, pdf('same bytes'), { title: 'Another title' });
    expect(second).toMatchObject({ status: 'duplicate', id: first.id });
    expect(storage.objects.has(second.key)).toBe(false);
    expect(storage.objects.has(first.key)).toBe(true);
    // Another tenant may hold the same file independently.
    expect((await upload(actorB, pdf('same bytes'))).status).toBe('created');
  });

  it('never discards a file a document points to, even if completed twice', async () => {
    const first = await upload(actorA, pdf('complete twice'));
    await expect(
      completeUpload(db, storage, actorA, {
        key: first.key,
        fileName: 'rules.pdf',
        mimeType: PDF,
        kind: 'regulation',
        title: 'Again',
      }),
    ).rejects.toThrow(UploadError);
    expect(storage.objects.has(first.key)).toBe(true);
  });

  it('refuses wrong types, extensions, contents, sizes and foreign keys', async () => {
    const problem = (p: Promise<unknown>) =>
      p.then(
        () => null,
        (e: unknown) => (e instanceof UploadError ? e.problem : e),
      );
    expect(
      await problem(
        prepareUpload(storage, actorA, {
          fileName: 'x.exe',
          size: 10,
          mimeType: 'application/x-msdownload',
        }),
      ),
    ).toBe('type');
    expect(
      await problem(prepareUpload(storage, actorA, { fileName: 'x.exe', size: 10, mimeType: PDF })),
    ).toBe('extension');
    expect(
      await problem(
        prepareUpload(storage, actorA, {
          fileName: 'x.pdf',
          size: 51 * 1024 * 1024,
          mimeType: PDF,
        }),
      ),
    ).toBe('size');
    // Claims to be a PDF but is not: rejected and the object is discarded.
    const fake = await problem(upload(actorA, new TextEncoder().encode('MZ not a pdf')));
    expect(fake).toBe('content');
    expect(storage.objects.size).toBe(0);
    // Tenant B cannot complete an upload stored under tenant A's prefix.
    const { path } = await prepareUpload(storage, actorA, {
      fileName: 'a.pdf',
      size: 9,
      mimeType: PDF,
    });
    storage.objects.set(path, pdf('a'));
    expect(
      await problem(
        completeUpload(db, storage, actorB, {
          key: path,
          fileName: 'a.pdf',
          mimeType: PDF,
          kind: 'contract',
          title: 'Stolen',
        }),
      ),
    ).toBe('missing');
    expect(storage.objects.has(path)).toBe(true);
  });

  it('rejects a legal entity from another tenant', async () => {
    await expect(
      upload(actorA, pdf('cross entity'), { legalEntityId: ids.entityB }),
    ).rejects.toThrow();
  });

  it('keeps each tenant to its own documents', async () => {
    const b = await upload(actorB, pdf('only b'));
    const listA = await listDocuments(db, ids.tenantA);
    expect(listA.some((d) => d.id === b.id)).toBe(false);
    expect(await getDocument(db, ids.tenantA, b.id)).toBeNull();
    expect(await documentDownloadUrl(db, storage, ids.tenantA, b.id)).toBeNull();
    expect(await documentDownloadUrl(db, storage, ids.tenantB, b.id)).toMatch(/^memory:\/\//);
    expect(
      await addClause(db, actorA, { documentId: b.id, reference: 'Art. 1', text: 'x' }),
    ).toBeNull();
    expect(await archiveDocument(db, actorA, b.id)).toBe(false);
  });

  it('numbers documents per company and finds them by their DOC reference', async () => {
    const all = async (tenantId: string) =>
      withTenant(db, tenantId, (tx) =>
        tx.select({ n: sourceDocument.number }).from(sourceDocument).orderBy(sourceDocument.number),
      );
    const before = (await all(ids.tenantA)).length;
    const d = await upload(actorA, pdf('numbered'));
    const row = await getDocument(db, ids.tenantA, d.id);
    expect(row!.number).toBe(before + 1);
    // Each company counts from 1, with no gaps.
    for (const t of [ids.tenantA, ids.tenantB]) {
      const ns = (await all(t)).map((r) => r.n);
      expect(ns).toEqual(ns.map((_, i) => i + 1));
    }
    const code = `DOC-${String(row!.number).padStart(4, '0')}`;
    expect((await listDocuments(db, ids.tenantA, { q: code })).map((x) => x.id)).toEqual([d.id]);
    expect(
      (await listDocuments(db, ids.tenantA, { q: `doc ${row!.number}` })).map((x) => x.id),
    ).toEqual([d.id]);
    expect(await listDocuments(db, ids.tenantB, { q: 'DOC-9999' })).toEqual([]);
  });

  it('adds clauses in order, with audit events', async () => {
    const d = await upload(actorA, pdf('clauses'));
    await addClause(db, actorA, { documentId: d.id, reference: 'Article 1', text: 'Definitions.' });
    await addClause(db, actorA, {
      documentId: d.id,
      reference: 'Article 2(1)',
      heading: 'Reporting',
      text: 'The company reports monthly (placeholder text).',
    });
    const doc = await getDocument(db, ids.tenantA, d.id);
    expect(doc?.clauses.map((c) => [c.position, c.reference])).toEqual([
      [1, 'Article 1'],
      [2, 'Article 2(1)'],
    ]);
    const actions = (await withTenant(db, ids.tenantA, (tx) => tx.select().from(auditEvent))).map(
      (e) => e.action,
    );
    expect(actions.filter((a) => a === 'clause.created')).toHaveLength(2);
  });

  it('lists the obligations drawn from each clause', async () => {
    const d = await upload(actorA, pdf('clause obligations'));
    const covered = await addClause(db, actorA, {
      documentId: d.id,
      reference: 'Article 3',
      text: 'Placeholder duty.',
    });
    await addClause(db, actorA, { documentId: d.id, reference: 'Article 4', text: 'No duty.' });
    const o = await createObligation(db, actorA, {
      title: 'Placeholder report',
      frequency: 'monthly',
      riskRating: 'high',
      sourceClauseId: covered!.id,
    });
    const doc = await getDocument(db, ids.tenantA, d.id);
    expect(doc?.clauses.map((c) => [c.reference, c.obligations.map((x) => x.id)])).toEqual([
      ['Article 3', [o.id]],
      ['Article 4', []],
    ]);
    expect(doc?.clauses[0]!.obligations[0]).toMatchObject({ number: o.number, status: 'draft' });
    // The side card's counts and the obligations list filtered to this document.
    expect(await documentObligationSummary(db, ids.tenantA, d.id)).toEqual({
      active: 0,
      draft: 1,
      retired: 0,
      total: 1,
      nextDueOn: null,
    });
    expect((await listObligations(db, ids.tenantA, { documentId: d.id })).map((x) => x.id)).toEqual(
      [o.id],
    );
    expect(await listObligations(db, ids.tenantB, { documentId: d.id })).toEqual([]);
  });

  it('archives instead of deleting, and allows re-uploading the file afterwards', async () => {
    const d = await upload(actorA, pdf('to archive'));
    expect(await archiveDocument(db, actorA, d.id)).toBe(true);
    expect(await archiveDocument(db, actorA, d.id)).toBe(false);
    expect((await listDocuments(db, ids.tenantA)).some((x) => x.id === d.id)).toBe(false);
    expect((await getDocument(db, ids.tenantA, d.id))?.archivedAt).toBeInstanceOf(Date);
    expect(storage.objects.has(d.key)).toBe(true);
    expect((await upload(actorA, pdf('to archive'))).status).toBe('created');
  });

  it('never lets the stored file or fingerprint change', async () => {
    const d = await upload(actorA, pdf('immutable'));
    await expect(
      withTenant(db, ids.tenantA, (tx) =>
        tx.execute(sql`update rcms.source_document set sha256 = 'x' where id = ${d.id}`),
      ),
    ).rejects.toThrow();
    await withTenant(db, ids.tenantA, (tx) =>
      tx.execute(sql`update rcms.source_document set title = 'Renamed' where id = ${d.id}`),
    );
    expect((await getDocument(db, ids.tenantA, d.id))?.title).toBe('Renamed');
  });

  it('leaves an intact audit chain', async () => {
    for (const t of [ids.tenantA, ids.tenantB]) {
      expect(await withTenant(db, t, (tx) => verifyAuditChain(tx, t))).toMatchObject({ ok: true });
    }
  });
});
