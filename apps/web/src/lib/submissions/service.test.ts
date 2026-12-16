/** Tests for submission packs (S8.3, ADR 0039): required items, ticks per deadline, cover notes. */
import type { ModelClient, ModelRequest } from '@rcms/ai';
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryStorage } from '../documents/storage';
import {
  createCoverNote,
  draftBodyWithAi,
  getLetter,
  listOccurrenceLetters,
  subjectHref,
} from '../letters/outgoing';
import { saveLetterTemplate } from '../letters/templates';
import { changeObligationStatus, createObligation } from '../obligations/service';
import { transitionOccurrence } from '../occurrences/service';
import { giveEvidence } from '../occurrences/test-evidence';
import {
  acceptRequiredItems,
  addRequiredItem,
  archiveRequiredItem,
  getPendingItems,
  getSubmissionPack,
  listRequiredItems,
  MAX_REQUIRED_ITEMS,
  packProgress,
  rejectRequiredItems,
  setItemCheck,
  suggestRequiredItems,
} from './service';

const { aiSuggestion, appUser, auditEvent, clause, evidence, issuer, legalEntity } = schema;
const { membership, occurrence, requiredItem, sourceDocument, submissionCheck, tenant } = schema;

describe.skipIf(!testDatabaseUrl)('submission packs', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    t: '01970000-0000-7000-8000-00000000d9a0',
    other: '01970000-0000-7000-8000-00000000d9a9',
    admin: '01970000-0000-7000-8000-00000000d9a1',
    pic: '01970000-0000-7000-8000-00000000d9a2',
    otherPic: '01970000-0000-7000-8000-00000000d9a3',
    entity: '01970000-0000-7000-8000-00000000d9e1',
    ojk: '01970000-0000-7000-8000-00000000d9b1',
    doc: '01970000-0000-7000-8000-00000000d9d1',
    clause: '01970000-0000-7000-8000-00000000d9c1',
  };
  const admin = { tenantId: ids.t, userId: ids.admin, role: 'admin' as const };
  const pic = { tenantId: ids.t, userId: ids.pic, role: 'pic' as const };
  const otherPic = { tenantId: ids.t, userId: ids.otherPic, role: 'pic' as const };
  const sent: ModelRequest[] = [];
  const fake = (a: unknown): ModelClient => ({
    async complete(req) {
      sent.push(req);
      return {
        model: req.model,
        text: JSON.stringify(a),
        stop: 'end',
        inputTokens: 900,
        outputTokens: 200,
      };
    },
  });
  let obligationId = '';
  let first = '';
  let second = '';

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.t, name: 'Pack Co', slug: 'pack-co' },
        { id: ids.other, name: 'Other', slug: 'pack-other' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'pk-admin@example.test', fullName: 'Dewi Lestari' },
        { id: ids.pic, email: 'pk-pic@example.test', fullName: 'Andi Wijaya' },
        { id: ids.otherPic, email: 'pk-pic2@example.test', fullName: 'Budi Santoso' },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.t, userId: ids.admin, role: 'admin' },
        { tenantId: ids.t, userId: ids.pic, role: 'pic' },
        { tenantId: ids.t, userId: ids.otherPic, role: 'pic' },
      ]);
      await tx
        .insert(legalEntity)
        .values({ id: ids.entity, tenantId: ids.t, name: 'PT Pack', sector: 'securities' });
      await tx.insert(issuer).values({
        id: ids.ojk,
        tenantId: ids.t,
        name: 'Regulator (placeholder)',
        shortName: 'OJK',
        kind: 'regulator',
      });
      await tx.insert(sourceDocument).values({
        id: ids.doc,
        tenantId: ids.t,
        number: 1,
        kind: 'regulation',
        title: 'Regulation (placeholder)',
        issuerId: ids.ojk,
        storageKey: ids.doc,
        fileName: 'r.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1,
        sha256: ids.doc,
      });
      await tx.insert(clause).values({
        id: ids.clause,
        tenantId: ids.t,
        documentId: ids.doc,
        reference: 'Pasal 3',
        text: 'Laporan bulanan disampaikan dengan surat pengantar dan dilampiri neraca percobaan.',
        position: 1,
      });
    });
    const o = await createObligation(db, admin, {
      title: 'Monthly report (placeholder)',
      legalEntityId: ids.entity,
      sourceDocumentId: ids.doc,
      sourceClauseId: ids.clause,
      frequency: 'monthly',
      riskRating: 'high',
      picUserId: ids.pic,
      firstDueOn: '2027-01-31',
      businessDayRule: 'keep',
      reminderMode: 'none',
      evidenceRequired: 'Report and trial balance',
    });
    obligationId = o.id;
    await changeObligationStatus(db, admin, o.id, 'active', { today: '2027-01-01' });
    const occ = await withTenant(db, ids.t, (tx) =>
      tx
        .select({ id: occurrence.id })
        .from(occurrence)
        .where(eq(occurrence.obligationId, o.id))
        .orderBy(occurrence.nominalOn),
    );
    first = occ[0]!.id;
    second = occ[1]!.id;
  });

  afterAll(async () => {
    await client?.end();
  });

  it('lets a person add and remove required items, audited', async () => {
    await expect(addRequiredItem(db, admin, obligationId, '  ')).rejects.toMatchObject({
      problem: 'invalid',
    });
    await expect(
      addRequiredItem(db, admin, '01970000-0000-7000-8000-0000000000ff', 'x'),
    ).rejects.toMatchObject({ problem: 'not_found' });
    const a = await addRequiredItem(db, admin, obligationId, 'Monthly report');
    const b = await addRequiredItem(db, admin, obligationId, 'Draft to remove');
    expect([a.position, b.position]).toEqual([1, 2]);
    await archiveRequiredItem(db, admin, b.id);
    await expect(archiveRequiredItem(db, admin, b.id)).rejects.toMatchObject({
      problem: 'not_found',
    });
    expect((await listRequiredItems(db, ids.t, obligationId)).map((i) => i.label)).toEqual([
      'Monthly report',
    ]);
    const actions = await withTenant(db, ids.t, (tx) =>
      tx
        .select({ action: auditEvent.action })
        .from(auditEvent)
        .where(eq(auditEvent.entityType, 'required_item')),
    );
    expect(actions.map((r) => r.action).sort()).toEqual([
      'required_item.archived',
      'required_item.created',
      'required_item.created',
    ]);
  });

  it('suggests items with AI only when switched on, and adds only what a person picks', async () => {
    await expect(suggestRequiredItems(db, admin, obligationId)).rejects.toMatchObject({
      reason: 'ai_off',
    });
    await withSystem(db, (tx) =>
      tx
        .update(tenant)
        .set({
          aiEnabled: true,
          aiProvider: 'anthropic',
          aiModel: 'claude-opus-5-5',
          aiFeatures: ['letter_drafting'],
          aiMonthlyCapMicroUsd: 10_000_000,
        })
        .where(eq(tenant.id, ids.t)),
    );
    await expect(suggestRequiredItems(db, admin, obligationId)).rejects.toMatchObject({
      reason: 'feature_off',
    });
    await withSystem(db, (tx) =>
      tx
        .update(tenant)
        .set({ aiFeatures: ['letter_drafting', 'submission_pack'] })
        .where(eq(tenant.id, ids.t)),
    );
    const answer = {
      items: [
        { label: 'Cover letter', quote: 'disampaikan dengan surat pengantar' },
        { label: 'Trial balance', quote: 'dilampiri neraca percobaan' },
        { label: 'Board approval', quote: 'disetujui direksi' },
      ],
    };
    const r = await suggestRequiredItems(db, admin, obligationId, { client: fake(answer) });
    expect(r.status).toBe('ok');
    // The clause is delimited as data and the existing items are listed.
    const user = sent.at(-1)!.user;
    expect(user).toContain('neraca percobaan');
    expect(user).toContain('Monthly report');

    const pending = await getPendingItems(db, ids.t, obligationId);
    expect(pending?.quoteFound).toEqual([true, true, false]);
    // Nothing was added yet.
    expect(await listRequiredItems(db, ids.t, obligationId)).toHaveLength(1);

    await expect(
      acceptRequiredItems(db, admin, pending!.id, [{ index: 7, label: 'x' }]),
    ).rejects.toMatchObject({ problem: 'invalid' });
    await acceptRequiredItems(db, admin, pending!.id, [
      { index: 0, label: 'Cover letter (signed)' },
      { index: 1, label: 'Trial balance' },
    ]);
    const items = await listRequiredItems(db, ids.t, obligationId);
    expect(items.map((i) => i.label)).toEqual([
      'Monthly report',
      'Cover letter (signed)',
      'Trial balance',
    ]);
    expect(items[1]!.aiSuggestionId).toBe(pending!.id);
    const [s] = await withTenant(db, ids.t, (tx) =>
      tx.select().from(aiSuggestion).where(eq(aiSuggestion.id, pending!.id)),
    );
    expect(s).toMatchObject({ status: 'accepted', obligationId, kind: 'required_items' });
    expect(s!.decisionNote).toBe('Added 2 of 3, 1 reworded');
    await expect(rejectRequiredItems(db, admin, pending!.id)).rejects.toMatchObject({
      problem: 'decided',
    });

    // A second suggestion can be discarded; nothing is added.
    await suggestRequiredItems(db, admin, obligationId, { client: fake({ items: [] }) });
    const again = await getPendingItems(db, ids.t, obligationId);
    await rejectRequiredItems(db, admin, again!.id);
    expect(await getPendingItems(db, ids.t, obligationId)).toBeNull();
    expect(await listRequiredItems(db, ids.t, obligationId)).toHaveLength(3);
  });

  it('caps the number of items per obligation', async () => {
    const o = await createObligation(db, admin, {
      title: 'Many items (placeholder)',
      legalEntityId: ids.entity,
      frequency: 'once',
      riskRating: 'low',
      picUserId: ids.pic,
      firstDueOn: '2027-03-31',
      businessDayRule: 'keep',
      reminderMode: 'none',
    });
    for (let i = 0; i < MAX_REQUIRED_ITEMS; i++)
      await addRequiredItem(db, admin, o.id, `Item ${i}`);
    await expect(addRequiredItem(db, admin, o.id, 'One too many')).rejects.toMatchObject({
      problem: 'too_many',
    });
  });

  it('ticks items per deadline with the same rights as evidence', async () => {
    const [report, cover, trial] = await listRequiredItems(db, ids.t, obligationId);
    await giveEvidence(db, ids.t, first);
    const [file] = await withTenant(db, ids.t, (tx) =>
      tx.select({ id: evidence.id }).from(evidence).where(eq(evidence.occurrenceId, first)),
    );
    await giveEvidence(db, ids.t, second);
    const [otherFile] = await withTenant(db, ids.t, (tx) =>
      tx.select({ id: evidence.id }).from(evidence).where(eq(evidence.occurrenceId, second)),
    );

    await expect(
      setItemCheck(db, otherPic, first, report!.id, { checked: true }),
    ).rejects.toMatchObject({ problem: 'not_assigned' });
    // A file from another deadline cannot be linked.
    await expect(
      setItemCheck(db, pic, first, report!.id, { checked: true, evidenceId: otherFile!.id }),
    ).rejects.toMatchObject({ problem: 'invalid' });

    await setItemCheck(db, pic, first, report!.id, {
      checked: true,
      evidenceId: file!.id,
      note: 'Final version',
    });
    await setItemCheck(db, pic, first, cover!.id, { checked: true });
    // Saving the same tick again changes nothing; unticking archives it.
    await setItemCheck(db, pic, first, cover!.id, { checked: true });
    await setItemCheck(db, pic, first, cover!.id, { checked: false });
    await setItemCheck(db, pic, first, trial!.id, { checked: true });

    const pack = await getSubmissionPack(db, ids.t, first);
    expect(pack?.ready).toBe(2);
    expect(pack?.regulator?.shortName).toBe('OJK');
    expect(pack?.items.map((i) => Boolean(i.check))).toEqual([true, false, true]);
    expect(pack?.items[0]!.check).toMatchObject({
      evidenceId: file!.id,
      note: 'Final version',
      checkedByName: 'Andi Wijaya',
    });
    const progress = await packProgress(db, ids.t, [first, second]);
    expect(progress.get(first)).toEqual({ ready: 2, total: 3 });
    expect(progress.get(second)).toEqual({ ready: 0, total: 3 });

    const rows = await withTenant(db, ids.t, (tx) =>
      tx.select().from(submissionCheck).where(eq(submissionCheck.occurrenceId, first)),
    );
    // Three live ticks plus the archived one: history is kept.
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => r.archivedAt)).toHaveLength(1);

    // Once submitted, the checklist is locked like evidence.
    await transitionOccurrence(db, pic, first, 'submit', null);
    await expect(setItemCheck(db, pic, first, cover!.id, { checked: true })).rejects.toMatchObject({
      problem: 'locked',
    });
  });

  it('starts a cover note for a deadline from the template and required items', async () => {
    await expect(createCoverNote(db, admin, second, 'id')).rejects.toMatchObject({
      problem: 'no_template',
    });
    await saveLetterTemplate(db, admin, {
      legalEntityId: ids.entity,
      language: 'id',
      letterheadName: 'PT Pack',
      place: 'Jakarta',
      numberFormat: '{seq:3}/COMP/{year}',
      signatoryTitle: 'Direktur Kepatuhan',
    });
    const letter = await createCoverNote(db, admin, second, 'id');
    expect(letter).toMatchObject({
      occurrenceId: second,
      regulatoryEventId: null,
      subject: 'Penyampaian Monthly report (placeholder)',
      attachment: '3 (tiga) berkas',
    });
    expect(letter.addressee).toContain('Regulator (placeholder)');
    expect(letter.body).toContain('1. Monthly report\n2. Cover letter (signed)\n3. Trial balance');
    expect(letter.body).toContain('28 Februari 2027');
    expect(subjectHref(letter)).toBe(`/deadlines/${second}/pack#cover`);
    expect((await listOccurrenceLetters(db, ids.t, second)).map((l) => l.id)).toEqual([letter.id]);
    const found = await getLetter(db, ids.t, letter.id);
    expect(found?.event).toBeNull();
    expect(found?.cover?.obligationTitle).toBe('Monthly report (placeholder)');

    // AI drafts a cover-note body from items and evidence, never from a letter file.
    await expect(
      draftBodyWithAi(db, new MemoryStorage(), admin, letter.id, {
        fileId: '01970000-0000-7000-8000-0000000000ff',
      }),
    ).rejects.toMatchObject({ problem: 'not_found' });
    const r = await draftBodyWithAi(
      db,
      new MemoryStorage(),
      admin,
      letter.id,
      { points: '' },
      {
        client: fake({
          paragraphs: [
            { text: 'Bersama ini kami sampaikan laporan bulanan.', sources: ['I1', 'Z1'] },
          ],
          attachments: ['E1'],
          openQuestions: [],
        }),
      },
    );
    expect(r.status).toBe('ok');
    const user = sent.at(-1)!.user;
    expect(user).toContain('I1: required item: Monthly report');
    expect(user).toContain('cover note');
    const [suggestion] = await withTenant(db, ids.t, (tx) =>
      tx.select().from(aiSuggestion).where(eq(aiSuggestion.kind, 'letter_body')),
    );
    expect(suggestion).toMatchObject({ obligationId, regulatoryEventId: null });
  });

  it('keeps packs to their own company and the audit chain intact', async () => {
    expect(await getSubmissionPack(db, ids.other, first)).toBeNull();
    expect(await listRequiredItems(db, ids.other, obligationId)).toEqual([]);
    for (const table of [requiredItem, submissionCheck]) {
      expect(await withTenant(db, ids.other, (tx) => tx.select().from(table))).toEqual([]);
    }
    const other = { tenantId: ids.other, userId: ids.admin, role: 'admin' as const };
    await expect(addRequiredItem(db, other, obligationId, 'x')).rejects.toMatchObject({
      problem: 'not_found',
    });
    expect((await withTenant(db, ids.t, (tx) => verifyAuditChain(tx, ids.t))).ok).toBe(true);
  });
});
