/** Integration tests for document attachments and attachment types (R8.3, ADR 0017). */
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createObligation, ObligationError } from '../obligations/service';
import {
  addAttachment,
  addStarterAttachmentTypes,
  archiveAttachment,
  archiveAttachmentType,
  AttachmentError,
  attachmentDownloadUrl,
  createAttachmentType,
  listAttachments,
  listAttachmentTypes,
  listMissingAttachments,
  missingForDocument,
  updateAttachmentType,
} from './attachments';
import { completeUpload, prepareUpload, UploadError } from './service';
import { MemoryStorage } from './storage';

const { appUser, documentAttachment, legalEntity, membership, sourceDocument, tenant } = schema;
const PDF = 'application/pdf';
const pdf = (body: string) => new TextEncoder().encode(`%PDF-1.7\n${body}`);

describe.skipIf(!testDatabaseUrl)('document attachments', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const storage = new MemoryStorage();
  const ids = {
    tA: '01970000-0000-7000-8000-00000000b00a',
    tB: '01970000-0000-7000-8000-00000000b00b',
    entA: '01970000-0000-7000-8000-00000000b0ea',
    userA: '01970000-0000-7000-8000-00000000b0aa',
    userB: '01970000-0000-7000-8000-00000000b0bb',
  };
  const actorA = { tenantId: ids.tA, userId: ids.userA };
  const actorB = { tenantId: ids.tB, userId: ids.userB };
  let ahu: string;
  let template: string;

  async function stage(name: string, bytes = pdf(name), actor = actorA) {
    const { path } = await prepareUpload(storage, actor, {
      fileName: `${name}.pdf`,
      size: bytes.byteLength,
      mimeType: PDF,
    });
    storage.objects.set(path, bytes);
    return path;
  }
  const file = async (name: string, typeId: string, extra: Record<string, string> = {}) => ({
    key: await stage(name),
    fileName: `${name}.pdf`,
    mimeType: PDF,
    attachmentTypeId: typeId,
    ...extra,
  });
  async function upload(
    name: string,
    kind: 'deed' | 'regulation',
    attachments: Awaited<ReturnType<typeof file>>[] = [],
  ) {
    const key = await stage(name);
    const r = await completeUpload(db, storage, actorA, {
      key,
      fileName: `${name}.pdf`,
      mimeType: PDF,
      kind,
      title: name,
      attachments,
    });
    return { ...r, key };
  }
  const failure = (p: Promise<unknown>) =>
    p.then(
      () => [],
      (e: unknown) =>
        e instanceof UploadError
          ? [e.problem, ...e.details]
          : e instanceof AttachmentError
            ? [e.problem]
            : e instanceof ObligationError
              ? e.problems
              : [String(e)],
    );

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Att A', slug: 'att-a' },
        { id: ids.tB, name: 'Att B', slug: 'att-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.userA, email: 'aa@example.test', fullName: 'A' },
        { id: ids.userB, email: 'ab@example.test', fullName: 'B' },
      ]);
      await tx
        .insert(legalEntity)
        .values({ id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' });
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.userA, role: 'admin' },
        { tenantId: ids.tB, userId: ids.userB, role: 'admin' },
      ]);
    });
  });

  afterAll(async () => {
    await client.end();
  });

  it('keeps attachment types per company, with expected document types', async () => {
    await addStarterAttachmentTypes(db, actorA, [
      { name: 'Lampiran', expectedFor: [] },
      { name: 'Legalization (AHU)', expectedFor: ['deed'] },
    ]);
    // A second click adds nothing.
    await addStarterAttachmentTypes(db, actorA, [{ name: 'lampiran', expectedFor: [] }]);
    template = (await createAttachmentType(db, actorA, { name: 'Report template' })).id;
    expect(await failure(createAttachmentType(db, actorA, { name: 'REPORT TEMPLATE' }))).toEqual([
      'duplicate',
    ]);
    expect(
      await failure(createAttachmentType(db, actorA, { name: 'X', expectedFor: ['nonsense'] })),
    ).toEqual(['invalid']);
    const types = await listAttachmentTypes(db, ids.tA);
    expect(types.map((t) => [t.name, t.expectedFor])).toEqual([
      ['Lampiran', []],
      ['Legalization (AHU)', ['deed']],
      ['Report template', []],
    ]);
    ahu = types[1]!.id;
    expect(await listAttachmentTypes(db, ids.tB)).toEqual([]);
    expect(await failure(updateAttachmentType(db, actorB, ahu, { name: 'Mine' }))).toEqual([
      'not_found',
    ]);
  });

  it('saves a document and its attachments in one step, and flags missing expected ones', async () => {
    const deed = await upload('Deed of establishment (placeholder)', 'deed', [
      await file('AHU approval (placeholder)', ahu, {
        reference: 'AHU-PLACEHOLDER-1',
        issuedOn: '2026-03-10',
      }),
    ]);
    expect(await listAttachments(db, ids.tA, deed.id)).toMatchObject([
      { typeName: 'Legalization (AHU)', reference: 'AHU-PLACEHOLDER-1', issuedOn: '2026-03-10' },
    ]);
    expect(await missingForDocument(db, ids.tA, { id: deed.id, kind: 'deed' })).toEqual([]);

    const waiting = await upload('Deed of amendment (placeholder)', 'deed');
    expect(
      (await missingForDocument(db, ids.tA, { id: waiting.id, kind: 'deed' })).map((t) => t.id),
    ).toEqual([ahu]);
    expect(await listMissingAttachments(db, ids.tA)).toMatchObject([
      { id: waiting.id, typeName: 'Legalization (AHU)' },
    ]);
    expect(await listMissingAttachments(db, ids.tB)).toEqual([]);

    // Added later from the document page.
    const added = await addAttachment(
      db,
      storage,
      actorA,
      waiting.id,
      await file('AHU later', ahu),
    );
    expect(await listMissingAttachments(db, ids.tA)).toEqual([]);
    expect(await attachmentDownloadUrl(db, storage, ids.tA, waiting.id, added.id)).toBeTruthy();
    expect(await attachmentDownloadUrl(db, storage, ids.tB, waiting.id, added.id)).toBeNull();

    // Archived: flagged again.
    await archiveAttachment(db, actorA, added.id);
    expect((await listMissingAttachments(db, ids.tA)).map((g) => g.id)).toEqual([waiting.id]);
    // An archived type no longer expects anything and cannot be chosen.
    await archiveAttachmentType(db, actorA, ahu);
    expect(await listMissingAttachments(db, ids.tA)).toEqual([]);
    expect(
      await failure(addAttachment(db, storage, actorA, waiting.id, await file('AHU 3', ahu))),
    ).toEqual(['attachment_type']);
  });

  it('refuses the whole upload when an attachment is refused, and keeps no files', async () => {
    const before = await withTenant(db, ids.tA, (tx) => tx.select().from(sourceDocument));
    const deedKey = await stage('Refused regulation');
    const bad = await file('Bad', template);
    storage.objects.set(bad.key, new TextEncoder().encode('not a pdf'));
    const good = await file('Good', template);
    expect(
      await failure(
        completeUpload(db, storage, actorA, {
          key: deedKey,
          fileName: 'r.pdf',
          mimeType: PDF,
          kind: 'regulation',
          title: 'Refused regulation',
          attachments: [good, bad],
        }),
      ),
    ).toEqual(['attachment', 'content']);
    expect([deedKey, bad.key, good.key].map((k) => storage.objects.has(k))).toEqual([
      false,
      false,
      false,
    ]);

    // An unknown type rolls everything back too.
    const key2 = await stage('Refused regulation 2');
    const stray = await file('Stray', '01970000-0000-7000-8000-0000000000ff');
    expect(
      await failure(
        completeUpload(db, storage, actorA, {
          key: key2,
          fileName: 'r2.pdf',
          mimeType: PDF,
          kind: 'regulation',
          title: 'Refused regulation 2',
          attachments: [stray],
        }),
      ),
    ).toEqual(['attachment', 'attachment_type']);
    expect(storage.objects.has(stray.key)).toBe(false);
    expect(await withTenant(db, ids.tA, (tx) => tx.select().from(sourceDocument))).toHaveLength(
      before.length,
    );
  });

  it('lets an obligation point to an attachment of its own document only', async () => {
    const reg = await upload('Reporting regulation (placeholder)', 'regulation', [
      await file('Lampiran II report format', template, { title: 'Lampiran II' }),
    ]);
    const other = await upload('Other regulation', 'regulation');
    const [att] = await listAttachments(db, ids.tA, reg.id);
    const base = {
      title: 'Monthly report (placeholder)',
      frequency: 'monthly',
      riskRating: 'high',
    } as const;
    // The attachment implies its document.
    const o = await createObligation(db, actorA, { ...base, sourceAttachmentId: att!.id });
    expect(o).toMatchObject({ sourceDocumentId: reg.id, sourceAttachmentId: att!.id });
    expect((await listAttachments(db, ids.tA, reg.id))[0]!.obligationCount).toBe(1);
    // Another document's attachment is refused.
    expect(
      await failure(
        createObligation(db, actorA, {
          ...base,
          sourceDocumentId: other.id,
          sourceAttachmentId: att!.id,
        }),
      ),
    ).toEqual(['conflict']);
  });

  it('never shows one company another company’s attachments, and keeps the audit chain', async () => {
    const rows = await withTenant(db, ids.tB, (tx) => tx.select().from(documentAttachment));
    expect(rows).toEqual([]);
    const [any] = await withSystem(db, (tx) =>
      tx.select({ documentId: documentAttachment.documentId }).from(documentAttachment).limit(1),
    );
    expect(await listAttachments(db, ids.tB, any!.documentId)).toEqual([]);
    expect(
      await failure(
        addAttachment(db, storage, actorB, any!.documentId, {
          key: await stage('B file', pdf('B'), actorB),
          fileName: 'b.pdf',
          mimeType: PDF,
          attachmentTypeId: template,
        }),
      ),
    ).toEqual(['not_found']);
    expect(
      await withTenant(db, ids.tA, (tx) => verifyAuditChain(tx, ids.tA)).then((r) => r.ok),
    ).toBe(true);
  });
});
