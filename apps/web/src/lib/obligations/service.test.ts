/** Integration tests for obligations (see packages/db/src/test-db.ts for requirements). */
import { verifyAuditChain } from '@rcms/audit';
import {
  BUSINESS_DAY_RULES,
  FREQUENCIES,
  OBLIGATION_ORIGINS,
  OBLIGATION_STATUSES,
  RISK_RATINGS,
} from '@rcms/core';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, expectDbError, testDatabaseUrl } from '@rcms/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addClause,
  archiveClause,
  getDocument,
  moveClause,
  updateClause,
} from '../documents/service';
import {
  changeObligationStatus,
  createObligation,
  getObligation,
  listObligations,
  ObligationError,
  obligationFormOptions,
  obligationHistory,
  updateObligation,
} from './service';

const {
  appUser,
  auditEvent,
  clause,
  department,
  legalEntity,
  membership,
  obligation,
  sourceDocument,
  tenant,
} = schema;

const problems = (p: Promise<unknown>) =>
  p.then(
    () => [],
    (e: unknown) => (e instanceof ObligationError ? e.problems : [String(e)]),
  );

describe('obligation enums', () => {
  it('match between @rcms/core and the database', () => {
    expect(schema.obligationStatusEnum.enumValues).toEqual([...OBLIGATION_STATUSES]);
    expect(schema.frequencyEnum.enumValues).toEqual([...FREQUENCIES]);
    expect(schema.businessDayRuleEnum.enumValues).toEqual([...BUSINESS_DAY_RULES]);
    expect(schema.riskRatingEnum.enumValues).toEqual([...RISK_RATINGS]);
    expect(schema.obligationOriginEnum.enumValues).toEqual([...OBLIGATION_ORIGINS]);
  });
});

describe.skipIf(!testDatabaseUrl)('obligations', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-00000000e00a',
    tB: '01970000-0000-7000-8000-00000000e00b',
    entA: '01970000-0000-7000-8000-00000000e0ea',
    entB: '01970000-0000-7000-8000-00000000e0eb',
    deptA: '01970000-0000-7000-8000-00000000e0da',
    deptB: '01970000-0000-7000-8000-00000000e0db',
    admin: '01970000-0000-7000-8000-00000000e0a1',
    pic: '01970000-0000-7000-8000-00000000e0a2',
    backup: '01970000-0000-7000-8000-00000000e0a3',
    outsider: '01970000-0000-7000-8000-00000000e0b1',
    docA: '01970000-0000-7000-8000-00000000e0c1',
    docA2: '01970000-0000-7000-8000-00000000e0c2',
  };
  const actor = { tenantId: ids.tA, userId: ids.admin };
  const base = {
    title: 'Monthly report to OJK (placeholder)',
    frequency: 'monthly' as const,
    riskRating: 'high' as const,
  };
  const complete = {
    ...base,
    picUserId: ids.pic,
    firstDueOn: '2027-01-15',
    businessDayRule: 'previous_business_day' as const,
  };
  let clauseA1: string;
  let clauseA2: string;

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Obl A', slug: 'obl-a', collectiveLeavePolicy: 'non_business_day' },
        { id: ids.tB, name: 'Obl B', slug: 'obl-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'oa@example.test', fullName: 'Admin A' },
        { id: ids.pic, email: 'op@example.test', fullName: 'Pic A' },
        { id: ids.backup, email: 'ob@example.test', fullName: 'Backup A' },
        { id: ids.outsider, email: 'ox@example.test', fullName: 'Outsider B' },
      ]);
      await tx.insert(legalEntity).values([
        { id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' },
        { id: ids.entB, tenantId: ids.tB, name: 'Entity B', sector: 'insurance' },
      ]);
      await tx.insert(department).values([
        { id: ids.deptA, tenantId: ids.tA, legalEntityId: ids.entA, name: 'Finance' },
        { id: ids.deptB, tenantId: ids.tB, legalEntityId: ids.entB, name: 'Finance B' },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tA, userId: ids.pic, role: 'pic', departmentId: ids.deptA },
        { tenantId: ids.tA, userId: ids.backup, role: 'pic' },
        { tenantId: ids.tB, userId: ids.outsider, role: 'admin' },
      ]);
      const file = { mimeType: 'application/pdf', sizeBytes: 1, fileName: 'x.pdf' };
      await tx.insert(sourceDocument).values([
        {
          id: ids.docA,
          tenantId: ids.tA,
          kind: 'regulation',
          title: 'Reg A',
          number: 1,
          storageKey: 'k1',
          sha256: 'a',
          ...file,
        },
        {
          id: ids.docA2,
          tenantId: ids.tA,
          kind: 'contract',
          title: 'Contract A',
          number: 2,
          storageKey: 'k2',
          sha256: 'b',
          ...file,
        },
      ]);
    });
    clauseA1 = (await addClause(db, actor, {
      documentId: ids.docA,
      reference: 'Pasal 1',
      text: 'One',
    }))!.id;
    clauseA2 = (await addClause(db, actor, {
      documentId: ids.docA2,
      reference: 'Section 2',
      text: 'Two',
    }))!.id;
  });

  afterAll(async () => {
    await client.end();
  });

  it('creates a numbered draft, fills in the only legal entity and audits it', async () => {
    const o = await createObligation(db, actor, { ...base, sourceClauseId: clauseA1 });
    expect(o).toMatchObject({
      number: 1,
      status: 'draft',
      origin: 'manual',
      legalEntityId: ids.entA,
      sourceDocumentId: ids.docA,
      createdBy: ids.admin,
    });
    const second = await createObligation(db, actor, base);
    expect(second.number).toBe(2);
    const [event] = await withTenant(db, ids.tA, (tx) =>
      tx.select().from(auditEvent).where(eq(auditEvent.entityId, o.id)),
    );
    expect(event).toMatchObject({ action: 'obligation.created', actorUserId: ids.admin });
  });

  it('numbers obligations per company, without gaps under concurrency', async () => {
    await Promise.all(Array.from({ length: 4 }, () => createObligation(db, actor, base)));
    const rows = await withTenant(db, ids.tA, (tx) =>
      tx.select({ n: obligation.number }).from(obligation),
    );
    const numbers = rows.map((r) => r.n).sort((a, b) => a - b);
    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
    const b = await createObligation(db, { tenantId: ids.tB, userId: ids.outsider }, base);
    expect(b.number).toBe(1);
  });

  it('only accepts PICs who belong to the company, and a different backup', async () => {
    expect(
      await problems(createObligation(db, actor, { ...base, picUserId: ids.outsider })),
    ).toEqual(['pic_not_member']);
    expect(
      await problems(
        createObligation(db, actor, { ...base, picUserId: ids.pic, backupPicUserId: ids.pic }),
      ),
    ).toEqual(['backup_same_as_pic']);
  });

  it("rejects another company's department, document or clause", async () => {
    await expectDbError(
      createObligation(db, actor, { ...base, departmentId: ids.deptB }),
      /same_tenant_fk/,
    );
    await expectDbError(
      createObligation(
        db,
        { tenantId: ids.tB, userId: ids.outsider },
        { ...base, sourceDocumentId: ids.docA },
      ),
      /same_tenant_fk/,
    );
  });

  it('rejects a clause that is not from the chosen document', async () => {
    await expectDbError(
      createObligation(db, actor, {
        ...base,
        sourceDocumentId: ids.docA,
        sourceClauseId: clauseA2,
      }),
      /obligation_clause_in_document_fk/,
    );
  });

  it('activates only when PIC, first due date and business-day rule are set', async () => {
    const o = await createObligation(db, actor, base);
    expect(await problems(changeObligationStatus(db, actor, o.id, 'active'))).toEqual([
      'pic',
      'first_due',
      'business_day_rule',
    ]);
    await updateObligation(db, actor, o.id, complete);
    const active = await changeObligationStatus(db, actor, o.id, 'active');
    expect(active.status).toBe('active');
    // An active obligation cannot lose required fields.
    expect(
      await problems(updateObligation(db, actor, o.id, { ...complete, picUserId: '' })),
    ).toEqual(['pic']);
    const retired = await changeObligationStatus(db, actor, o.id, 'retired');
    expect(retired.status).toBe('retired');
    expect(await problems(changeObligationStatus(db, actor, o.id, 'active'))).toEqual([
      'transition',
    ]);
    expect(await problems(updateObligation(db, actor, o.id, complete))).toEqual(['not_editable']);
  });

  it('audits only the fields that changed', async () => {
    const o = await createObligation(db, actor, base);
    await updateObligation(db, actor, o.id, { ...base, title: 'Renamed', riskRating: 'critical' });
    await updateObligation(db, actor, o.id, { ...base, title: 'Renamed', riskRating: 'critical' });
    const history = await obligationHistory(db, ids.tA, o.id);
    expect(history.map((h) => h.action)).toEqual(['obligation.updated', 'obligation.created']);
    expect(history[0]).toMatchObject({
      actorName: 'Admin A',
      before: { title: base.title, riskRating: 'high' },
      after: { title: 'Renamed', riskRating: 'critical' },
    });
  });

  it('lists with filters and joins names; other companies see nothing', async () => {
    const o = await createObligation(db, actor, {
      ...complete,
      title: 'Annual 100% license renewal',
      departmentId: ids.deptA,
    });
    const found = await listObligations(db, ids.tA, { q: '100%' });
    expect(found.map((r) => r.id)).toEqual([o.id]);
    expect(found[0]).toMatchObject({ picName: 'Pic A', departmentName: 'Finance' });
    expect(
      (await listObligations(db, ids.tA, { picUserId: ids.pic })).some((r) => r.id === o.id),
    ).toBe(true);
    expect(
      (await listObligations(db, ids.tA, { status: 'retired' })).every(
        (r) => r.status === 'retired',
      ),
    ).toBe(true);
    expect(await getObligation(db, ids.tB, o.id)).toBeNull();
    expect(
      await problems(updateObligation(db, { tenantId: ids.tB, userId: ids.outsider }, o.id, base)),
    ).toEqual(['not_found']);
    const detail = await getObligation(db, ids.tA, o.id);
    expect(detail).toMatchObject({ legalEntityName: 'Entity A', picName: 'Pic A' });
  });

  it('offers only this company’s choices in the form', async () => {
    const options = await obligationFormOptions(db, ids.tA);
    expect(options.members.map((m) => m.name).sort()).toEqual(['Admin A', 'Backup A', 'Pic A']);
    expect(options.departments.map((d) => d.name)).toEqual(['Finance']);
    expect(options.documents.map((d) => d.title).sort()).toEqual(['Contract A', 'Reg A']);
  });

  it('edits, reorders and archives clauses with audit events', async () => {
    const c2 = await addClause(db, actor, {
      documentId: ids.docA,
      reference: 'Pasal 2',
      text: 'Two',
    });
    const c3 = await addClause(db, actor, {
      documentId: ids.docA,
      reference: 'Pasal 3',
      text: 'Three',
    });
    await updateClause(db, actor, {
      id: c2!.id,
      reference: 'Pasal 2 ayat (1)',
      heading: 'Reports',
      text: 'Two',
    });
    expect(await moveClause(db, actor, c3!.id, 'up')).toBe(true);
    expect(await moveClause(db, actor, clauseA1, 'up')).toBe(false);
    expect(await archiveClause(db, actor, c2!.id)).toBe(true);
    const doc = await getDocument(db, ids.tA, ids.docA);
    expect(doc?.clauses.map((c) => c.reference)).toEqual(['Pasal 1', 'Pasal 3']);
    const [archived] = await withTenant(db, ids.tA, (tx) =>
      tx.select().from(clause).where(eq(clause.id, c2!.id)),
    );
    expect(archived?.reference).toBe('Pasal 2 ayat (1)');
    const actions = (await withTenant(db, ids.tA, (tx) => tx.select().from(auditEvent))).map(
      (e) => e.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining(['clause.updated', 'clause.moved', 'clause.archived']),
    );
    // Another company cannot touch these clauses.
    const other = { tenantId: ids.tB, userId: ids.outsider };
    expect(await updateClause(db, other, { id: clauseA1, reference: 'x', text: 'x' })).toBeNull();
    expect(await moveClause(db, other, clauseA1, 'down')).toBe(false);
    expect(await archiveClause(db, other, clauseA1)).toBe(false);
  });

  it('leaves intact audit chains', async () => {
    for (const t of [ids.tA, ids.tB]) {
      expect(await withTenant(db, t, (tx) => verifyAuditChain(tx, t))).toMatchObject({ ok: true });
    }
  });
});
