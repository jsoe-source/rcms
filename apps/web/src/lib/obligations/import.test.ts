/** Integration tests for the spreadsheet import (see packages/db/src/test-db.ts for requirements). */
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportError, importObligations, previewImport } from './import';
import { createObligation } from './service';

const { appUser, auditEvent, department, legalEntity, membership, obligation, occurrence, tenant } =
  schema;

describe.skipIf(!testDatabaseUrl)('obligation import', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-00000000e00a',
    tB: '01970000-0000-7000-8000-00000000e00b',
    entA: '01970000-0000-7000-8000-00000000e0ea',
    entA2: '01970000-0000-7000-8000-00000000e0ec',
    entB: '01970000-0000-7000-8000-00000000e0eb',
    finance: '01970000-0000-7000-8000-00000000e0f1',
    finance2: '01970000-0000-7000-8000-00000000e0f2',
    admin: '01970000-0000-7000-8000-00000000e0a1',
    pic: '01970000-0000-7000-8000-00000000e0a2',
    outsider: '01970000-0000-7000-8000-00000000e0b1',
  };
  const admin = { tenantId: ids.tA, userId: ids.admin };
  const clock = { today: '2026-12-08' };
  const header =
    'title;legal_entity;department;pic_email;backup_pic_email;frequency;first_due_date;business_day_rule;risk';

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Imp A', slug: 'imp-a' },
        { id: ids.tB, name: 'Imp B', slug: 'imp-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'ia@example.test', fullName: 'Admin A' },
        { id: ids.pic, email: 'ip@example.test', fullName: 'Pic A' },
        { id: ids.outsider, email: 'ix@example.test', fullName: 'Outsider B' },
      ]);
      await tx.insert(legalEntity).values([
        { id: ids.entA, tenantId: ids.tA, name: 'PT Satu', sector: 'multifinance' },
        { id: ids.entA2, tenantId: ids.tA, name: 'PT Dua', sector: 'insurance' },
        { id: ids.entB, tenantId: ids.tB, name: 'PT Lain', sector: 'insurance' },
      ]);
      await tx.insert(department).values([
        { id: ids.finance, tenantId: ids.tA, legalEntityId: ids.entA, name: 'Finance' },
        { id: ids.finance2, tenantId: ids.tA, legalEntityId: ids.entA2, name: 'Finance' },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tA, userId: ids.pic, role: 'pic' },
        { tenantId: ids.tB, userId: ids.outsider, role: 'admin' },
      ]);
    });
    await createObligation(db, admin, {
      title: 'Existing obligation',
      legalEntityId: ids.entA,
      frequency: 'once',
      riskRating: 'low',
    });
  });

  afterAll(async () => {
    await client.end();
  });

  const file = [
    header,
    // 2: complete, keep rule, activates
    'Monthly report (placeholder);PT Satu;Finance;IP@example.test;;bulanan;15/01/2027;tetap;tinggi',
    // 3: moving rule but the company has not chosen cuti bersama yet
    'Annual renewal (placeholder);PT Satu;;ip@example.test;ia@example.test;annual;2027-03-31;previous;medium',
    // 4: errors everywhere
    ';PT Tiga;Legal;ix@example.test;;weekly;31/02/2027;;',
    // 5: no entity with two entities; "Finance" exists in both
    'Needs entity;;Finance;;;once;;;low',
    // 6: duplicate of an existing title, no PIC so it stays a draft
    'existing  obligation;PT Dua;Finance;;;once;2027-01-10;keep;low',
    // 7: one-off in the past
    'Past one-off;PT Dua;;ip@example.test;;once;2026-11-30;keep;low',
    // 8: same PIC twice
    'Same people;PT Satu;;ip@example.test;IP@example.test;monthly;2027-01-31;keep;low',
  ].join('\r\n');

  it('previews every row with its problems and next due date, saving nothing', async () => {
    const preview = await previewImport(db, ids.tA, file, { activate: true }, clock);
    expect(preview.fileProblems).toEqual([]);
    expect(preview.needsPolicy).toBe(true);
    expect(preview.counts).toEqual({ total: 7, valid: 4, invalid: 3, activate: 2 });
    const [monthly, annual, bad, noEntity, duplicate, past, same] = preview.rows;
    expect(monthly).toMatchObject({
      line: 2,
      picName: 'Pic A',
      departmentName: 'Finance',
      frequency: 'monthly',
      firstDueOn: '2027-01-15',
      riskRating: 'high',
      nextDue: { kind: 'date', dueOn: '2027-01-15' },
      errors: [],
      warnings: [],
      willActivate: true,
    });
    expect(annual).toMatchObject({
      nextDue: { kind: 'needs_policy' },
      warnings: ['stays_draft'],
      willActivate: false,
    });
    expect(bad?.errors).toEqual([
      'title_required',
      'frequency_invalid',
      'date_invalid',
      'risk_required',
      'entity_unknown',
      'department_unknown',
      'pic_unknown',
    ]);
    expect(noEntity?.errors).toEqual(['entity_required', 'department_ambiguous']);
    expect(duplicate).toMatchObject({
      departmentName: 'Finance',
      errors: [],
      warnings: ['duplicate_existing', 'stays_draft'],
    });
    expect(past).toMatchObject({
      nextDue: { kind: 'none' },
      warnings: ['no_upcoming_due'],
      willActivate: true,
    });
    expect(same?.errors).toEqual(['backup_same_as_pic']);
    const count = await withTenant(db, ids.tA, (tx) => tx.select().from(obligation));
    expect(count).toHaveLength(1);
  });

  it('imports the valid rows in one go, numbered in file order and audited', async () => {
    const result = await importObligations(db, admin, file, { activate: true }, clock);
    expect(result).toEqual({ created: 4, activated: 2, skipped: 3, firstNumber: 2, lastNumber: 5 });
    const rows = await withTenant(db, ids.tA, (tx) =>
      tx.select().from(obligation).orderBy(asc(obligation.number)),
    );
    expect(rows.map((r) => [r.number, r.title, r.status, r.origin])).toEqual([
      [1, 'Existing obligation', 'draft', 'manual'],
      [2, 'Monthly report (placeholder)', 'active', 'import'],
      [3, 'Annual renewal (placeholder)', 'draft', 'import'],
      [4, 'existing  obligation', 'draft', 'import'],
      [5, 'Past one-off', 'active', 'import'],
    ]);
    expect(rows[2]).toMatchObject({
      backupPicUserId: ids.admin,
      businessDayRule: 'previous_business_day',
    });
    expect(rows[3]).toMatchObject({ legalEntityId: ids.entA2, departmentId: ids.finance2 });

    // The next due date in the preview is the first deadline created.
    const deadlines = await withTenant(db, ids.tA, (tx) =>
      tx
        .select()
        .from(occurrence)
        .where(eq(occurrence.obligationId, rows[1]!.id))
        .orderBy(asc(occurrence.seq)),
    );
    expect(deadlines[0]?.dueOn).toBe('2027-01-15');
    expect(deadlines).toHaveLength(11); // 15 Jan to 15 Nov 2027, within 12 months of today

    const created = await withTenant(db, ids.tA, (tx) =>
      tx
        .select()
        .from(auditEvent)
        .where(
          and(eq(auditEvent.action, 'obligation.created'), eq(auditEvent.entityId, rows[1]!.id)),
        ),
    );
    expect(created[0]?.after).toMatchObject({ origin: 'import', importLine: 2 });
    expect((await withTenant(db, ids.tA, (tx) => verifyAuditChain(tx, ids.tA))).ok).toBe(true);
  });

  it('imports as drafts when activation is not asked for', async () => {
    const text = [header, 'Draft only;PT Satu;;ip@example.test;;monthly;2027-02-01;keep;low'].join(
      '\n',
    );
    const result = await importObligations(db, admin, text, { activate: false }, clock);
    expect(result).toMatchObject({ created: 1, activated: 0 });
  });

  it('rejects files it cannot use', async () => {
    const problems = async (text: string) =>
      (await previewImport(db, ids.tA, text, { activate: false }, clock)).fileProblems;
    expect(await problems('')).toEqual([{ code: 'empty' }]);
    expect(await problems(header)).toEqual([{ code: 'empty' }]);
    expect(await problems('title,owner\nA,B')).toEqual([
      { code: 'missing_column', column: 'frequency' },
      { code: 'missing_column', column: 'risk' },
    ]);
    expect(await problems('title,frequency,risk\n"A,once,low')).toEqual([
      { code: 'unclosed_quote' },
    ]);
    const many = [
      'title,frequency,risk',
      ...Array.from({ length: 1001 }, (_, i) => `T${i},once,low`),
    ];
    expect(await problems(many.join('\n'))).toEqual([{ code: 'too_many_rows', limit: 1000 }]);
    expect(await problems(`title,frequency,risk\n${'x'.repeat(1_000_001)},once,low`)).toEqual([
      { code: 'too_large', limit: 1_000_000 },
    ]);
    await expect(
      importObligations(db, admin, 'title,frequency,risk\n,weekly,', { activate: true }, clock),
    ).rejects.toBeInstanceOf(ImportError);
  });

  it("never matches another company's people or entities", async () => {
    const text = [header, 'Cross;PT Lain;;ix@example.test;;once;2027-01-10;keep;low'].join('\n');
    const preview = await previewImport(db, ids.tA, text, { activate: false }, clock);
    expect(preview.rows[0]?.errors).toEqual(['entity_unknown', 'pic_unknown']);
  });
});
