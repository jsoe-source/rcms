/** Integration tests for dashboards (see packages/db/src/test-db.ts for requirements). */
import { schema, withSystem } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeObligationStatus, createObligation } from '../obligations/service';
import { listOccurrences, transitionOccurrence } from '../occurrences/service';
import {
  getComplianceDashboard,
  getMyDashboard,
  listDeadlines,
  NO_DEPARTMENT,
  parseDeadlineFilters,
} from './service';
import { giveEvidence } from '../occurrences/test-evidence';

const { appUser, department, legalEntity, membership, tenant } = schema;

describe('parseDeadlineFilters', () => {
  it('keeps valid values and drops the rest', () => {
    expect(
      parseDeadlineFilters({
        view: 'overdue',
        status: 'open',
        department: NO_DEPARTMENT,
        pic: '01970000-0000-7000-8000-000000000001',
        risk: 'high',
        from: '2026-12-01',
        to: '2026-12-31',
      }),
    ).toEqual({
      view: 'overdue',
      status: 'open',
      departmentId: NO_DEPARTMENT,
      picUserId: '01970000-0000-7000-8000-000000000001',
      risk: 'high',
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(
      parseDeadlineFilters({
        view: 'toString',
        status: 'done',
        department: "x' or 1=1",
        pic: 'me',
        risk: 'extreme',
        from: '2026-02-30',
        to: 'tomorrow',
      }),
    ).toEqual({});
  });
});

describe.skipIf(!testDatabaseUrl)('dashboards', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-00000000d00a',
    tB: '01970000-0000-7000-8000-00000000d00b',
    entA: '01970000-0000-7000-8000-00000000d0ea',
    entB: '01970000-0000-7000-8000-00000000d0eb',
    finance: '01970000-0000-7000-8000-00000000d0f1',
    legal: '01970000-0000-7000-8000-00000000d0f2',
    admin: '01970000-0000-7000-8000-00000000d0a1',
    pic: '01970000-0000-7000-8000-00000000d0a2',
    other: '01970000-0000-7000-8000-00000000d0a3',
    outsider: '01970000-0000-7000-8000-00000000d0b1',
  };
  const admin = { tenantId: ids.tA, userId: ids.admin, role: 'admin' as const };
  const other = { tenantId: ids.tA, userId: ids.other, role: 'pic' as const };
  const outsider = { tenantId: ids.tB, userId: ids.outsider, role: 'admin' as const };
  const earlier = { today: '2026-11-01' };
  const today = '2026-12-08';
  const base = {
    frequency: 'once' as const,
    riskRating: 'medium' as const,
    businessDayRule: 'keep' as const,
  };
  const o: Record<string, string> = {};

  async function activeObligation(
    actor: typeof admin,
    key: string,
    input: Record<string, unknown>,
    clock = earlier,
  ) {
    const created = await createObligation(db, actor, { ...base, title: key, ...input });
    await changeObligationStatus(db, actor, created.id, 'active', clock);
    o[key] = created.id;
    return created.id;
  }
  const firstOccurrence = async (key: string) => (await listOccurrences(db, ids.tA, o[key]!))[0]!;

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Dash A', slug: 'dash-a' },
        { id: ids.tB, name: 'Dash B', slug: 'dash-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'da@example.test', fullName: 'Admin A' },
        { id: ids.pic, email: 'dp@example.test', fullName: 'Pic A' },
        { id: ids.other, email: 'do@example.test', fullName: 'Other A' },
        { id: ids.outsider, email: 'dx@example.test', fullName: 'Outsider B' },
      ]);
      await tx.insert(legalEntity).values([
        { id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' },
        { id: ids.entB, tenantId: ids.tB, name: 'Entity B', sector: 'insurance' },
      ]);
      await tx.insert(department).values([
        { id: ids.finance, tenantId: ids.tA, legalEntityId: ids.entA, name: 'Finance' },
        { id: ids.legal, tenantId: ids.tA, legalEntityId: ids.entA, name: 'Legal' },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tA, userId: ids.pic, role: 'pic', departmentId: ids.finance },
        { tenantId: ids.tA, userId: ids.other, role: 'pic' },
        { tenantId: ids.tB, userId: ids.outsider, role: 'admin' },
      ]);
    });

    await activeObligation(admin, 'overdue', {
      firstDueOn: '2026-12-01',
      departmentId: ids.finance,
      picUserId: ids.pic,
      riskRating: 'high',
    });
    await activeObligation(admin, 'soon', {
      firstDueOn: '2026-12-10',
      departmentId: ids.finance,
      picUserId: ids.other,
      backupPicUserId: ids.pic,
    });
    await activeObligation(admin, 'month', { firstDueOn: '2026-12-30', picUserId: ids.pic });
    await activeObligation(admin, 'submitted', {
      firstDueOn: '2026-12-05',
      departmentId: ids.legal,
      picUserId: ids.other,
    });
    const submitted = await firstOccurrence('submitted');
    await giveEvidence(db, other.tenantId, submitted.id);
    await transitionOccurrence(db, other, submitted.id, 'submit', null);
    await createObligation(db, admin, { ...base, title: 'draft without PIC' });
    // Another company's overdue work must never show up.
    await activeObligation(outsider, 'other company', {
      firstDueOn: '2026-12-01',
      picUserId: ids.outsider,
    });
  });

  afterAll(async () => {
    await client.end();
  });

  it('counts the whole company', async () => {
    const d = await getComplianceDashboard(db, ids.tA, today);
    expect(d.total).toEqual({
      overdue: 1,
      within7: 1,
      within30: 2,
      awaitingApproval: 1,
      undated: 0,
      outstanding: 4,
    });
    expect(d.byDepartment.map((g) => [g.label, g.overdue, g.within30, g.awaitingApproval])).toEqual(
      [
        ['Finance', 1, 1, 0],
        ['Legal', 0, 0, 1],
        [null, 0, 1, 0],
      ],
    );
    expect(d.byPic.map((g) => [g.label, g.outstanding])).toEqual([
      ['Pic A', 2],
      ['Other A', 2],
    ]);
    expect(d.attention.map((r) => r.title)).toEqual(['overdue', 'soon']);
    expect(d.incomplete).toMatchObject({ count: 1, missingPic: 1, missingDate: 1 });
    expect(d.incomplete.rows[0]?.title).toBe('draft without PIC');
  });

  it('shows a PIC their own deadlines, as PIC or backup, and their department', async () => {
    const d = await getMyDashboard(db, ids.tA, ids.pic, today);
    expect(d.rows.map((r) => r.title)).toEqual(['overdue', 'soon', 'month']);
    expect(d.total).toMatchObject({ overdue: 1, within7: 1, within30: 2, outstanding: 3 });
    expect(d.department).toMatchObject({ id: ids.finance, name: 'Finance' });
    expect(d.department?.total).toMatchObject({ overdue: 1, within7: 1, outstanding: 2 });
    expect(d.department?.byPic.map((g) => g.label)).toEqual(['Pic A', 'Other A']);

    const noDepartment = await getMyDashboard(db, ids.tA, ids.other, today);
    expect(noDepartment.department).toBeNull();
    expect(noDepartment.rows.map((r) => r.title)).toEqual(['submitted', 'soon']);
  });

  it('filters the deadline list by view, department, PIC, risk and dates', async () => {
    const titles = async (filters: Parameters<typeof listDeadlines>[2]) =>
      (await listDeadlines(db, ids.tA, filters, today)).rows.map((r) => r.title);
    expect(await titles({})).toEqual(['overdue', 'submitted', 'soon', 'month']);
    expect(await titles({ view: 'overdue' })).toEqual(['overdue']);
    expect(await titles({ view: 'within7' })).toEqual(['soon']);
    expect(await titles({ view: 'within30' })).toEqual(['soon', 'month']);
    expect(await titles({ view: 'awaiting_approval' })).toEqual(['submitted']);
    expect(await titles({ view: 'undated' })).toEqual([]);
    expect(await titles({ departmentId: ids.finance })).toEqual(['overdue', 'soon']);
    expect(await titles({ departmentId: NO_DEPARTMENT })).toEqual(['month']);
    expect(await titles({ picUserId: ids.other })).toEqual(['submitted', 'soon']);
    expect(await titles({ risk: 'high' })).toEqual(['overdue']);
    expect(await titles({ from: '2026-12-05', to: '2026-12-10' })).toEqual(['submitted', 'soon']);
    expect(await titles({ status: 'submitted' })).toEqual(['submitted']);
    // A status outside the view gives nothing rather than ignoring the view.
    expect(await titles({ view: 'overdue', status: 'submitted' })).toEqual([]);
    expect((await listDeadlines(db, ids.tB, {}, today)).rows.map((r) => r.title)).toEqual([
      'other company',
    ]);
  });

  it('moves approved work to closed', async () => {
    const submitted = await firstOccurrence('submitted');
    await transitionOccurrence(db, admin, submitted.id, 'approve', null);
    const closed = await listDeadlines(db, ids.tA, { view: 'closed' }, today);
    expect(closed.rows.map((r) => [r.title, r.status])).toEqual([['submitted', 'completed']]);
    const byStatus = await listDeadlines(db, ids.tA, { status: 'completed' }, today);
    expect(byStatus.rows.map((r) => r.title)).toEqual(['submitted']);
    expect((await getComplianceDashboard(db, ids.tA, today)).total.awaitingApproval).toBe(0);
  });
});
