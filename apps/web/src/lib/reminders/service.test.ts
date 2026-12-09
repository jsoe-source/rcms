/** Integration tests for deadline reminders (see packages/db/src/test-db.ts for requirements). */
import { verifyAuditChain } from '@rcms/audit';
import { addDays } from '@rcms/core';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeObligationStatus, createObligation, updateObligation } from '../obligations/service';
import { runOccurrenceJob } from '../occurrences/service';
import {
  getReminderPolicies,
  listNotifications,
  markAllNotificationsRead,
  ReminderError,
  runReminderJob,
  setReminderPolicy,
  unreadNotificationCount,
} from './service';

const { appUser, legalEntity, membership, notification, tenant } = schema;

describe.skipIf(!testDatabaseUrl)('deadline reminders', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-00000000e10a',
    tB: '01970000-0000-7000-8000-00000000e10b',
    entA: '01970000-0000-7000-8000-00000000e1ea',
    entB: '01970000-0000-7000-8000-00000000e1eb',
    admin: '01970000-0000-7000-8000-00000000e1a1',
    pic: '01970000-0000-7000-8000-00000000e1a2',
    backup: '01970000-0000-7000-8000-00000000e1a3',
    outsider: '01970000-0000-7000-8000-00000000e1b1',
  };
  const admin = { tenantId: ids.tA, userId: ids.admin };
  const start = '2026-12-01';
  const monthly = {
    title: 'Monthly report (placeholder)',
    frequency: 'monthly' as const,
    riskRating: 'high' as const,
    picUserId: ids.pic,
    backupPicUserId: ids.backup,
    firstDueOn: '2027-01-31',
    businessDayRule: 'keep' as const,
  };
  const all = () => withTenant(db, ids.tA, (tx) => tx.select().from(notification));

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Rem A', slug: 'rem-a' },
        { id: ids.tB, name: 'Rem B', slug: 'rem-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'ra@example.test', fullName: 'Admin A' },
        { id: ids.pic, email: 'rp@example.test', fullName: 'Pic A' },
        { id: ids.backup, email: 'rb@example.test', fullName: 'Backup A' },
        { id: ids.outsider, email: 'rx@example.test', fullName: 'Outsider B' },
      ]);
      await tx.insert(legalEntity).values([
        { id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' },
        { id: ids.entB, tenantId: ids.tB, name: 'Entity B', sector: 'insurance' },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tA, userId: ids.pic, role: 'pic' },
        { tenantId: ids.tA, userId: ids.backup, role: 'pic' },
        { tenantId: ids.tB, userId: ids.outsider, role: 'admin' },
      ]);
    });
  });

  afterAll(async () => {
    await client.end();
  });

  let defaultId: string;
  let customId: string;
  let noneId: string;

  it('sends nothing until the company sets a schedule', async () => {
    const make = async (extra: Record<string, string>) => {
      const o = await createObligation(db, admin, { ...monthly, ...extra });
      await changeObligationStatus(db, admin, o.id, 'active', { today: start });
      return o.id;
    };
    defaultId = await make({});
    customId = await make({ reminderMode: 'custom', reminderDays: '3' });
    noneId = await make({ reminderMode: 'none' });
    // 7 days before the first due date: the company has no schedule yet, and the
    // custom one (3 days before) is not due.
    expect(await runReminderJob(db, { today: '2027-01-24' })).toMatchObject({ sent: 0 });
  });

  it('validates and audits the company schedule', async () => {
    await expect(setReminderPolicy(db, admin, { riskRating: 'high', days: '400' })).rejects.toThrow(
      ReminderError,
    );
    await expect(
      createObligation(db, admin, { ...monthly, reminderMode: 'custom', reminderDays: 'x' }),
    ).rejects.toThrow();
    await setReminderPolicy(db, admin, { riskRating: 'high', days: '1, 7' });
    expect(await getReminderPolicies(db, ids.tA)).toEqual({ high: [7, 1] });
    expect(await getReminderPolicies(db, ids.tB)).toEqual({});
  });

  it('over a simulated year, sends every reminder exactly once to the PIC and backup', async () => {
    // Run the daily jobs twice a day to show a repeated tick sends nothing twice.
    for (let day = start; day <= '2027-12-31'; day = addDays(day, 1)) {
      await runOccurrenceJob(db, { today: day });
      await runReminderJob(db, { today: day });
      if (day.endsWith('-15')) await runReminderJob(db, { today: day });
    }
    const rows = await all();
    const of = (id: string) => rows.filter((r) => r.obligationId === id);
    // 12 due dates (31 Jan to 31 Dec 2027) x reminders x 2 people.
    expect(of(defaultId)).toHaveLength(12 * 2 * 2);
    expect(of(customId)).toHaveLength(12 * 1 * 2);
    expect(of(noneId)).toHaveLength(0);
    const first = of(defaultId)
      .filter((r) => r.dueOn === '2027-01-31')
      .map((r) => [r.daysBefore, r.userId])
      .sort();
    expect(first).toEqual(
      [
        [1, ids.backup],
        [1, ids.pic],
        [7, ids.backup],
        [7, ids.pic],
      ].sort(),
    );
    expect(new Set(of(defaultId).map((r) => r.daysBefore))).toEqual(new Set([7, 1]));
  }, 120_000);

  it('follows an override changed later, and never resends what was sent', async () => {
    await updateObligation(db, admin, defaultId, {
      ...monthly,
      legalEntityId: ids.entA,
      reminderMode: 'none',
    });
    const before = (await all()).length;
    await runReminderJob(db, { today: '2028-01-24' });
    expect((await all()).length).toBe(before);
  });

  it('shows each person only their own notifications, and marks them read', async () => {
    const pic = { tenantId: ids.tA, userId: ids.pic };
    const list = await listNotifications(db, pic);
    expect(list.length).toBeGreaterThan(0);
    expect(new Set(list.map((n) => n.obligationTitle))).toEqual(new Set([monthly.title]));
    expect(await unreadNotificationCount(db, pic)).toBe(36);
    expect(await markAllNotificationsRead(db, pic)).toBe(36);
    expect(await unreadNotificationCount(db, pic)).toBe(0);
    expect(await unreadNotificationCount(db, { tenantId: ids.tA, userId: ids.backup })).toBe(36);
    // Another company sees none of them.
    expect(await listNotifications(db, { tenantId: ids.tB, userId: ids.pic })).toEqual([]);
    const leaked = await withTenant(db, ids.tB, (tx) =>
      tx.select().from(notification).where(eq(notification.tenantId, ids.tA)),
    );
    expect(leaked).toEqual([]);
  });

  it('keeps the audit chain intact', async () => {
    const result = await withSystem(db, (tx) => verifyAuditChain(tx, ids.tA));
    expect(result.ok).toBe(true);
  });
});
