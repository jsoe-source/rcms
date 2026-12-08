/** Integration tests for issuers and document search (see packages/db/src/test-db.ts). */
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { and, eq, sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  archiveIssuer,
  CompanyError,
  createIssuer,
  listIssuers,
  updateIssuer,
} from '../company/service';
import {
  completeUpload,
  getDocument,
  listActiveIssuers,
  listDocuments,
  parseDocumentFilters,
  prepareUpload,
  updateDocumentDetails,
  UploadError,
} from './service';
import { MemoryStorage } from './storage';

const { appUser, auditEvent, legalEntity, membership, sourceDocument, tenant } = schema;
const PDF = 'application/pdf';
const pdf = (body: string) => new TextEncoder().encode(`%PDF-1.7\n${body}`);

describe('parseDocumentFilters', () => {
  it('keeps valid filters only', () => {
    const id = '01970000-0000-7000-8000-000000000001';
    expect(
      parseDocumentFilters({
        q: '  ojk  ',
        kind: 'regulation',
        issuer: id,
        issuerKind: 'regulator',
        from: '2026-12-01',
        to: '2026-12-31',
      }),
    ).toEqual({
      q: 'ojk',
      kind: 'regulation',
      issuerId: id,
      issuerKind: 'regulator',
      uploadedFrom: '2026-12-01',
      uploadedTo: '2026-12-31',
    });
    expect(
      parseDocumentFilters({ q: ' ', kind: 'memo', issuer: 'x', issuerKind: 'bank', from: '1/1' }),
    ).toEqual({});
  });
});

describe.skipIf(!testDatabaseUrl)('issuers and document search', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const storage = new MemoryStorage();
  const ids = {
    tA: '01970000-0000-7000-8000-00000000c00a',
    tB: '01970000-0000-7000-8000-00000000c00b',
    entA: '01970000-0000-7000-8000-00000000c0ea',
    entB: '01970000-0000-7000-8000-00000000c0eb',
    userA: '01970000-0000-7000-8000-00000000c0aa',
    userB: '01970000-0000-7000-8000-00000000c0bb',
  };
  const actorA = { tenantId: ids.tA, userId: ids.userA };
  const actorB = { tenantId: ids.tB, userId: ids.userB };
  const issuers: Record<string, string> = {};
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
      kind: 'regulation',
      title: name,
      ...extra,
    });
    docs[name] = r.id;
    return r;
  }

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Iss A', slug: 'iss-a' },
        { id: ids.tB, name: 'Iss B', slug: 'iss-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.userA, email: 'sa@example.test', fullName: 'A' },
        { id: ids.userB, email: 'sb@example.test', fullName: 'B' },
      ]);
      await tx.insert(legalEntity).values([
        { id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' },
        { id: ids.entB, tenantId: ids.tB, name: 'Entity B', sector: 'insurance' },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.userA, role: 'admin' },
        { tenantId: ids.tB, userId: ids.userB, role: 'admin' },
      ]);
    });
  });

  afterAll(async () => {
    await client.end();
  });

  it('keeps issuers per company, unique by name ignoring case, and audited', async () => {
    issuers.ojk = (
      await createIssuer(db, actorA, {
        name: 'Otoritas Jasa Keuangan',
        shortName: 'OJK',
        kind: 'regulator',
      })
    ).id;
    issuers.vendor = (
      await createIssuer(db, actorA, { name: 'Placeholder Vendor', kind: 'vendor' })
    ).id;
    issuers.otherCompany = (
      await createIssuer(db, actorB, { name: 'Otoritas Jasa Keuangan', kind: 'regulator' })
    ).id;
    await expect(
      createIssuer(db, actorA, { name: 'otoritas jasa keuangan', kind: 'other' }),
    ).rejects.toEqual(new CompanyError(['duplicate']));
    await expect(createIssuer(db, actorA, { name: '', kind: 'other' })).rejects.toEqual(
      new CompanyError(['invalid']),
    );
    const events = await withTenant(db, ids.tA, (tx) =>
      tx.select().from(auditEvent).where(eq(auditEvent.action, 'issuer.created')),
    );
    expect(events).toHaveLength(2);
    expect((await listIssuers(db, ids.tA)).map((i) => i.name)).toEqual([
      'Otoritas Jasa Keuangan',
      'Placeholder Vendor',
    ]);
  });

  it('links documents to an active issuer of the same company only', async () => {
    await upload(actorA, 'Capital rules placeholder', {
      issuerId: issuers.ojk,
      reference: 'REF-001 (placeholder)',
    });
    await upload(actorA, 'Service agreement placeholder', {
      kind: 'contract',
      issuerId: issuers.vendor,
    });
    await upload(actorA, 'Internal memo placeholder', { kind: 'internal_policy' });
    await expect(
      upload(actorA, 'Cross company', { issuerId: issuers.otherCompany }),
    ).rejects.toEqual(new UploadError('issuer'));
    expect(await getDocument(db, ids.tA, docs['Capital rules placeholder']!)).toMatchObject({
      issuerName: 'Otoritas Jasa Keuangan',
      issuerShortName: 'OJK',
      issuerKind: 'regulator',
    });
  });

  it('searches by words in title, reference and issuer, and filters', async () => {
    const titles = async (filters: Parameters<typeof listDocuments>[2]) =>
      (await listDocuments(db, ids.tA, filters)).map((d) => d.title).sort();
    expect(await titles({ q: 'ojk' })).toEqual(['Capital rules placeholder']);
    expect(await titles({ q: 'jasa capital' })).toEqual(['Capital rules placeholder']);
    expect(await titles({ q: 'ref-001' })).toEqual(['Capital rules placeholder']);
    expect(await titles({ q: 'placeholder' })).toHaveLength(3);
    expect(await titles({ q: '100%' })).toEqual([]);
    expect(await titles({ kind: 'contract' })).toEqual(['Service agreement placeholder']);
    expect(await titles({ issuerId: issuers.vendor })).toEqual(['Service agreement placeholder']);
    expect(await titles({ issuerKind: 'regulator' })).toEqual(['Capital rules placeholder']);
    // Upload dates are Jakarta days: today's uploads match today, not yesterday.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
    expect(await titles({ uploadedFrom: today, uploadedTo: today })).toHaveLength(3);
    expect(await titles({ uploadedTo: '2020-01-01' })).toEqual([]);
    expect((await listDocuments(db, ids.tB, { q: 'placeholder' })).length).toBe(0);
  });

  it('edits document details with an audit of what changed', async () => {
    const id = docs['Internal memo placeholder']!;
    await updateDocumentDetails(db, actorA, id, {
      kind: 'internal_policy',
      title: 'Internal memo placeholder',
      issuerId: issuers.vendor,
      reference: 'MEMO-1',
    });
    const [event] = await withTenant(db, ids.tA, (tx) =>
      tx
        .select()
        .from(auditEvent)
        .where(and(eq(auditEvent.action, 'source_document.updated'), eq(auditEvent.entityId, id))),
    );
    expect(event).toMatchObject({
      before: { reference: null, issuerId: null },
      after: { reference: 'MEMO-1', issuerId: issuers.vendor },
    });
    await expect(
      updateDocumentDetails(db, actorA, id, {
        kind: 'internal_policy',
        title: 'x',
        issuerId: issuers.otherCompany,
      }),
    ).rejects.toEqual(new UploadError('issuer'));
  });

  it('archives an issuer: hidden from pickers, kept on its documents', async () => {
    await updateIssuer(db, actorA, issuers.vendor!, {
      name: 'Placeholder Vendor Ltd',
      kind: 'vendor',
    });
    await archiveIssuer(db, actorA, issuers.vendor!);
    expect((await listActiveIssuers(db, ids.tA)).map((i) => i.name)).toEqual([
      'Otoritas Jasa Keuangan',
    ]);
    const doc = await getDocument(db, ids.tA, docs['Service agreement placeholder']!);
    expect(doc?.issuerName).toBe('Placeholder Vendor Ltd');
    // Keeping the archived issuer while editing other fields is allowed; choosing it again is not.
    await updateDocumentDetails(db, actorA, doc!.id, {
      kind: 'contract',
      title: 'Service agreement (renamed)',
      issuerId: issuers.vendor,
    });
    await expect(
      updateDocumentDetails(db, actorA, docs['Capital rules placeholder']!, {
        kind: 'regulation',
        title: 'Capital rules placeholder',
        issuerId: issuers.vendor,
      }),
    ).rejects.toEqual(new UploadError('issuer'));
    expect(
      await withTenant(db, ids.tA, (tx) => verifyAuditChain(tx, ids.tA)).then((r) => r.ok),
    ).toBe(true);
  });

  it('backfills free-text issuers with the statements of migration 0008', async () => {
    // The migration ran on an empty database here; run its backfill again on a legacy row.
    await withSystem(db, async (tx) => {
      await tx
        .update(sourceDocument)
        .set({ issuer: '  Bank Placeholder ', issuerId: null })
        .where(eq(sourceDocument.id, docs['Capital rules placeholder']!));
      // Run the backfill statements exactly as written in the migration file.
      const migration = readFileSync(
        fileURLToPath(
          new URL('../../../../../packages/db/migrations/0008_issuers.sql', import.meta.url),
        ),
        'utf8',
      );
      const backfill = migration.slice(migration.indexOf('-- Backfill'));
      for (const statement of backfill.split('--> statement-breakpoint')) {
        if (statement.trim()) await tx.execute(sql.raw(statement));
      }
    });
    const doc = await getDocument(db, ids.tA, docs['Capital rules placeholder']!);
    expect(doc).toMatchObject({ issuerName: 'Bank Placeholder', issuerKind: 'other' });
  });
});
