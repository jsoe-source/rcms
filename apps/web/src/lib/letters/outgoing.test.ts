/** Tests for outgoing response letters (S8.2): drafting, AI body, numbering, export. */
import type { ModelClient, ModelRequest } from '@rcms/ai';
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryStorage } from '../documents/storage';
import { imageSize, pdfSafe, renderDocx, renderPdf, wrap } from './export';
import {
  createResponseLetter,
  discardAiBody,
  draftBodyWithAi,
  finalizeLetter,
  getLetter,
  getPendingBody,
  insertAiBody,
  listEventLetters,
  updateLetter,
} from './outgoing';
import { saveLetterTemplate, setLetterLogo, sniffLogo } from './templates';

const { aiSuggestion, appUser, auditEvent, eventFile, issuer, legalEntity, membership } = schema;
const { letterNumberCounter, outgoingLetter, regulatoryEvent, tenant } = schema;

// A 1×1 transparent PNG.
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

describe('letter export helpers', () => {
  it('reads image sizes and logo types from bytes', () => {
    expect(imageSize(PNG)).toEqual({ width: 1, height: 1 });
    expect(sniffLogo(PNG)).toBe('image/png');
    expect(sniffLogo(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffLogo(new TextEncoder().encode('<svg/>'))).toBeNull();
  });

  it('keeps only characters the PDF fonts can draw', () => {
    expect(pdfSafe('Rp 1.000 – “ok” ✓\t')).toBe('Rp 1.000 – “ok” ? ');
  });
});

describe.skipIf(!testDatabaseUrl)('outgoing letters', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    t: '01970000-0000-7000-8000-00000000d8a0',
    other: '01970000-0000-7000-8000-00000000d8a9',
    user: '01970000-0000-7000-8000-00000000d8a1',
    entity: '01970000-0000-7000-8000-00000000d8e1',
    ojk: '01970000-0000-7000-8000-00000000d8b1',
    event: '01970000-0000-7000-8000-00000000d8c1',
    meeting: '01970000-0000-7000-8000-00000000d8c2',
    letterFile: '01970000-0000-7000-8000-00000000d8f1',
    dataFile: '01970000-0000-7000-8000-00000000d8f2',
  };
  const actor = { tenantId: ids.t, userId: ids.user };
  const storage = new MemoryStorage();
  const clock = { today: '2026-12-16' };
  const sent: ModelRequest[] = [];
  const fake = (a: unknown): ModelClient => ({
    async complete(req) {
      sent.push(req);
      return {
        model: req.model,
        text: JSON.stringify(a),
        stop: 'end',
        inputTokens: 2000,
        outputTokens: 500,
      };
    },
  });
  const answer = {
    paragraphs: [
      { text: 'Menunjuk surat Bapak/Ibu, bersama ini kami sampaikan data.', sources: ['L'] },
      { text: 'Data transaksi terlampir.', sources: ['A1', 'E1', 'X9'] },
      { text: 'Laporan disampaikan pada [tanggal penyampaian].', sources: ['P'] },
    ],
    attachments: ['E1', 'E7'],
    openQuestions: ['Kapan laporan disampaikan?'],
  };
  let letterId = '';

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    storage.objects.set(
      'letters/ojk.txt',
      new TextEncoder().encode('Mohon sampaikan data transaksi. Hubungi Dewi Lestari.'),
    );
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.t, name: 'Reply Co', slug: 'reply-co' },
        { id: ids.other, name: 'Other', slug: 'reply-other' },
      ]);
      await tx
        .insert(appUser)
        .values({ id: ids.user, email: 'ol@example.test', fullName: 'Dewi Lestari' });
      await tx.insert(membership).values({ tenantId: ids.t, userId: ids.user, role: 'admin' });
      await tx
        .insert(legalEntity)
        .values({ id: ids.entity, tenantId: ids.t, name: 'PT Reply', sector: 'securities' });
      await tx.insert(issuer).values({
        id: ids.ojk,
        tenantId: ids.t,
        name: 'Regulator (placeholder)',
        shortName: 'OJK',
        kind: 'regulator',
      });
      const ev = {
        tenantId: ids.t,
        legalEntityId: ids.entity,
        issuerId: ids.ojk,
        occurredOn: '2026-12-15',
      };
      await tx.insert(regulatoryEvent).values([
        {
          ...ev,
          id: ids.event,
          number: 1,
          kind: 'query',
          title: 'Request for data (placeholder)',
          referenceNo: 'S-1/PLACEHOLDER/2026',
        },
        { ...ev, id: ids.meeting, number: 2, kind: 'meeting', title: 'Meeting' },
      ]);
      const file = (id: string, key: string, name: string) => ({
        id,
        tenantId: ids.t,
        eventId: ids.event,
        storageKey: key,
        fileName: name,
        mimeType: 'text/plain',
        sizeBytes: 10,
        sha256: id,
      });
      await tx
        .insert(eventFile)
        .values([
          file(ids.letterFile, 'letters/ojk.txt', 'surat-ojk.txt'),
          file(ids.dataFile, 'letters/data.txt', 'data-transaksi.txt'),
        ]);
    });
  });

  afterAll(async () => {
    await client?.end();
  });

  it('needs a template, and only answers queries, examinations and letters received', async () => {
    await expect(createResponseLetter(db, actor, ids.event, 'id')).rejects.toMatchObject({
      problem: 'no_template',
    });
    await saveLetterTemplate(db, actor, {
      legalEntityId: ids.entity,
      language: 'id',
      letterheadName: 'PT Reply',
      place: 'Jakarta',
      numberFormat: '{seq:3}/COMP/{month_roman}/{year}',
      signatoryTitle: 'Direktur Kepatuhan',
    });
    await expect(createResponseLetter(db, actor, ids.meeting, 'id')).rejects.toMatchObject({
      problem: 'wrong_kind',
    });
    await expect(createResponseLetter(db, actor, ids.event, 'fr')).rejects.toMatchObject({
      problem: 'invalid',
    });
  });

  it('starts a draft with the reference and visible placeholders', async () => {
    const row = await createResponseLetter(db, actor, ids.event, 'id');
    letterId = row.id;
    expect(row).toMatchObject({ status: 'draft', letterNumber: null });
    expect(row.subject).toBe('Tanggapan atas Surat Nomor S-1/PLACEHOLDER/2026');
    expect(row.addressee).toContain('[Nama dan jabatan penerima]');
    expect(row.body).toContain('15 Desember 2026');
    const found = await getLetter(db, ids.t, letterId, clock);
    expect(found?.layout?.fields[0]).toEqual({ label: 'Nomor', value: '[Nomor]' });
    expect(found?.check).toMatchObject({ problem: 'placeholders' });
    expect(await listEventLetters(db, ids.t, ids.event)).toHaveLength(1);
  });

  it('drafts a body with AI only when letter_drafting is on, citing known sources only', async () => {
    await expect(
      draftBodyWithAi(db, storage, actor, letterId, { fileId: ids.letterFile, points: 'x' }),
    ).rejects.toMatchObject({ reason: 'ai_off' });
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
    const r = await draftBodyWithAi(
      db,
      storage,
      actor,
      letterId,
      { fileId: ids.letterFile, points: 'Laporan sudah dikirim. PIC: Dewi Lestari.' },
      { client: fake(answer) },
    );
    expect(r.status).toBe('ok');
    // Names are masked; the letter text and the points are delimited.
    const user = sent.at(-1)!.user;
    expect(user).not.toContain('Dewi Lestari');
    expect(user).toContain('<points>');
    expect(user).toContain('E1: file on the event: data-transaksi.txt');
    expect(user).not.toContain('E2:');

    const pending = await getPendingBody(db, ids.t, letterId);
    expect(pending?.answer.paragraphs[1]!.sources).toEqual(['E1']);
    expect(pending?.answer.attachments).toEqual(['E1']);
    // The letter itself did not change.
    expect((await getLetter(db, ids.t, letterId, clock))?.letter.body).toContain('[Isi tanggapan]');
  });

  it('inserts the draft only when a person says so, once', async () => {
    const pending = (await getPendingBody(db, ids.t, letterId))!;
    const row = await insertAiBody(db, actor, letterId, pending.id);
    expect(row.body.split('\n\n')).toHaveLength(3);
    expect(row.aiSuggestionId).toBe(pending.id);
    await expect(insertAiBody(db, actor, letterId, pending.id)).rejects.toMatchObject({
      problem: 'decided',
    });
    const [s] = await withTenant(db, ids.t, (tx) =>
      tx.select().from(aiSuggestion).where(eq(aiSuggestion.id, pending.id)),
    );
    expect(s).toMatchObject({ status: 'accepted', resultEntityId: letterId });

    await draftBodyWithAi(db, storage, actor, letterId, {}, { client: fake(answer) });
    const again = (await getPendingBody(db, ids.t, letterId))!;
    await discardAiBody(db, actor, letterId, again.id, 'not needed');
    expect(await getPendingBody(db, ids.t, letterId)).toBeNull();
  });

  it('refuses to finalize with placeholders, then numbers letters in order and locks them', async () => {
    await expect(finalizeLetter(db, actor, letterId, clock)).rejects.toMatchObject({
      problem: 'placeholders',
    });
    const base = {
      subject: 'Tanggapan atas Surat Nomor S-1/PLACEHOLDER/2026',
      addressee: 'Kepala Departemen (placeholder)\nRegulator (placeholder)',
      attachment: '1 (satu) berkas',
      body: 'Kami sampaikan data.\n\nLaporan disampaikan pada 10 Desember 2026.',
      cc: '',
      signatoryName: 'Nama (contoh)',
      signatoryTitle: '',
    };
    const updated = await updateLetter(db, actor, letterId, base);
    expect(updated.cc).toBeNull();
    const first = await finalizeLetter(db, actor, letterId, clock);
    expect(first).toMatchObject({
      status: 'final',
      letterNumber: '001/COMP/XII/2026',
      letterDate: '2026-12-16',
      numberSeq: 1,
    });
    await expect(updateLetter(db, actor, letterId, base)).rejects.toMatchObject({
      problem: 'not_draft',
    });
    await expect(finalizeLetter(db, actor, letterId, clock)).rejects.toMatchObject({
      problem: 'not_draft',
    });

    const second = await createResponseLetter(db, actor, ids.event, 'id');
    await updateLetter(db, actor, second.id, base);
    expect((await finalizeLetter(db, actor, second.id, clock)).letterNumber).toBe(
      '002/COMP/XII/2026',
    );
    const nextYear = await createResponseLetter(db, actor, ids.event, 'id');
    await updateLetter(db, actor, nextYear.id, base);
    expect(
      (await finalizeLetter(db, actor, nextYear.id, { today: '2027-01-04' })).letterNumber,
    ).toBe('001/COMP/I/2027');
  });

  it('exports DOCX and PDF with the logo', async () => {
    const tplId = (await getLetter(db, ids.t, letterId, clock))!.template!.id;
    await expect(
      setLetterLogo(db, actor, tplId, new TextEncoder().encode('<svg/>')),
    ).rejects.toMatchObject({ problem: 'logo' });
    await setLetterLogo(db, actor, tplId, PNG);
    const found = (await getLetter(db, ids.t, letterId, clock))!;
    expect(found.template?.logo?.mimeType).toBe('image/png');
    const options = { draft: false, logo: found.template!.logo };
    const docx = await renderDocx(found.layout!, options);
    expect(docx.subarray(0, 2).toString()).toBe('PK');
    const pdf = await renderPdf(found.layout!, { ...options, draft: true });
    expect(new TextDecoder().decode(pdf.subarray(0, 5))).toBe('%PDF-');
  });

  it('records audit events without letter text, and keeps letters inside their company', async () => {
    const audits = await withTenant(db, ids.t, (tx) =>
      tx
        .select({ action: auditEvent.action, after: auditEvent.after })
        .from(auditEvent)
        .where(eq(auditEvent.entityId, letterId)),
    );
    expect(audits.map((a) => a.action)).toEqual([
      'outgoing_letter.created',
      'outgoing_letter.ai_body_drafted',
      'outgoing_letter.ai_body_inserted',
      'outgoing_letter.ai_body_drafted',
      'outgoing_letter.ai_body_discarded',
      'outgoing_letter.updated',
      'outgoing_letter.finalized',
    ]);
    expect(JSON.stringify(audits)).not.toContain('Kami sampaikan');
    expect((await withTenant(db, ids.t, (tx) => verifyAuditChain(tx, ids.t))).ok).toBe(true);

    expect(await getLetter(db, ids.other, letterId)).toBeNull();
    expect(await withTenant(db, ids.other, (tx) => tx.select().from(outgoingLetter))).toEqual([]);
    expect(await withTenant(db, ids.other, (tx) => tx.select().from(letterNumberCounter))).toEqual(
      [],
    );
  });

  it('wraps long PDF lines', async () => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.TimesRoman);
    const lines = wrap('kata '.repeat(60) + '\nbaris baru', font, 12, 200);
    expect(lines.length).toBeGreaterThan(3);
    expect(lines.at(-1)).toBe('baris baru');
  });
});
