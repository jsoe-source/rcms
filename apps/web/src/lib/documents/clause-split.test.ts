/** Integration tests for reading document text and splitting clauses (S7.2). */
import type { ModelClient, ModelRequest } from '@rcms/ai';
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addSplitClauses,
  ClauseSplitError,
  decideAiClauses,
  getClauseSplit,
  proposeClausesWithAi,
  readDocumentText,
} from './clause-split';
import { MemoryStorage } from './storage';

const { aiCall, aiSuggestion, appUser, auditEvent, clause, documentText, membership, person } =
  schema;
const { sourceDocument, tenant } = schema;

const REGULATION = [
  'PERATURAN [CONTOH]',
  'BAB I',
  'KETENTUAN UMUM',
  'Pasal 1',
  'Dalam Peraturan ini yang dimaksud dengan Perusahaan adalah badan usaha.',
  'Pasal 2',
  '(1) Perusahaan wajib menyampaikan laporan bulanan.',
  '(2) Laporan disampaikan secara daring.',
  'Ditetapkan di Jakarta',
].join('\n');

const LETTER = [
  'Kepada Yth. Direksi',
  'Dengan hormat, sehubungan dengan pemeriksaan, kami minta Saudara Budi Santoso menyampaikan data.',
  'Data disampaikan paling lambat 10 hari kerja.',
  'Hormat kami,',
].join('\n');

describe.skipIf(!testDatabaseUrl)('clause splitting', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const storage = new MemoryStorage();
  const ids = {
    tA: '01970000-0000-7000-8000-00000000c50a',
    tB: '01970000-0000-7000-8000-00000000c50b',
    userA: '01970000-0000-7000-8000-00000000c5aa',
    regulation: '01970000-0000-7000-8000-00000000c5d1',
    letter: '01970000-0000-7000-8000-00000000c5d2',
    image: '01970000-0000-7000-8000-00000000c5d3',
    missing: '01970000-0000-7000-8000-00000000c5d4',
  };
  const actor = { tenantId: ids.tA, userId: ids.userA };

  const doc = (id: string, number: number, mimeType: string, body?: string) => {
    const key = `${ids.tA}/${id}`;
    if (body !== undefined) storage.objects.set(key, new TextEncoder().encode(body));
    return {
      id,
      tenantId: ids.tA,
      number,
      kind: 'regulation' as const,
      title: `Doc ${number}`,
      storageKey: key,
      fileName: `doc-${number}`,
      mimeType,
      sizeBytes: body?.length ?? 1,
      sha256: id,
      createdBy: ids.userA,
    };
  };

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Split Co', slug: 'split-co' },
        { id: ids.tB, name: 'Other Co', slug: 'other-co' },
      ]);
      await tx
        .insert(appUser)
        .values({ id: ids.userA, email: 'split@example.test', fullName: 'Rina Kusuma' });
      await tx.insert(membership).values({ tenantId: ids.tA, userId: ids.userA, role: 'admin' });
      await tx.insert(person).values({ tenantId: ids.tA, fullName: 'Budi Santoso' });
      await tx
        .insert(sourceDocument)
        .values([
          doc(ids.regulation, 1, 'text/plain', REGULATION),
          doc(ids.letter, 2, 'text/plain', LETTER),
          doc(ids.image, 3, 'image/png', 'x'),
          doc(ids.missing, 4, 'text/plain'),
        ]);
    });
  });

  afterAll(async () => {
    await client?.end();
  });

  it('reads the text once and audits counts, not text', async () => {
    expect(await readDocumentText(db, storage, actor, ids.regulation)).toBe('ok');
    expect(await readDocumentText(db, storage, actor, ids.regulation)).toBe('ok');
    const events = await withTenant(db, ids.tA, (tx) =>
      tx
        .select()
        .from(auditEvent)
        .where(
          and(
            eq(auditEvent.entityId, ids.regulation),
            eq(auditEvent.action, 'source_document.text_extracted'),
          ),
        ),
    );
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0])).not.toContain('Perusahaan');
  });

  it('records a missing file as failed and refuses types it cannot read', async () => {
    expect(await readDocumentText(db, storage, actor, ids.missing)).toBe('failed');
    await expect(readDocumentText(db, storage, actor, ids.image)).rejects.toMatchObject({
      problem: 'not_extractable',
    });
    // A failed read is tried again once the file is there.
    storage.objects.set(`${ids.tA}/${ids.missing}`, new TextEncoder().encode('Pasal 1\nSatu.'));
    expect(await readDocumentText(db, storage, actor, ids.missing)).toBe('ok');
  });

  it('proposes rule-based clauses and adds only the ticked ones', async () => {
    const view = await getClauseSplit(db, ids.tA, ids.regulation);
    expect(view?.split?.confidence).toBe('high');
    expect(view?.proposals.map((p) => p.reference)).toEqual([
      'Pasal 1',
      'Pasal 2 ayat (1)',
      'Pasal 2 ayat (2)',
    ]);
    const n = await addSplitClauses(db, actor, {
      documentId: ids.regulation,
      fingerprint: view!.split!.fingerprint,
      picks: [0, 2],
    });
    expect(n).toBe(2);
    const after = await getClauseSplit(db, ids.tA, ids.regulation);
    expect(after?.proposals.map((p) => p.alreadyExists)).toEqual([true, false, true]);
    expect(after?.existingClauseCount).toBe(2);

    // Existing clauses are skipped, never duplicated or overwritten.
    await expect(
      addSplitClauses(db, actor, {
        documentId: ids.regulation,
        fingerprint: view!.split!.fingerprint,
        picks: [0],
      }),
    ).rejects.toMatchObject({ problem: 'nothing_selected' });
    await expect(
      addSplitClauses(db, actor, { documentId: ids.regulation, fingerprint: 'old', picks: [1] }),
    ).rejects.toBeInstanceOf(ClauseSplitError);
  });

  it('keeps another company out', async () => {
    expect(await getClauseSplit(db, ids.tB, ids.regulation)).toBeNull();
    await expect(
      readDocumentText(db, storage, { tenantId: ids.tB, userId: ids.userA }, ids.regulation),
    ).rejects.toMatchObject({ problem: 'not_found' });
  });

  describe('AI fallback', () => {
    const sent: ModelRequest[] = [];
    const fake = (clauses: unknown): ModelClient => ({
      async complete(req) {
        sent.push(req);
        return {
          model: req.model,
          text: JSON.stringify({ clauses }),
          stop: 'end',
          inputTokens: 2000,
          outputTokens: 300,
        };
      },
    });

    it('is not offered and refuses while the switch is off', async () => {
      await readDocumentText(db, storage, actor, ids.letter);
      const view = await getClauseSplit(db, ids.tA, ids.letter);
      expect(view?.split?.confidence).toBe('none');
      expect(view?.aiAvailable).toBe(false);
      await expect(
        proposeClausesWithAi(db, actor, ids.letter, { client: fake([]) }),
      ).rejects.toMatchObject({
        reason: 'feature_off',
      });
    });

    it('stores proposals cut from the document text, with names masked on the way out', async () => {
      await withSystem(db, (tx) =>
        tx
          .update(tenant)
          .set({
            aiEnabled: true,
            aiProvider: 'anthropic',
            aiModel: 'claude-opus-5-5',
            aiFeatures: ['clause_splitting'],
            aiMonthlyCapMicroUsd: 10_000_000,
          })
          .where(eq(tenant.id, ids.tA)),
      );
      const outcome = await proposeClausesWithAi(db, actor, ids.letter, {
        client: fake([
          {
            reference: 'Paragraf 1',
            heading: null,
            startsWith: 'Dengan hormat, sehubungan dengan',
          },
          {
            reference: 'Paragraf 2',
            heading: 'Batas waktu',
            startsWith: 'Data disampaikan paling lambat',
          },
          { reference: 'Paragraf 9', heading: null, startsWith: 'Kalimat yang tidak ada di surat' },
        ]),
      });
      expect(outcome).toEqual({ status: 'ok', proposed: 2, missing: 1 });
      // The person's name never left in clear text.
      expect(sent.at(-1)!.user).not.toContain('Budi Santoso');
      expect(sent.at(-1)!.user).toContain('[NAME_');

      const view = await getClauseSplit(db, ids.tA, ids.letter);
      expect(view?.aiAvailable).toBe(true);
      expect(view?.aiPending.map((p) => [p.reference, p.text])).toEqual([
        [
          'Paragraf 1',
          'Dengan hormat, sehubungan dengan pemeriksaan, kami minta Saudara Budi Santoso menyampaikan data.',
        ],
        ['Paragraf 2', 'Data disampaikan paling lambat 10 hari kerja. Hormat kami,'],
      ]);
      // Proposals alone create no clauses.
      const clauses = await withTenant(db, ids.tA, (tx) =>
        tx.select().from(clause).where(eq(clause.documentId, ids.letter)),
      );
      expect(clauses).toEqual([]);
    });

    it('a new run replaces undecided proposals', async () => {
      await proposeClausesWithAi(db, actor, ids.letter, {
        client: fake([
          {
            reference: 'Paragraf 1',
            heading: null,
            startsWith: 'Dengan hormat, sehubungan dengan',
          },
          { reference: 'Paragraf 2', heading: null, startsWith: 'Data disampaikan paling lambat' },
        ]),
      });
      const live = await withTenant(db, ids.tA, (tx) =>
        tx.select().from(aiSuggestion).where(eq(aiSuggestion.sourceDocumentId, ids.letter)),
      );
      expect(live.filter((s) => !s.archivedAt)).toHaveLength(2);
      expect(live.filter((s) => s.archivedAt)).toHaveLength(2);
    });

    it('accepts ticked proposals as clauses and rejects the rest, audited', async () => {
      const view = await getClauseSplit(db, ids.tA, ids.letter);
      const [first, second] = view!.aiPending;
      const r = await decideAiClauses(db, actor, {
        documentId: ids.letter,
        shown: [first!.id, second!.id],
        accept: [second!.id],
      });
      expect(r).toEqual({ accepted: 1, rejected: 1 });
      const rows = await withTenant(db, ids.tA, (tx) =>
        tx.select().from(clause).where(eq(clause.documentId, ids.letter)),
      );
      expect(rows.map((c) => c.reference)).toEqual(['Paragraf 2']);
      const decided = await withTenant(db, ids.tA, (tx) =>
        tx.select().from(aiSuggestion).where(eq(aiSuggestion.id, second!.id)),
      );
      expect(decided[0]).toMatchObject({
        status: 'accepted',
        decidedBy: ids.userA,
        resultEntityType: 'clause',
        resultEntityId: rows[0]!.id,
      });
      // Deciding again is refused.
      await expect(
        decideAiClauses(db, actor, { documentId: ids.letter, shown: [first!.id], accept: [] }),
      ).rejects.toMatchObject({ problem: 'stale' });
      const calls = await withTenant(db, ids.tA, (tx) => tx.select().from(aiCall));
      expect(calls.every((c) => c.purpose === 'clause_splitting' && c.status === 'ok')).toBe(true);
    });
  });

  it('keeps the audit chain intact and stores text under RLS', async () => {
    expect(
      await withTenant(db, ids.tA, (tx) => verifyAuditChain(tx, ids.tA)).then((r) => r.ok),
    ).toBe(true);
    const other = await withTenant(db, ids.tB, (tx) => tx.select().from(documentText));
    expect(other).toEqual([]);
  });
});
