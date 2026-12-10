/** Integration tests for email delivery records (see packages/db/src/test-db.ts for requirements). */
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeObligationStatus, createObligation } from '../obligations/service';
import { runOccurrenceJob } from '../occurrences/service';
import { getEmailNotifications, runReminderJob, setEmailNotifications } from '../reminders/service';
import { MAX_EMAIL_ATTEMPTS } from './deliveries';
import { type Mailer, noMailer, type OutgoingEmail } from './mailer';

const { appUser, legalEntity, membership, notification, notificationDelivery, tenant } = schema;

/** Records what it sends; fails for the given addresses with an SMTP error. */
function fakeMailer(failFor: string[] = []) {
  const sent: OutgoingEmail[] = [];
  const mailer: Mailer = {
    sends: true,
    async send(email) {
      if (failFor.includes(email.to)) {
        throw Object.assign(new Error(`rejected ${email.to}`), {
          code: 'EENVELOPE',
          responseCode: 550,
        });
      }
      sent.push(email);
      return { messageId: `<${sent.length}@test>` };
    },
  };
  return { mailer, sent };
}

describe.skipIf(!testDatabaseUrl)('email delivery', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-00000000e30a',
    tB: '01970000-0000-7000-8000-00000000e30b',
    admin: '01970000-0000-7000-8000-00000000e3a1',
    pic: '01970000-0000-7000-8000-00000000e3a2',
    backup: '01970000-0000-7000-8000-00000000e3a3',
    adminB: '01970000-0000-7000-8000-00000000e3b1',
  };
  const admin = { tenantId: ids.tA, userId: ids.admin };
  const adminB = { tenantId: ids.tB, userId: ids.adminB };
  const email = (k: keyof typeof ids) => `mail-${k}@example.test`;
  const deliveries = (tenantId: string) =>
    withTenant(db, tenantId, (tx) =>
      tx
        .select({
          userId: notification.userId,
          daysBefore: notification.daysBefore,
          status: notificationDelivery.status,
          attempts: notificationDelivery.attempts,
          lastError: notificationDelivery.lastError,
          providerMessageId: notificationDelivery.providerMessageId,
        })
        .from(notificationDelivery)
        .innerJoin(notification, eq(notification.id, notificationDelivery.notificationId)),
    );

  async function obligationFor(actor: { tenantId: string; userId: string }, pic: string) {
    const o = await createObligation(db, actor, {
      title: 'Monthly report (placeholder)',
      frequency: 'monthly',
      riskRating: 'high',
      picUserId: pic,
      backupPicUserId: actor === admin ? ids.backup : null,
      firstDueOn: '2027-01-31',
      businessDayRule: 'keep',
      reminderMode: 'custom',
      reminderDays: '5, 3',
    });
    await changeObligationStatus(db, actor, o.id, 'active', { today: '2027-01-01' });
  }

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Mail A', slug: 'mail-a' },
        { id: ids.tB, name: 'Mail B', slug: 'mail-b' },
      ]);
      await tx.insert(appUser).values(
        (['admin', 'pic', 'backup', 'adminB'] as const).map((k) => ({
          id: ids[k],
          email: email(k),
          fullName: `Mail ${k}`,
        })),
      );
      await tx.insert(legalEntity).values([
        { tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' },
        { tenantId: ids.tB, name: 'Entity B', sector: 'multifinance' },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tA, userId: ids.pic, role: 'pic' },
        { tenantId: ids.tA, userId: ids.backup, role: 'pic' },
        { tenantId: ids.tB, userId: ids.adminB, role: 'admin' },
      ]);
    });
    await obligationFor(admin, ids.pic);
    await obligationFor(adminB, ids.adminB);
    await runOccurrenceJob(db, { today: '2027-01-01' });
  });

  afterAll(async () => {
    await client.end();
  });

  it('queues nothing while email is off (the default)', async () => {
    expect(await getEmailNotifications(db, ids.tA)).toBe(false);
    const { mailer, sent } = fakeMailer();
    const r = await runReminderJob(db, { today: '2027-01-26' }, mailer);
    expect(r.reminded).toBe(3);
    expect(sent).toEqual([]);
    expect(await deliveries(ids.tA)).toEqual([]);
  });

  it('emails only notifications created after email is turned on', async () => {
    await setEmailNotifications(db, admin, true);
    expect(await getEmailNotifications(db, ids.tB)).toBe(false);
    const { mailer, sent } = fakeMailer([email('pic')]);
    const r = await runReminderJob(db, { today: '2027-01-28' }, mailer);
    expect(r.emails).toEqual({ sent: 1, failed: 1, skipped: 0 });
    // The 5-day reminders from before are not emailed; company B is still off.
    expect(sent.map((e) => e.to)).toEqual([email('backup')]);
    expect(sent[0]!.subject).toBe('[Reminder] OBL-0001 Monthly report (placeholder)');
    const rows = await deliveries(ids.tA);
    expect(rows.every((d) => d.daysBefore === 3)).toBe(true);
    const pic = rows.find((d) => d.userId === ids.pic)!;
    expect(pic).toMatchObject({
      status: 'failed',
      attempts: 1,
      lastError: 'Error EENVELOPE SMTP 550',
    });
    expect(rows.find((d) => d.userId === ids.backup)).toMatchObject({
      status: 'sent',
      attempts: 1,
      providerMessageId: '<1@test>',
    });
    expect(await deliveries(ids.tB)).toEqual([]);
  });

  it(`retries a failure up to ${MAX_EMAIL_ATTEMPTS} times, and never resends a sent email`, async () => {
    const { mailer, sent } = fakeMailer([email('pic')]);
    for (const day of ['2027-01-29', '2027-01-30', '2027-01-30']) {
      await runReminderJob(db, { today: day }, mailer);
    }
    expect(sent).toEqual([]);
    const pic = (await deliveries(ids.tA)).find((d) => d.userId === ids.pic)!;
    expect(pic).toMatchObject({ status: 'failed', attempts: MAX_EMAIL_ATTEMPTS });
  });

  it('records deliveries as skipped when no mail server is configured', async () => {
    await setEmailNotifications(db, adminB, true);
    // The February deadline's 5-day reminder.
    const r = await runReminderJob(db, { today: '2027-02-23' }, noMailer);
    expect(r.emails.skipped).toBe(3);
    const rows = await deliveries(ids.tB);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 'skipped',
      attempts: 0,
      lastError: 'smtp_not_configured',
    });
  });

  it('keeps each company audit chain intact', async () => {
    for (const t of [ids.tA, ids.tB]) {
      const result = await withSystem(db, (tx) => verifyAuditChain(tx, t));
      expect(result.ok).toBe(true);
    }
  });
});
