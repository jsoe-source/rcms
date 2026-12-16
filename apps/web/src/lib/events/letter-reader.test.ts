/** Tests for the regulator letter reader (S7.5). */
import type { ModelClient, ModelRequest } from '@rcms/ai';
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryStorage } from '../documents/storage';
import {
  applyLetterSummary,
  getLetterAskForForm,
  getLetterReview,
  letterFiles,
  letterParts,
  proposeDeadline,
  readLetterWithAi,
  rejectLetterSummary,
} from './letter-reader';

const { aiSuggestion, appUser, auditEvent, eventFile, issuer, legalEntity, membership } = schema;
const { obligation, regulatoryEvent, tenant } = schema;

const deadline = {
  quote: 'paling lambat 10 (sepuluh) hari kerja sejak tanggal surat ini',
  count: 10,
  unit: 'working_days' as const,
  countsFrom: 'letter_date' as const,
  fixedDate: null,
};

describe('proposeDeadline', () => {
  it('counts working days on the company calendar from the event date', () => {
    const p = proposeDeadline(deadline, '2026-12-15', 'non_business_day');
    expect(p).toMatchObject({ kind: 'counted', date: '2026-12-31', from: '2026-12-15' });
  });

  it('needs the cuti bersama setting before counting working days', () => {
    expect(proposeDeadline(deadline, '2026-12-15', null)).toEqual({ kind: 'needs_policy' });
    expect(
      proposeDeadline({ ...deadline, unit: 'calendar_days', count: 14 }, '2026-12-15', null),
    ).toMatchObject({ kind: 'counted', date: '2026-12-29' });
  });

  it('uses a fixed date only when it is not before the event', () => {
    const fixed = { ...deadline, count: null, unit: null, fixedDate: '2027-01-08' };
    expect(proposeDeadline(fixed, '2026-12-15', null)).toEqual({
      kind: 'fixed',
      date: '2027-01-08',
    });
    expect(proposeDeadline({ ...fixed, fixedDate: '2026-12-01' }, '2026-12-15', null)).toEqual({
      kind: 'not_countable',
    });
  });

  it('says so when there is no deadline, no number, or no holiday list for the year', () => {
    expect(proposeDeadline(null, '2026-12-15', 'business_day')).toEqual({ kind: 'none' });
    expect(proposeDeadline({ ...deadline, count: null }, '2026-12-15', 'business_day')).toEqual({
      kind: 'not_countable',
    });
    expect(proposeDeadline(deadline, '2027-12-24', 'business_day')).toEqual({
      kind: 'calendar_missing',
    });
  });
});

describe('letterParts', () => {
  it('splits text around marks', () => {
    expect(
      letterParts('abcdef', [{ start: 1, end: 3, kind: 'ask', n: 1 }]).map((p) => p.text),
    ).toEqual(['a', 'bc', 'def']);
  });
});

describe.skipIf(!testDatabaseUrl)('letter reader', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    t: '01970000-0000-7000-8000-00000000b5a0',
    other: '01970000-0000-7000-8000-00000000b5a9',
    user: '01970000-0000-7000-8000-00000000b5a1',
    pic: '01970000-0000-7000-8000-00000000b5a2',
    entity: '01970000-0000-7000-8000-00000000b5e1',
    ojk: '01970000-0000-7000-8000-00000000b5b1',
    event: '01970000-0000-7000-8000-00000000b5c1',
    letter: '01970000-0000-7000-8000-00000000b5f1',
    picture: '01970000-0000-7000-8000-00000000b5f2',
  };
  const actor = { tenantId: ids.t, userId: ids.user };
  const storage = new MemoryStorage();
  const text = {
    title: (code: string, title: string) => `Respond: ${code} ${title}`,
    evidence: 'Reply letter',
  };
  const clock = { today: '2026-12-16' };
  const LETTER = [
    'Nomor: S-[NOMOR]/PLACEHOLDER/2026',
    'Jakarta, 15 Desember 2026',
    'Dengan ini kami meminta Saudara untuk menyampaikan data transaksi nasabah dan',
    'memberikan penjelasan tertulis atas keterlambatan laporan.',
    'Data disampaikan paling lambat 10 (sepuluh) hari kerja sejak tanggal surat ini.',
    'Hubungi Andi Wijaya melalui andi@contoh.test.',
  ].join('\n');
  const answer = {
    summary: 'OJK meminta data transaksi dan penjelasan keterlambatan.',
    referenceNo: 'S-[NOMOR]/PLACEHOLDER/2026',
    letterDate: '2026-12-15',
    sender: 'OJK',
    addressedTo: 'Direksi',
    asks: [
      {
        what: 'Kirim data transaksi',
        quote: 'menyampaikan data transaksi nasabah',
        ownDeadlineText: null,
      },
      {
        what: 'Beri penjelasan',
        quote: 'memberikan penjelasan tertulis atas keterlambatan laporan',
        ownDeadlineText: 'paling lambat 5 hari kerja',
      },
    ],
    responseDeadline: deadline,
  };
  const sent: ModelRequest[] = [];
  const fake = (a: unknown): ModelClient => ({
    async complete(req) {
      sent.push(req);
      return {
        model: req.model,
        text: JSON.stringify(a),
        stop: 'end',
        inputTokens: 3000,
        outputTokens: 400,
      };
    },
  });
  let suggestionId = '';

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    storage.objects.set('letters/one.txt', new TextEncoder().encode(LETTER));
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        {
          id: ids.t,
          name: 'Letter Co',
          slug: 'letter-co',
          collectiveLeavePolicy: 'non_business_day',
        },
        { id: ids.other, name: 'Other', slug: 'other-letter' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.user, email: 'lr@example.test', fullName: 'Dewi Lestari' },
        { id: ids.pic, email: 'lr-pic@example.test', fullName: 'Andi Wijaya' },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.t, userId: ids.user, role: 'compliance' },
        { tenantId: ids.t, userId: ids.pic, role: 'pic' },
      ]);
      await tx
        .insert(legalEntity)
        .values({ id: ids.entity, tenantId: ids.t, name: 'PT Letter', sector: 'securities' });
      await tx.insert(issuer).values({
        id: ids.ojk,
        tenantId: ids.t,
        name: 'Regulator (placeholder)',
        shortName: 'OJK',
        kind: 'regulator',
      });
      await tx.insert(regulatoryEvent).values({
        id: ids.event,
        tenantId: ids.t,
        number: 1,
        legalEntityId: ids.entity,
        kind: 'letter_in',
        issuerId: ids.ojk,
        title: 'Letter asking for data (placeholder)',
        occurredOn: '2026-12-15',
        internalPicUserId: ids.pic,
        regulatorContact: 'Supervisor (placeholder)',
      });
      const file = (id: string, key: string, name: string, mime: string) => ({
        id,
        tenantId: ids.t,
        eventId: ids.event,
        storageKey: key,
        fileName: name,
        mimeType: mime,
        sizeBytes: 100,
        sha256: id,
      });
      await tx
        .insert(eventFile)
        .values([
          file(ids.letter, 'letters/one.txt', 'surat.txt', 'text/plain'),
          file(ids.picture, 'letters/photo.png', 'photo.png', 'image/png'),
        ]);
    });
  });

  afterAll(async () => {
    await client?.end();
  });

  it('lists only files it can read', async () => {
    expect((await letterFiles(db, ids.t, ids.event)).map((f) => f.id)).toEqual([ids.letter]);
    expect(await letterFiles(db, ids.other, ids.event)).toEqual([]);
  });

  it('refuses while AI or letter_summary is off', async () => {
    await expect(
      readLetterWithAi(db, storage, actor, ids.event, ids.letter, { client: fake(answer) }),
    ).rejects.toMatchObject({ reason: 'ai_off' });
    await withSystem(db, (tx) =>
      tx
        .update(tenant)
        .set({
          aiEnabled: true,
          aiProvider: 'anthropic',
          aiModel: 'claude-opus-5-5',
          aiFeatures: ['obligation_extraction'],
          aiMonthlyCapMicroUsd: 10_000_000,
        })
        .where(eq(tenant.id, ids.t)),
    );
    await expect(
      readLetterWithAi(db, storage, actor, ids.event, ids.letter, { client: fake(answer) }),
    ).rejects.toMatchObject({ reason: 'feature_off' });
    await withSystem(db, (tx) =>
      tx
        .update(tenant)
        .set({ aiFeatures: ['letter_summary'] })
        .where(eq(tenant.id, ids.t)),
    );
    expect(sent).toHaveLength(0);
  });

  it('refuses a file it cannot read, or one from another event', async () => {
    await expect(
      readLetterWithAi(db, storage, actor, ids.event, ids.picture, { client: fake(answer) }),
    ).rejects.toMatchObject({ problem: 'not_extractable' });
    await expect(
      readLetterWithAi(db, storage, { ...actor, tenantId: ids.other }, ids.event, ids.letter, {
        client: fake(answer),
      }),
    ).rejects.toMatchObject({ problem: 'not_found' });
  });

  it('stores a masked read as a draft and changes nothing on the event', async () => {
    const r = await readLetterWithAi(db, storage, actor, ids.event, ids.letter, {
      client: fake(answer),
    });
    expect(r.status).toBe('ok');
    suggestionId = r.status === 'ok' ? r.suggestionId : '';
    const req = sent.at(-1)!;
    expect(req.user).toContain('<document');
    expect(req.user).not.toContain('Andi Wijaya');
    expect(req.user).not.toContain('andi@contoh.test');
    const [event] = await withTenant(db, ids.t, (tx) =>
      tx.select().from(regulatoryEvent).where(eq(regulatoryEvent.id, ids.event)),
    );
    expect(event).toMatchObject({ description: null, referenceNo: null, respondByOn: null });

    // Reading again replaces the undecided draft.
    const again = await readLetterWithAi(db, storage, actor, ids.event, ids.letter, {
      client: fake(answer),
    });
    const pending = await withTenant(db, ids.t, (tx) =>
      tx
        .select({ id: aiSuggestion.id, archivedAt: aiSuggestion.archivedAt })
        .from(aiSuggestion)
        .where(eq(aiSuggestion.regulatoryEventId, ids.event)),
    );
    expect(pending.filter((p) => !p.archivedAt)).toHaveLength(1);
    suggestionId = again.status === 'ok' ? again.suggestionId : '';
  });

  it('shows the letter with asks and deadline marked, and the counted date', async () => {
    const review = await getLetterReview(db, storage, ids.t, ids.event);
    const draft = review!.draft!;
    expect(draft.status).toBe('pending');
    expect(draft.text).toContain('Andi Wijaya'); // the person sees the real letter
    expect(draft.marks.map((m) => m.kind)).toEqual(['ask', 'ask', 'deadline']);
    expect(draft.unquotedAsks).toEqual([]);
    expect(draft.deadline).toMatchObject({ kind: 'counted', date: '2026-12-31' });
    expect(await getLetterReview(db, storage, ids.other, ids.event)).toBeNull();
  });

  it('applies the reviewed draft: event updated, response obligation created, audited', async () => {
    await expect(
      applyLetterSummary(
        db,
        actor,
        {
          suggestionId,
          description: 'Edited summary.',
          referenceNo: answer.referenceNo,
          respondByOn: '2026-12-31',
          responseRisk: '',
        },
        text,
        clock,
      ),
    ).rejects.toMatchObject({ problem: 'response_risk' });

    const r = await applyLetterSummary(
      db,
      actor,
      {
        suggestionId,
        description: 'Edited summary.',
        referenceNo: answer.referenceNo,
        respondByOn: '2026-12-31',
        responseRisk: 'high',
      },
      text,
      clock,
    );
    expect(r.edited).toEqual(['summary']);
    const [event] = await withTenant(db, ids.t, (tx) =>
      tx.select().from(regulatoryEvent).where(eq(regulatoryEvent.id, ids.event)),
    );
    expect(event).toMatchObject({
      description: 'Edited summary.',
      referenceNo: answer.referenceNo,
      respondByOn: '2026-12-31',
      regulatorContact: 'Supervisor (placeholder)',
      internalPicUserId: ids.pic,
    });
    const [ob] = await withTenant(db, ids.t, (tx) =>
      tx.select().from(obligation).where(eq(obligation.regulatoryEventId, ids.event)),
    );
    expect(ob).toMatchObject({ firstDueOn: '2026-12-31', riskRating: 'high', picUserId: ids.pic });
    const [s] = await withTenant(db, ids.t, (tx) =>
      tx.select().from(aiSuggestion).where(eq(aiSuggestion.id, suggestionId)),
    );
    expect(s).toMatchObject({
      status: 'accepted',
      decidedBy: ids.user,
      decisionNote: 'edited: summary',
      resultEntityId: ids.event,
    });
    const audits = await withTenant(db, ids.t, (tx) =>
      tx
        .select({ action: auditEvent.action, after: auditEvent.after })
        .from(auditEvent)
        .where(and(eq(auditEvent.entityId, ids.event))),
    );
    const actions = audits.map((a) => a.action);
    expect(actions).toContain('regulatory_event.ai_letter_read');
    expect(actions).toContain('regulatory_event.updated');
    expect(actions).toContain('regulatory_event.ai_letter_applied');
    expect(JSON.stringify(audits)).not.toContain('Andi Wijaya');
    expect(await withTenant(db, ids.t, (tx) => verifyAuditChain(tx, ids.t)).then((v) => v.ok)).toBe(
      true,
    );

    // Applying twice is refused; the review still shows the applied draft.
    await expect(
      applyLetterSummary(
        db,
        actor,
        { suggestionId, description: 'x', referenceNo: '', respondByOn: '', responseRisk: '' },
        text,
        clock,
      ),
    ).rejects.toMatchObject({ problem: 'decided' });
    expect((await getLetterReview(db, storage, ids.t, ids.event))!.draft!.status).toBe('accepted');
  });

  it('pre-fills an obligation from an ask with its own deadline', async () => {
    const form = await getLetterAskForForm(db, ids.t, suggestionId, 2);
    expect(form).toMatchObject({ ask: { ownDeadlineText: 'paling lambat 5 hari kerja' } });
    expect(await getLetterAskForForm(db, ids.t, suggestionId, 9)).toBeNull();
    expect(await getLetterAskForForm(db, ids.other, suggestionId, 2)).toBeNull();
  });

  it('discards a draft with a reason', async () => {
    const r = await readLetterWithAi(db, storage, actor, ids.event, ids.letter, {
      client: fake(answer),
    });
    const id = r.status === 'ok' ? r.suggestionId : '';
    await rejectLetterSummary(db, actor, id, 'Wrong file');
    const [s] = await withTenant(db, ids.t, (tx) =>
      tx.select().from(aiSuggestion).where(eq(aiSuggestion.id, id)),
    );
    expect(s).toMatchObject({ status: 'rejected', decisionNote: 'Wrong file' });
    await expect(rejectLetterSummary(db, actor, id, '')).rejects.toMatchObject({
      problem: 'decided',
    });
  });
});
