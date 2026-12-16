/** Integration tests for AI obligation highlighting (S7.3). */
import type { ModelClient, ModelRequest } from '@rcms/ai';
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acceptObligationSuggestion,
  batchClauses,
  describeProposal,
  getObligationReview,
  getSuggestionForForm,
  proposeObligationsWithAi,
  rejectObligationSuggestion,
} from './ai-suggestions';

const { aiSuggestion, appUser, auditEvent, clause, legalEntity, membership, obligation } = schema;
const { sourceDocument, tenant } = schema;
const LABELS = { appliesTo: 'Applies to', deadline: 'Deadline in the text' };

describe('batchClauses', () => {
  it('keeps order and starts a new batch when the next clause would not fit', () => {
    const c = (n: number) => ({ text: 'x'.repeat(n) });
    expect(batchClauses([c(40), c(50), c(20), c(200), c(5)], 100).map((b) => b.length)).toEqual([
      2, 1, 1, 1,
    ]);
  });
});

describe.skipIf(!testDatabaseUrl)('obligation highlighting', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    t: '01970000-0000-7000-8000-00000000a7a0',
    other: '01970000-0000-7000-8000-00000000a7a9',
    user: '01970000-0000-7000-8000-00000000a7a1',
    pic: '01970000-0000-7000-8000-00000000a7a2',
    entity: '01970000-0000-7000-8000-00000000a7e1',
    doc: '01970000-0000-7000-8000-00000000a7d1',
    empty: '01970000-0000-7000-8000-00000000a7d2',
    c1: '01970000-0000-7000-8000-00000000a7c1',
    c2: '01970000-0000-7000-8000-00000000a7c2',
    c3: '01970000-0000-7000-8000-00000000a7c3',
  };
  const actor = { tenantId: ids.t, userId: ids.user };
  const sent: ModelRequest[] = [];
  const fake = (answer: unknown): ModelClient => ({
    async complete(req) {
      sent.push(req);
      return {
        model: req.model,
        text: JSON.stringify(answer),
        stop: 'end',
        inputTokens: 5000,
        outputTokens: 800,
      };
    },
  });
  const proposal = {
    title: 'Submit monthly report to OJK',
    summary: 'The company submits a monthly report to OJK.',
    appliesTo: 'Direksi',
    frequency: 'monthly',
    deadlineText: 'paling lambat tanggal 15 bulan berikutnya',
    evidence: 'Report and submission receipt',
    quote: 'wajib menyampaikan laporan bulanan kepada OJK',
  };

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.t, name: 'Highlight Co', slug: 'highlight-co' },
        { id: ids.other, name: 'Other', slug: 'other-hl' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.user, email: 'hl@example.test', fullName: 'Dewi Lestari' },
        { id: ids.pic, email: 'hl-pic@example.test', fullName: 'Andi Wijaya' },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.t, userId: ids.user, role: 'compliance' },
        { tenantId: ids.t, userId: ids.pic, role: 'pic' },
      ]);
      await tx.insert(legalEntity).values({
        id: ids.entity,
        tenantId: ids.t,
        name: 'PT Highlight',
        sector: 'securities',
        regulators: ['OJK'],
      });
      const doc = (id: string, number: number) => ({
        id,
        tenantId: ids.t,
        number,
        kind: 'regulation' as const,
        title: `Regulation ${number}`,
        storageKey: id,
        fileName: 'r.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1,
        sha256: id,
      });
      await tx.insert(sourceDocument).values([doc(ids.doc, 1), doc(ids.empty, 2)]);
      await tx.insert(clause).values([
        {
          id: ids.c1,
          tenantId: ids.t,
          documentId: ids.doc,
          reference: 'Pasal 1',
          text: 'Dalam Peraturan ini yang dimaksud dengan Perusahaan adalah ...',
          position: 1,
        },
        {
          id: ids.c2,
          tenantId: ids.t,
          documentId: ids.doc,
          reference: 'Pasal 2 ayat (1)',
          text: 'Perusahaan wajib menyampaikan laporan  bulanan kepada OJK paling lambat tanggal 15 bulan berikutnya. Andi Wijaya bertanggung jawab.',
          position: 2,
        },
        {
          id: ids.c3,
          tenantId: ids.t,
          documentId: ids.doc,
          reference: 'Pasal 3',
          text: 'Perusahaan dilarang menggunakan nama yang menyesatkan.',
          position: 3,
        },
      ]);
    });
  });

  afterAll(async () => {
    await client?.end();
  });

  it('refuses while obligation_extraction is off', async () => {
    await expect(
      proposeObligationsWithAi(db, actor, ids.doc, { client: fake({ clauses: [] }) }),
    ).rejects.toMatchObject({ reason: 'ai_off' });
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
        .where(eq(tenant.id, ids.t)),
    );
    await expect(
      proposeObligationsWithAi(db, actor, ids.doc, { client: fake({ clauses: [] }) }),
    ).rejects.toMatchObject({ reason: 'feature_off' });
    await withSystem(db, (tx) =>
      tx
        .update(tenant)
        .set({ aiFeatures: ['clause_splitting', 'obligation_extraction'] })
        .where(eq(tenant.id, ids.t)),
    );
  });

  it('needs clauses', async () => {
    await expect(
      proposeObligationsWithAi(db, actor, ids.empty, { client: fake({ clauses: [] }) }),
    ).rejects.toMatchObject({ problem: 'no_clauses' });
  });

  it('stores proposals per clause, highlights the quoted words and masks names', async () => {
    const r = await proposeObligationsWithAi(db, actor, ids.doc, {
      client: fake({
        clauses: [
          { key: 'C2', obligations: [proposal] },
          {
            key: 'C3',
            obligations: [
              {
                ...proposal,
                title: 'Do not use misleading names',
                frequency: null,
                deadlineText: null,
                quote: 'dilarang memakai nama yang menyesatkan',
              },
            ],
          },
          // A key that does not exist is ignored.
          { key: 'C99', obligations: [proposal] },
        ],
      }),
    });
    expect(r).toEqual({ status: 'ok', proposed: 2, clauses: 2, failedBatches: 0 });
    const req = sent.at(-1)!;
    expect(req.user).toContain('[C2] Pasal 2 ayat (1)');
    expect(req.user).toContain('securities');
    expect(req.user).not.toContain('Andi Wijaya');

    const review = await getObligationReview(db, ids.t, ids.doc);
    expect(review?.clauses.map((c) => c.reference)).toEqual(['Pasal 2 ayat (1)', 'Pasal 3']);
    const [c2, c3] = review!.clauses;
    const h = c2!.suggestions[0]!.highlight!;
    expect(c2!.text.slice(h.start, h.end)).toBe('wajib menyampaikan laporan  bulanan kepada OJK');
    // A quote the model reworded is not highlighted.
    expect(c3!.suggestions[0]!.highlight).toBeNull();
    // Proposals create nothing by themselves.
    const obligations = await withTenant(db, ids.t, (tx) => tx.select().from(obligation));
    expect(obligations).toEqual([]);
  });

  it('pre-fills the obligation form and saves an edited proposal as an ai_confirmed draft', async () => {
    const review = await getObligationReview(db, ids.t, ids.doc);
    const id = review!.clauses[0]!.suggestions[0]!.id;
    const form = await getSuggestionForForm(db, ids.t, id);
    expect(form).toMatchObject({
      clauseId: ids.c2,
      documentId: ids.doc,
      clauseReference: 'Pasal 2 ayat (1)',
    });
    const description = describeProposal(form!.payload, LABELS);
    expect(description).toContain('Deadline in the text: "paling lambat tanggal 15');

    const created = await acceptObligationSuggestion(
      db,
      actor,
      id,
      {
        title: 'Monthly report to OJK (edited)',
        description,
        sourceClauseId: ids.c2,
        sourceDocumentId: ids.doc,
        frequency: 'monthly',
        riskRating: 'high',
        picUserId: ids.pic,
        evidenceRequired: proposal.evidence,
      },
      description,
    );
    expect(created).toMatchObject({
      origin: 'ai_confirmed',
      status: 'draft',
      legalEntityId: ids.entity,
      sourceClauseId: ids.c2,
    });
    const [s] = await withTenant(db, ids.t, (tx) =>
      tx.select().from(aiSuggestion).where(eq(aiSuggestion.id, id)),
    );
    expect(s).toMatchObject({
      status: 'accepted',
      decidedBy: ids.user,
      resultEntityType: 'obligation',
      resultEntityId: created.id,
      decisionNote: 'Edited: title',
    });
    const events = await withTenant(db, ids.t, (tx) =>
      tx
        .select({ action: auditEvent.action, after: auditEvent.after })
        .from(auditEvent)
        .where(and(eq(auditEvent.entityId, id), eq(auditEvent.action, 'ai_suggestion.accepted'))),
    );
    expect(events[0]!.after).toMatchObject({ obligationId: created.id, editedFields: ['title'] });

    // Accepting twice is refused, and it no longer shows for review.
    await expect(
      acceptObligationSuggestion(
        db,
        actor,
        id,
        { title: 'x', sourceClauseId: ids.c2, frequency: 'once', riskRating: 'low' },
        description,
      ),
    ).rejects.toMatchObject({ problem: 'decided' });
    expect(await getSuggestionForForm(db, ids.t, id)).toBeNull();
    const after = await getObligationReview(db, ids.t, ids.doc);
    expect(after?.accepted).toBe(1);
  });

  it('refuses a save that moved the obligation to another clause', async () => {
    const review = await getObligationReview(db, ids.t, ids.doc);
    const id = review!.clauses[0]!.suggestions[0]!.id;
    await expect(
      acceptObligationSuggestion(
        db,
        actor,
        id,
        { title: 'x', sourceClauseId: ids.c1, frequency: 'once', riskRating: 'low' },
        '',
      ),
    ).rejects.toMatchObject({ problem: 'stale' });
  });

  it('rejects with a reason, audited', async () => {
    const review = await getObligationReview(db, ids.t, ids.doc);
    const id = review!.clauses[0]!.suggestions[0]!.id;
    await rejectObligationSuggestion(db, actor, id, 'Covered by our marketing policy');
    const [s] = await withTenant(db, ids.t, (tx) =>
      tx.select().from(aiSuggestion).where(eq(aiSuggestion.id, id)),
    );
    expect(s).toMatchObject({
      status: 'rejected',
      decisionNote: 'Covered by our marketing policy',
    });
    const final = await getObligationReview(db, ids.t, ids.doc);
    expect(final).toMatchObject({ accepted: 1, rejected: 1, clauses: [] });
  });

  it('reports a model failure without storing anything', async () => {
    const failing: ModelClient = {
      async complete(req) {
        return { model: req.model, text: 'not json', stop: 'end', inputTokens: 1, outputTokens: 1 };
      },
    };
    expect(await proposeObligationsWithAi(db, actor, ids.doc, { client: failing })).toEqual({
      status: 'invalid_output',
    });
  });

  it('keeps other companies out and the audit chain intact', async () => {
    expect(await getObligationReview(db, ids.other, ids.doc)).toBeNull();
    expect(await withTenant(db, ids.t, (tx) => verifyAuditChain(tx, ids.t)).then((r) => r.ok)).toBe(
      true,
    );
  });
});
