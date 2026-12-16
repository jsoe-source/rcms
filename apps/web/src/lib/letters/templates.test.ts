/** Integration tests for company letter templates (S8.1). */
import { verifyAuditChain } from '@rcms/audit';
import { LETTER_LANGUAGES } from '@rcms/core';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getLetterTemplate, listLetterTemplates, saveLetterTemplate } from './templates';

const { appUser, auditEvent, legalEntity, letterTemplate, membership, tenant } = schema;

describe('letter language enum', () => {
  it('matches @rcms/core', () => {
    expect(schema.letterLanguageEnum.enumValues).toEqual([...LETTER_LANGUAGES]);
  });
});

describe.skipIf(!testDatabaseUrl)('letter templates', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    t: '01970000-0000-7000-8000-00000000c8a0',
    other: '01970000-0000-7000-8000-00000000c8a9',
    admin: '01970000-0000-7000-8000-00000000c8a1',
    entity: '01970000-0000-7000-8000-00000000c8e1',
    otherEntity: '01970000-0000-7000-8000-00000000c8e9',
  };
  const actor = { tenantId: ids.t, userId: ids.admin };
  const base = {
    legalEntityId: ids.entity,
    language: 'id',
    letterheadName: 'PT Contoh Sekuritas',
    letterheadLines: 'Jl. Contoh No. 1\nJakarta',
    place: 'Jakarta',
    numberFormat: '{seq:3}/COMP/{month_roman}/{year}',
    signatoryName: '',
    signatoryTitle: 'Direktur Kepatuhan',
    closing: '',
  };
  const problem = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'ok';
    } catch (e) {
      return (e as { problem?: string }).problem ?? String(e);
    }
  };

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.t, name: 'Letters', slug: 'letters' },
        { id: ids.other, name: 'Other', slug: 'letters-other' },
      ]);
      await tx
        .insert(appUser)
        .values({ id: ids.admin, email: 'lt@example.test', fullName: 'Admin' });
      await tx.insert(membership).values({ tenantId: ids.t, userId: ids.admin, role: 'admin' });
      await tx.insert(legalEntity).values([
        { id: ids.entity, tenantId: ids.t, name: 'PT Contoh', sector: 'securities' },
        { id: ids.otherEntity, tenantId: ids.other, name: 'PT Lain', sector: 'insurance' },
      ]);
    });
  });

  afterAll(async () => {
    await client?.end();
  });

  it("refuses a bad number format, a missing name, or another company's entity", async () => {
    expect(
      await problem(saveLetterTemplate(db, actor, { ...base, numberFormat: 'COMP/{year}' })),
    ).toBe('number_format');
    expect(await problem(saveLetterTemplate(db, actor, { ...base, letterheadName: ' ' }))).toBe(
      'invalid',
    );
    expect(
      await problem(saveLetterTemplate(db, actor, { ...base, legalEntityId: ids.otherEntity })),
    ).toBe('entity');
  });

  it('creates, then updates only what changed, with audit events', async () => {
    const created = await saveLetterTemplate(db, actor, base);
    expect(created).toMatchObject({ language: 'id', signatoryName: null, closing: null });
    await saveLetterTemplate(db, actor, { ...base, signatoryName: 'Nama (contoh)' });
    await saveLetterTemplate(db, actor, { ...base, signatoryName: 'Nama (contoh)' }); // no change
    const audits = await withTenant(db, ids.t, (tx) =>
      tx
        .select({ action: auditEvent.action, after: auditEvent.after })
        .from(auditEvent)
        .where(eq(auditEvent.entityId, created.id)),
    );
    expect(audits.map((a) => a.action)).toEqual([
      'letter_template.created',
      'letter_template.updated',
    ]);
    expect(audits[1]!.after).toEqual({ signatoryName: 'Nama (contoh)' });
    expect(await withTenant(db, ids.t, (tx) => verifyAuditChain(tx, ids.t)).then((v) => v.ok)).toBe(
      true,
    );
  });

  it('lists entities with templates by language and reads one for letters', async () => {
    const list = await listLetterTemplates(db, ids.t);
    expect(list).toHaveLength(1);
    expect(list[0]!.templates.id?.place).toBe('Jakarta');
    expect(list[0]!.templates.en).toBeNull();
    const tpl = await getLetterTemplate(db, ids.t, ids.entity, 'id');
    expect(tpl).toMatchObject({ signatoryName: 'Nama (contoh)', numberFormat: base.numberFormat });
    expect(await getLetterTemplate(db, ids.t, ids.entity, 'en')).toBeNull();
  });

  it('keeps templates inside their company (RLS)', async () => {
    expect(await getLetterTemplate(db, ids.other, ids.entity, 'id')).toBeNull();
    const seen = await withTenant(db, ids.other, (tx) => tx.select().from(letterTemplate));
    expect(seen).toEqual([]);
    await expect(
      withTenant(db, ids.other, (tx) =>
        tx.insert(letterTemplate).values({
          tenantId: ids.t,
          legalEntityId: ids.entity,
          language: 'en',
          letterheadName: 'X',
          place: 'X',
          numberFormat: '{seq}',
        }),
      ),
    ).rejects.toThrow();
  });
});
