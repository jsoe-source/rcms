/** Integration tests for overdue and upcoming reports (S6.2, ADR 0042). */
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeObligationStatus, createObligation } from '../obligations/service';
import { listOccurrences, transitionOccurrence } from '../occurrences/service';
import { giveEvidence } from '../occurrences/test-evidence';
import { getReport, parseReportParams, recordReportExport } from './service';

const { appUser, auditEvent, department, legalEntity, membership, tenant } = schema;

describe('parseReportParams', () => {
  it('defaults to overdue and a 30-day window, dropping invalid values', () => {
    expect(parseReportParams({})).toEqual({ kind: 'overdue', window: 30 });
    expect(
      parseReportParams({ report: 'upcoming', window: '90', risk: 'high', pic: 'me' }),
    ).toEqual({ kind: 'upcoming', window: 90, risk: 'high' });
  });
});

describe.skipIf(!testDatabaseUrl)('reports', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-00000000e60a',
    tB: '01970000-0000-7000-8000-00000000e60b',
    entA: '01970000-0000-7000-8000-00000000e6ea',
    entB: '01970000-0000-7000-8000-00000000e6eb',
    finance: '01970000-0000-7000-8000-00000000e6f1',
    admin: '01970000-0000-7000-8000-00000000e6a1',
    pic: '01970000-0000-7000-8000-00000000e6a2',
    outsider: '01970000-0000-7000-8000-00000000e6b1',
  };
  const admin = { tenantId: ids.tA, userId: ids.admin, role: 'admin' as const };
  const pic = { tenantId: ids.tA, userId: ids.pic, role: 'pic' as const };
  const outsider = { tenantId: ids.tB, userId: ids.outsider, role: 'admin' as const };
  const today = '2026-12-08';
  const base = {
    frequency: 'once' as const,
    riskRating: 'medium' as const,
    businessDayRule: 'keep' as const,
  };

  async function active(actor: typeof admin, title: string, input: Record<string, unknown>) {
    const created = await createObligation(db, actor, { ...base, title, ...input });
    await changeObligationStatus(db, actor, created.id, 'active', { today: '2026-11-01' });
    return created.id;
  }

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Report A', slug: 'report-a' },
        { id: ids.tB, name: 'Report B', slug: 'report-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'ra@example.test', fullName: 'Admin R' },
        { id: ids.pic, email: 'rp@example.test', fullName: 'Pic R' },
        { id: ids.outsider, email: 'rx@example.test', fullName: 'Outsider R' },
      ]);
      await tx.insert(legalEntity).values([
        { id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' },
        { id: ids.entB, tenantId: ids.tB, name: 'Entity B', sector: 'insurance' },
      ]);
      await tx
        .insert(department)
        .values([{ id: ids.finance, tenantId: ids.tA, legalEntityId: ids.entA, name: 'Finance' }]);
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tA, userId: ids.pic, role: 'pic' },
        { tenantId: ids.tB, userId: ids.outsider, role: 'admin' },
      ]);
    });
    await active(admin, 'Late high', {
      firstDueOn: '2026-12-01',
      departmentId: ids.finance,
      picUserId: ids.pic,
      riskRating: 'high',
    });
    await active(admin, 'Late no dept', { firstDueOn: '2026-12-07', picUserId: ids.pic });
    await active(admin, 'Due today', { firstDueOn: '2026-12-08', picUserId: ids.pic });
    await active(admin, 'In 20 days', {
      firstDueOn: '2026-12-28',
      departmentId: ids.finance,
      picUserId: ids.pic,
    });
    await active(admin, 'In 60 days', { firstDueOn: '2027-02-06', picUserId: ids.pic });
    const submittedId = await active(admin, 'Submitted late', {
      firstDueOn: '2026-12-02',
      picUserId: ids.pic,
    });
    const occ = (await listOccurrences(db, ids.tA, submittedId))[0]!;
    await giveEvidence(db, ids.tA, occ.id);
    await transitionOccurrence(db, pic, occ.id, 'submit', null);
    await active(outsider, 'Other company late', {
      firstDueOn: '2026-12-01',
      picUserId: ids.outsider,
    });
  });

  afterAll(async () => {
    await client.end();
  });

  it('lists overdue work with days late and counts per department', async () => {
    const r = await getReport(db, ids.tA, parseReportParams({}), today);
    expect(r.range).toEqual({ from: null, to: '2026-12-07' });
    // Submitted deadlines wait on a reviewer, so they are not overdue.
    expect(r.rows.map((x) => [x.title, x.daysUntil])).toEqual([
      ['Late high', -7],
      ['Late no dept', -1],
    ]);
    expect(r.groups).toEqual([
      { departmentId: ids.finance, departmentName: 'Finance', count: 1, highRisk: 1 },
      { departmentId: null, departmentName: null, count: 1, highRisk: 0 },
    ]);
    expect(r.truncated).toBe(false);
  });

  it('lists upcoming work inside the window, with filters', async () => {
    const in30 = await getReport(db, ids.tA, parseReportParams({ report: 'upcoming' }), today);
    expect(in30.rows.map((x) => [x.title, x.daysUntil])).toEqual([
      ['Due today', 0],
      ['In 20 days', 20],
    ]);
    const in90 = await getReport(
      db,
      ids.tA,
      parseReportParams({ report: 'upcoming', window: '90', department: ids.finance }),
      today,
    );
    expect(in90.rows.map((x) => x.title)).toEqual(['In 20 days']);
    const cut = await getReport(
      db,
      ids.tA,
      parseReportParams({ report: 'upcoming', window: '90' }),
      today,
      2,
    );
    expect(cut.rows).toHaveLength(2);
    expect(cut.truncated).toBe(true);
  });

  it('keeps companies apart', async () => {
    const r = await getReport(db, ids.tB, parseReportParams({}), today);
    expect(r.rows.map((x) => x.title)).toEqual(['Other company late']);
  });

  it('audits each export without the rows themselves', async () => {
    await recordReportExport(
      db,
      admin,
      parseReportParams({ report: 'upcoming', window: '7', risk: 'high' }),
      'pdf',
      3,
      false,
    );
    const [event] = await withTenant(db, ids.tA, (tx) =>
      tx.select().from(auditEvent).where(eq(auditEvent.action, 'report.exported')),
    );
    expect(event).toMatchObject({
      actorUserId: ids.admin,
      entityType: 'tenant',
      entityId: ids.tA,
      after: {
        report: 'upcoming',
        window: 7,
        filters: { departmentId: null, picUserId: null, risk: 'high' },
        format: 'pdf',
        rows: 3,
        truncated: false,
      },
    });
  });
});
