/** Integration tests for renewal obligations (R8.2, ADR 0016). */
import { verifyAuditChain } from '@rcms/audit';
import { RENEWAL_PLANS } from '@rcms/core';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  getRenewal,
  listRenewalGaps,
  RenewalError,
  renewalFormOptions,
  saveRenewal,
  setRenewalDefault,
} from './renewal';
import {
  archiveDocument,
  completeUpload,
  prepareUpload,
  updateDocumentDetails,
  UploadError,
} from './service';
import { MemoryStorage } from './storage';

const { appUser, auditEvent, legalEntity, membership, obligation, occurrence, tenant } = schema;
const PDF = 'application/pdf';
const pdf = (body: string) => new TextEncoder().encode(`%PDF-1.7\n${body}`);
const text = { title: (t: string) => `Renew: ${t}`, evidence: 'The renewed document.' };

describe('renewal enums', () => {
  it('match between @rcms/core and the database', () => {
    expect(schema.renewalPlanEnum.enumValues).toEqual([...RENEWAL_PLANS]);
  });
});

describe.skipIf(!testDatabaseUrl)('renewal obligations', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const storage = new MemoryStorage();
  const ids = {
    tA: '01970000-0000-7000-8000-00000000d00a',
    tB: '01970000-0000-7000-8000-00000000d00b',
    entA: '01970000-0000-7000-8000-00000000d0ea',
    userA: '01970000-0000-7000-8000-00000000d0aa',
    picA: '01970000-0000-7000-8000-00000000d0ab',
    userB: '01970000-0000-7000-8000-00000000d0bb',
  };
  const actorA = { tenantId: ids.tA, userId: ids.userA };
  const actorB = { tenantId: ids.tB, userId: ids.userB };
  // "keep" needs no holiday calendar, so these tests do not depend on the run date's year.
  const track = {
    plan: 'renew',
    picUserId: ids.picA,
    leadDays: 60,
    businessDayRule: 'keep',
    riskRating: 'high',
  } as const;

  async function upload(name: string, extra: Partial<Parameters<typeof completeUpload>[3]> = {}) {
    const bytes = pdf(name);
    const { path } = await prepareUpload(storage, actorA, {
      fileName: `${name}.pdf`,
      size: bytes.byteLength,
      mimeType: PDF,
    });
    storage.objects.set(path, bytes);
    const r = await completeUpload(
      db,
      storage,
      actorA,
      {
        key: path,
        fileName: `${name}.pdf`,
        mimeType: PDF,
        kind: 'contract',
        title: name,
        ...extra,
      },
      text,
    );
    return { ...r, key: path };
  }

  const renewalOf = (documentId: string) =>
    withTenant(db, ids.tA, (tx) =>
      tx.select().from(obligation).where(eq(obligation.renewalDocumentId, documentId)),
    );
  const occurrencesOf = (obligationId: string) =>
    withTenant(db, ids.tA, (tx) =>
      tx.select().from(occurrence).where(eq(occurrence.obligationId, obligationId)),
    );
  const failure = (p: Promise<unknown>) =>
    p.then(
      () => [],
      (e: unknown) =>
        e instanceof UploadError ? e.details : e instanceof RenewalError ? e.problems : [String(e)],
    );

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Renew A', slug: 'renew-a', collectiveLeavePolicy: 'non_business_day' },
        { id: ids.tB, name: 'Renew B', slug: 'renew-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.userA, email: 'ra@example.test', fullName: 'Admin A' },
        { id: ids.picA, email: 'rp@example.test', fullName: 'Pic A' },
        { id: ids.userB, email: 'rb@example.test', fullName: 'Admin B' },
      ]);
      await tx
        .insert(legalEntity)
        .values({ id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' });
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.userA, role: 'admin' },
        { tenantId: ids.tA, userId: ids.picA, role: 'pic' },
        { tenantId: ids.tB, userId: ids.userB, role: 'admin' },
      ]);
    });
  });

  afterAll(async () => {
    await client.end();
  });

  it('asks contracts and licenses with an expiry date for a decision, and keeps the file out', async () => {
    const bytes = pdf('undecided');
    const { path } = await prepareUpload(storage, actorA, {
      fileName: 'u.pdf',
      size: bytes.byteLength,
      mimeType: PDF,
    });
    storage.objects.set(path, bytes);
    const attempt = completeUpload(
      db,
      storage,
      actorA,
      {
        key: path,
        fileName: 'u.pdf',
        mimeType: PDF,
        kind: 'license',
        title: 'U',
        expiresOn: '2027-12-31',
      },
      text,
    );
    expect(await failure(attempt)).toEqual(['decision']);
    expect(storage.objects.has(path)).toBe(false);

    // Other types, or no expiry date, need no decision.
    await expect(
      upload('Policy', { kind: 'internal_policy', expiresOn: '2027-12-31' }),
    ).resolves.toBeTruthy();
    await expect(upload('Open-ended contract')).resolves.toBeTruthy();
    // "Renewal not required" needs a short reason.
    expect(
      await failure(
        upload('One-off', { expiresOn: '2027-12-31', renewal: { plan: 'not_renewed' } }),
      ),
    ).toEqual(['reason']);
    expect(
      await failure(upload('No PIC', { expiresOn: '2027-12-31', renewal: { plan: 'renew' } })),
    ).toEqual(expect.arrayContaining(['pic', 'lead_days', 'business_day_rule', 'risk']));
  });

  it('creates a one-off renewal obligation due before expiry, and moves it with the expiry date', async () => {
    const doc = await upload('Vendor agreement (placeholder)', {
      expiresOn: '2027-12-31',
      renewal: track,
    });
    const [o] = await renewalOf(doc.id);
    expect(o).toMatchObject({
      origin: 'document_renewal',
      title: 'Renew: Vendor agreement (placeholder)',
      frequency: 'once',
      firstDueOn: '2027-11-01',
      picUserId: ids.picA,
      sourceDocumentId: doc.id,
      legalEntityId: ids.entA,
      status: 'active',
      evidenceRequired: 'The renewed document.',
    });
    expect((await occurrencesOf(o!.id)).map((x) => x.dueOn)).toEqual(['2027-11-01']);
    expect(await getRenewal(db, ids.tA, doc.id)).toMatchObject({
      plan: 'renew',
      leadDays: 60,
      required: true,
      obligation: { id: o!.id, picName: 'Pic A', dueOn: '2027-11-01' },
    });

    const details = { kind: 'contract' as const, title: 'Vendor agreement (placeholder)' };
    await updateDocumentDetails(db, actorA, doc.id, { ...details, expiresOn: '2027-12-21' });
    const [moved] = await renewalOf(doc.id);
    expect(moved).toMatchObject({ id: o!.id, firstDueOn: '2027-10-22', status: 'active' });
    expect(
      (await occurrencesOf(o!.id)).filter((x) => x.status !== 'cancelled').map((x) => x.dueOn),
    ).toEqual(['2027-10-22']);

    // No expiry date, nothing to renew.
    await updateDocumentDetails(db, actorA, doc.id, details);
    expect((await renewalOf(doc.id))[0]).toMatchObject({ status: 'retired' });
  });

  it('retires the obligation when renewal is marked as not required', async () => {
    const doc = await upload('Event venue contract', { expiresOn: '2027-12-31', renewal: track });
    await saveRenewal(db, actorA, doc.id, { plan: 'not_renewed', reason: 'One-off event' }, text);
    expect((await renewalOf(doc.id))[0]).toMatchObject({ status: 'retired' });
    expect(await getRenewal(db, ids.tA, doc.id)).toMatchObject({
      plan: 'not_renewed',
      reason: 'One-off event',
      obligation: null,
    });
    // Changing their mind creates a fresh obligation.
    await saveRenewal(db, actorA, doc.id, { ...track, leadDays: '30' }, text);
    const live = (await renewalOf(doc.id)).filter((o) => o.status !== 'retired');
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ firstDueOn: '2027-12-01' });
  });

  it('completes the renewal when the next version is uploaded, and starts the next one', async () => {
    const v1 = await upload('Lease 2026', { expiresOn: '2027-06-30', renewal: track });
    const [o1] = await renewalOf(v1.id);
    const v2 = await upload('Lease 2027', {
      effectiveOn: '2027-07-01',
      expiresOn: '2028-06-30',
      previousVersionId: v1.id,
      renewal: { ...track, leadDays: 90 },
    });
    expect((await renewalOf(v1.id))[0]).toMatchObject({ id: o1!.id, status: 'retired' });
    expect((await occurrencesOf(o1!.id)).map((x) => [x.status, x.statusNote])).toEqual([
      ['completed', 'renewed_by_new_version'],
    ]);
    const [completed] = await withTenant(db, ids.tA, (tx) =>
      tx
        .select()
        .from(auditEvent)
        .where(
          and(
            eq(auditEvent.action, 'occurrence.completed'),
            eq(auditEvent.entityType, 'occurrence'),
          ),
        ),
    );
    expect(completed!.after).toMatchObject({ evidenceDocumentId: v2.id });
    expect((await renewalOf(v2.id))[0]).toMatchObject({
      firstDueOn: '2028-04-01',
      status: 'active',
    });
  });

  it('retires the renewal when the document is archived', async () => {
    const doc = await upload('Retired contract', { expiresOn: '2027-12-31', renewal: track });
    await archiveDocument(db, actorA, doc.id);
    expect((await renewalOf(doc.id))[0]).toMatchObject({ status: 'retired' });
  });

  it('lists expiring documents nobody owns the renewal of', async () => {
    const gap = await upload('Undecided after edit');
    await updateDocumentDetails(db, actorA, gap.id, {
      kind: 'contract',
      title: 'Undecided after edit',
      expiresOn: '2027-03-31',
    });
    const gaps = await listRenewalGaps(db, ids.tA);
    expect(gaps.map((g) => g.title)).toEqual(['Undecided after edit']);
    expect(await listRenewalGaps(db, ids.tB)).toEqual([]);
  });

  it('keeps company defaults per document type, per company', async () => {
    await setRenewalDefault(db, actorA, {
      documentKind: 'contract',
      leadDays: '45',
      businessDayRule: 'previous_business_day',
    });
    await setRenewalDefault(db, actorA, {
      documentKind: 'contract',
      leadDays: 60,
      businessDayRule: 'previous_business_day',
    });
    await expect(
      setRenewalDefault(db, actorA, {
        documentKind: 'license',
        leadDays: -1,
        businessDayRule: 'keep',
      }),
    ).rejects.toBeInstanceOf(RenewalError);
    expect((await renewalFormOptions(db, ids.tA)).defaults).toEqual([
      { documentKind: 'contract', leadDays: 60, businessDayRule: 'previous_business_day' },
    ]);
    expect((await renewalFormOptions(db, ids.tB)).defaults).toEqual([]);
    await setRenewalDefault(db, actorB, {
      documentKind: 'contract',
      leadDays: 10,
      businessDayRule: 'keep',
    });
    expect((await renewalFormOptions(db, ids.tA)).defaults[0]!.leadDays).toBe(60);
  });

  it('never renews another company’s document, and keeps the audit chain intact', async () => {
    const doc = await upload('Private contract', { expiresOn: '2027-12-31', renewal: track });
    expect(await failure(saveRenewal(db, actorB, doc.id, track, text))).toEqual(['not_found']);
    expect(await getRenewal(db, ids.tB, doc.id)).toBeNull();
    expect(
      await withTenant(db, ids.tA, (tx) => verifyAuditChain(tx, ids.tA)).then((r) => r.ok),
    ).toBe(true);
  });
});
