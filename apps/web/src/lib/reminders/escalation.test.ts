/** Integration tests for overdue escalation (see packages/db/src/test-db.ts for requirements). */
import { addDays } from '@rcms/core';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setDepartmentHead } from '../company/service';
import { changeObligationStatus, createObligation } from '../obligations/service';
import { runOccurrenceJob, transitionOccurrence } from '../occurrences/service';
import { getEscalationPolicy, ReminderError, runReminderJob, setEscalationPolicy } from './service';
import { giveEvidence } from '../occurrences/test-evidence';

const { appUser, department, legalEntity, membership, notification, occurrence, tenant } = schema;

describe.skipIf(!testDatabaseUrl)('overdue escalation', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-00000000e20a',
    tB: '01970000-0000-7000-8000-00000000e20b',
    entA: '01970000-0000-7000-8000-00000000e2ea',
    dept: '01970000-0000-7000-8000-00000000e2d1',
    admin: '01970000-0000-7000-8000-00000000e2a1',
    pic: '01970000-0000-7000-8000-00000000e2a2',
    backup: '01970000-0000-7000-8000-00000000e2a3',
    head: '01970000-0000-7000-8000-00000000e2a4',
    compliance: '01970000-0000-7000-8000-00000000e2a5',
    outsider: '01970000-0000-7000-8000-00000000e2b1',
  };
  const admin = { tenantId: ids.tA, userId: ids.admin };
  let obligationId: string;
  const sent = () => withTenant(db, ids.tA, (tx) => tx.select().from(notification));

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Esc A', slug: 'esc-a' },
        { id: ids.tB, name: 'Esc B', slug: 'esc-b' },
      ]);
      await tx.insert(appUser).values(
        (['admin', 'pic', 'backup', 'head', 'compliance', 'outsider'] as const).map((k) => ({
          id: ids[k],
          email: `esc-${k}@example.test`,
          fullName: `Esc ${k}`,
        })),
      );
      await tx
        .insert(legalEntity)
        .values({ id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' });
      await tx
        .insert(department)
        .values({ id: ids.dept, tenantId: ids.tA, legalEntityId: ids.entA, name: 'Finance' });
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tA, userId: ids.pic, role: 'pic' },
        { tenantId: ids.tA, userId: ids.backup, role: 'pic' },
        { tenantId: ids.tA, userId: ids.head, role: 'viewer' },
        { tenantId: ids.tA, userId: ids.compliance, role: 'compliance' },
        { tenantId: ids.tB, userId: ids.outsider, role: 'admin' },
      ]);
    });
    const o = await createObligation(db, admin, {
      title: 'Monthly report (placeholder)',
      frequency: 'monthly',
      riskRating: 'high',
      departmentId: ids.dept,
      picUserId: ids.pic,
      backupPicUserId: ids.backup,
      firstDueOn: '2027-01-31',
      businessDayRule: 'keep',
      reminderMode: 'none',
    });
    obligationId = o.id;
    await changeObligationStatus(db, admin, o.id, 'active', { today: '2027-01-01' });
  });

  afterAll(async () => {
    await client.end();
  });

  it('sets a department head only from this company', async () => {
    await expect(setDepartmentHead(db, admin, ids.dept, ids.outsider)).rejects.toThrow();
    await setDepartmentHead(db, admin, ids.dept, ids.head);
  });

  it('stays off until the company sets escalation days', async () => {
    expect(await getEscalationPolicy(db, ids.tA)).toEqual({
      headAfterDays: null,
      complianceAfterDays: null,
    });
    await runReminderJob(db, { today: '2027-02-10' });
    expect(await sent()).toEqual([]);
    for (const bad of ['0', '366', 'x', '2.5']) {
      await expect(
        setEscalationPolicy(db, admin, { headAfterDays: bad, complianceAfterDays: '' }),
      ).rejects.toThrow(ReminderError);
    }
    await setEscalationPolicy(db, admin, { headAfterDays: '3', complianceAfterDays: '7' });
    expect(await getEscalationPolicy(db, ids.tB)).toEqual({
      headAfterDays: null,
      complianceAfterDays: null,
    });
  });

  it('over a simulated period, sends each step once, and skips submitted work', async () => {
    const feb = await withTenant(db, ids.tA, (tx) =>
      tx
        .select()
        .from(occurrence)
        .where(and(eq(occurrence.obligationId, obligationId), eq(occurrence.dueOn, '2027-02-28'))),
    );
    for (let day = '2027-01-25'; day <= '2027-03-15'; day = addDays(day, 1)) {
      if (day === '2027-02-20') {
        await giveEvidence(db, ids.tA, feb[0]!.id);
        await transitionOccurrence(
          db,
          { tenantId: ids.tA, userId: ids.pic, role: 'pic' },
          feb[0]!.id,
          'submit',
          null,
        );
      }
      await runOccurrenceJob(db, { today: day });
      await runReminderJob(db, { today: day });
      await runReminderJob(db, { today: day });
    }
    const rows = await sent();
    // Only the January deadline is overdue and outstanding.
    expect(new Set(rows.map((r) => r.dueOn))).toEqual(new Set(['2027-01-31']));
    const byKind = (kind: string) =>
      rows
        .filter((r) => r.kind === kind)
        .map((r) => [r.userId, r.daysOverdue])
        .sort();
    expect(byKind('overdue')).toEqual(
      [
        [ids.backup, 1],
        [ids.pic, 1],
      ].sort(),
    );
    expect(byKind('escalation_head')).toEqual([[ids.head, 3]]);
    expect(byKind('escalation_compliance')).toEqual([[ids.compliance, 7]]);
    expect(rows).toHaveLength(4);
  }, 120_000);
});
