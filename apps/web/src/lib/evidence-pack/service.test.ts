/** Integration tests for the evidence pack (S6.3, ADR 0043). */
import { createHash } from 'node:crypto';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { and, eq } from 'drizzle-orm';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryStorage } from '../documents/storage';
import { changeObligationStatus, createObligation } from '../obligations/service';
import { listOccurrences, transitionOccurrence } from '../occurrences/service';
import { getPackContents, parsePackParams, recordPackExport } from './service';
import { buildEvidencePack, type PackText } from './zip';

const {
  aiCall,
  aiSuggestion,
  appUser,
  auditEvent,
  clause,
  department,
  evidence,
  legalEntity,
  membership,
  outgoingLetter,
  sourceDocument,
  tenant,
} = schema;

describe('parsePackParams', () => {
  it('keeps a valid department and reports period problems', () => {
    const dept = '01970000-0000-7000-8000-00000000f6f1';
    expect(parsePackParams({ from: '2026-01-01', to: '2026-03-31', department: dept })).toEqual({
      period: { ok: true, from: '2026-01-01', to: '2026-03-31' },
      departmentId: dept,
    });
    expect(parsePackParams({ department: 'none' }, '2026-12-26').departmentId).toBe('none');
    expect(parsePackParams({ department: 'x' }, '2026-12-26').departmentId).toBeUndefined();
    expect(parsePackParams({ from: '2026-05-01', to: '2026-04-01' }).period).toMatchObject({
      ok: false,
      problem: 'order',
    });
  });
});

const labels = (prefix: string) =>
  new Proxy({}, { get: (_t, k) => `${prefix}.${String(k)}` }) as Record<string, string>;
const text: PackText = {
  title: 'Pack',
  meta: ['meta'],
  headings: labels('h') as unknown as PackText['headings'],
  columns: labels('c') as unknown as PackText['columns'],
  empty: 'none',
  missing: 'MISSING',
  undated: 'undated',
  status: (s) => s,
  action: (a) => a,
  origin: (o) => o,
  aiKind: (k) => k,
  aiStatus: (s) => s,
  dateTime: (d) => d.toISOString(),
  day: (d) => d,
  pageLabel: (p, n) => `${p}/${n}`,
};

describe.skipIf(!testDatabaseUrl)('evidence pack', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-00000000f60a',
    tB: '01970000-0000-7000-8000-00000000f60b',
    entA: '01970000-0000-7000-8000-00000000f6ea',
    entB: '01970000-0000-7000-8000-00000000f6eb',
    finance: '01970000-0000-7000-8000-00000000f6f1',
    admin: '01970000-0000-7000-8000-00000000f6a1',
    pic: '01970000-0000-7000-8000-00000000f6a2',
    outsider: '01970000-0000-7000-8000-00000000f6b1',
    doc: '01970000-0000-7000-8000-00000000f6d1',
    clause: '01970000-0000-7000-8000-00000000f6c1',
    call: '01970000-0000-7000-8000-00000000f6c2',
  };
  const admin = { tenantId: ids.tA, userId: ids.admin, role: 'admin' as const };
  const pic = { tenantId: ids.tA, userId: ids.pic, role: 'pic' as const };
  const outsider = { tenantId: ids.tB, userId: ids.outsider, role: 'admin' as const };
  const storage = new MemoryStorage();
  const base = {
    frequency: 'once' as const,
    riskRating: 'medium' as const,
    businessDayRule: 'keep' as const,
  };
  let reportId = '';
  let financeId = '';
  let fileSeq = 0;

  async function active(actor: typeof admin, title: string, input: Record<string, unknown>) {
    const created = await createObligation(db, actor, { ...base, title, ...input });
    await changeObligationStatus(db, actor, created.id, 'active', { today: '2026-10-01' });
    const [occ] = await listOccurrences(db, actor.tenantId, created.id);
    return { obligationId: created.id, occurrenceId: occ!.id };
  }

  async function addFile(
    occurrenceId: string,
    fileName: string,
    bytes: Uint8Array,
    hashOf = bytes,
  ) {
    const key = `test/${++fileSeq}-${fileName}`;
    storage.objects.set(key, bytes);
    await withTenant(db, ids.tA, (tx) =>
      tx.insert(evidence).values({
        tenantId: ids.tA,
        occurrenceId,
        storageKey: key,
        fileName,
        mimeType: 'application/pdf',
        sizeBytes: bytes.length,
        sha256: createHash('sha256').update(hashOf).digest('hex'),
        createdBy: ids.pic,
      }),
    );
  }

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Pack A', slug: 'pack-a' },
        { id: ids.tB, name: 'Pack B', slug: 'pack-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'pa@example.test', fullName: 'Admin P' },
        { id: ids.pic, email: 'pp@example.test', fullName: 'Pic P' },
        { id: ids.outsider, email: 'px@example.test', fullName: 'Outsider P' },
      ]);
      await tx.insert(legalEntity).values([
        { id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' },
        { id: ids.entB, tenantId: ids.tB, name: 'Entity B', sector: 'insurance' },
      ]);
      await tx
        .insert(department)
        .values([{ id: ids.finance, tenantId: ids.tA, legalEntityId: ids.entA, name: 'Finance' }]);
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tA, userId: ids.pic, role: 'pic' },
        { tenantId: ids.tB, userId: ids.outsider, role: 'admin' },
      ]);
      await tx.insert(sourceDocument).values({
        id: ids.doc,
        tenantId: ids.tA,
        kind: 'regulation',
        number: 1,
        title: 'Placeholder regulation',
        reference: '[regulation number]',
        storageKey: 'docs/1',
        fileName: 'reg.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1,
        sha256: 'a',
      });
      await tx.insert(clause).values({
        id: ids.clause,
        tenantId: ids.tA,
        documentId: ids.doc,
        reference: 'Pasal 5',
        text: 'Perusahaan wajib menyampaikan laporan bulanan.',
        position: 1,
      });
    });

    const report = await active(admin, 'Monthly report', {
      firstDueOn: '2026-11-10',
      picUserId: ids.pic,
      sourceDocumentId: ids.doc,
      sourceClauseId: ids.clause,
      legalEntityId: ids.entA,
    });
    reportId = report.obligationId;
    await addFile(report.occurrenceId, 'report.pdf', new TextEncoder().encode('report bytes'));
    await addFile(report.occurrenceId, 'report.pdf', new TextEncoder().encode('second'));
    await transitionOccurrence(db, pic, report.occurrenceId, 'submit', null);
    await transitionOccurrence(db, admin, report.occurrenceId, 'approve', 'Looks complete');

    const fin = await active(admin, 'Finance filing', {
      firstDueOn: '2026-11-20',
      departmentId: ids.finance,
      picUserId: ids.pic,
      legalEntityId: ids.entA,
    });
    financeId = fin.obligationId;
    // Stored bytes no longer match the recorded hash.
    await addFile(
      fin.occurrenceId,
      'changed.pdf',
      new TextEncoder().encode('tampered'),
      new TextEncoder().encode('original'),
    );

    await active(admin, 'Later', {
      firstDueOn: '2027-02-01',
      picUserId: ids.pic,
      legalEntityId: ids.entA,
    });
    await active(outsider, 'Other company', {
      firstDueOn: '2026-11-15',
      picUserId: ids.outsider,
      legalEntityId: ids.entB,
    });

    // withSystem: an AI suggestion a person accepted, as the S7.3 flow records it.
    await withSystem(db, async (tx) => {
      await tx.insert(aiCall).values({
        id: ids.call,
        tenantId: ids.tA,
        purpose: 'obligation_extraction',
        promptVersion: 1,
        provider: 'anthropic',
        model: 'test-model',
        status: 'ok',
      });
      await tx.insert(aiSuggestion).values([
        {
          tenantId: ids.tA,
          kind: 'obligation',
          aiCallId: ids.call,
          sourceDocumentId: ids.doc,
          clauseId: ids.clause,
          payload: {},
          status: 'accepted',
          decidedBy: ids.admin,
          decidedAt: new Date('2026-10-01T03:00:00Z'),
          resultEntityType: 'obligation',
          resultEntityId: reportId,
        },
        // Still pending: not a decision, so not in the pack.
        {
          tenantId: ids.tA,
          kind: 'required_items',
          aiCallId: ids.call,
          obligationId: reportId,
          payload: {},
        },
      ]);
    });
  });

  afterAll(async () => {
    await client?.end();
  });

  it('gathers deadlines in the period with history, files, sources and AI decisions', async () => {
    const c = await getPackContents(db, ids.tA, { from: '2026-11-01', to: '2026-11-30' });
    expect(c.deadlines.map((d) => d.title)).toEqual(['Monthly report', 'Finance filing']);
    expect(c.totals).toMatchObject({ deadlines: 2, files: 3, letters: 0 });
    expect(c.problem).toBeNull();
    const monthly = c.deadlines[0]!;
    expect(monthly.status).toBe('completed');
    expect(
      c.flow.filter((e) => e.occurrenceId === monthly.id).map((e) => [e.action, e.actorName]),
    ).toEqual([
      ['occurrence.submitted', 'Pic P'],
      ['occurrence.approved', 'Admin P'],
    ]);
    expect(c.sources.find((s) => s.obligationId === reportId)).toMatchObject({
      clauseReference: 'Pasal 5',
      documentTitle: 'Placeholder regulation',
    });
    expect(c.aiDecisions).toHaveLength(1);
    expect(c.aiDecisions[0]).toMatchObject({
      kind: 'obligation',
      status: 'accepted',
      decidedByName: 'Admin P',
      obligationId: reportId,
    });
  });

  it('filters by department and keeps other companies out', async () => {
    const fin = await getPackContents(db, ids.tA, {
      from: '2026-11-01',
      to: '2026-11-30',
      departmentId: ids.finance,
    });
    expect(fin.deadlines.map((d) => d.obligationId)).toEqual([financeId]);
    const none = await getPackContents(db, ids.tA, {
      from: '2026-11-01',
      to: '2026-11-30',
      departmentId: 'none',
    });
    expect(none.deadlines.map((d) => d.obligationId)).toEqual([reportId]);
    const other = await getPackContents(db, ids.tB, { from: '2026-11-01', to: '2026-11-30' });
    expect(other.deadlines.map((d) => d.title)).toEqual(['Other company']);
    expect(other.aiDecisions).toEqual([]);
  });

  it('builds a ZIP with the index, manifest and intact files, flagging changed ones', async () => {
    const c = await getPackContents(db, ids.tA, { from: '2026-11-01', to: '2026-11-30' });
    const pack = await buildEvidencePack(
      c,
      { read: (k) => storage.read(k), renderLetter: async () => null },
      text,
    );
    expect(pack.missing).toBe(1);
    const zip = await JSZip.loadAsync(await pack.zip.generateAsync({ type: 'uint8array' }));
    const names = Object.keys(zip.files)
      .filter((n) => !zip.files[n]!.dir)
      .sort();
    const folder = names.find((n) => n.endsWith('/report.pdf'))!.split('/')[1];
    expect(folder).toMatch(/^OBL-\d{4}_2026-11-10$/);
    expect(names).toEqual(
      [
        'index.pdf',
        'manifest.csv',
        `evidence/${folder}/report.pdf`,
        `evidence/${folder}/report (2).pdf`,
      ].sort(),
    );
    expect(await zip.file(`evidence/${folder}/report.pdf`)!.async('string')).toBe('report bytes');
    const manifest = await zip.file('manifest.csv')!.async('string');
    expect(manifest).toContain(createHash('sha256').update('report bytes').digest('hex'));
    expect(manifest).toContain('changed.pdf');
    expect(manifest).toContain('MISSING');
    const index = await zip.file('index.pdf')!.async('uint8array');
    expect(new TextDecoder().decode(index.slice(0, 5))).toBe('%PDF-');
  });

  it('includes final letters only, never drafts', async () => {
    const before = await getPackContents(db, ids.tA, { from: '2026-11-01', to: '2026-11-30' });
    const occurrenceId = before.deadlines[0]!.id;
    const letter = {
      tenantId: ids.tA,
      occurrenceId,
      legalEntityId: ids.entA,
      language: 'id' as const,
      addressee: 'Kepada Yth. [regulator]',
    };
    // withSystem: letters as the S8.3 cover-note flow leaves them.
    await withSystem(db, (tx) =>
      tx.insert(outgoingLetter).values([
        { ...letter, subject: 'Draft cover' },
        {
          ...letter,
          subject: 'Final cover',
          status: 'final',
          letterNumber: '001/TEST/XI/2026',
          letterDate: '2026-11-09',
          numberSeq: 1,
          finalizedAt: new Date('2026-11-09T02:00:00Z'),
          finalizedBy: ids.admin,
        },
      ]),
    );
    const c = await getPackContents(db, ids.tA, { from: '2026-11-01', to: '2026-11-30' });
    expect(c.letters.map((l) => l.subject)).toEqual(['Final cover']);
    const pack = await buildEvidencePack(
      c,
      {
        read: (k) => storage.read(k),
        renderLetter: async () => new TextEncoder().encode('%PDF-letter'),
      },
      text,
    );
    expect(pack.letters).toBe(1);
    expect(pack.zip.file('letters/001-TEST-XI-2026.pdf')).not.toBeNull();
  });

  it('records each download in the audit trail', async () => {
    await recordPackExport(
      db,
      { tenantId: ids.tA, userId: ids.admin },
      { from: '2026-11-01', to: '2026-11-30' },
      { deadlines: 2, files: 3, bytes: 30, letters: 0, missing: 1 },
    );
    const [row] = await withTenant(db, ids.tA, (tx) =>
      tx
        .select()
        .from(auditEvent)
        .where(
          and(eq(auditEvent.action, 'evidence_pack.exported'), eq(auditEvent.tenantId, ids.tA)),
        ),
    );
    expect(row).toMatchObject({ entityType: 'tenant', actorUserId: ids.admin });
    expect(row!.after).toMatchObject({ from: '2026-11-01', deadlines: 2, missingFiles: 1 });
  });
});
