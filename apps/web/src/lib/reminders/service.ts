/**
 * Deadline reminders (M5, S3.1, docs/adr/0019). Which reminder is due is
 * decided in @rcms/core; this file reads and writes the records. Everything
 * runs inside withTenant() and audits its writes in the same transaction.
 */
import { recordAudit } from '@rcms/audit';
import {
  addDays,
  parseReminderDays,
  reminderDueToday,
  resolveReminderDays,
  RISK_RATINGS,
  type CivilDate,
  type RiskRating,
} from '@rcms/core';
import { type Db, schema, withSystem, withTenant } from '@rcms/db';
import { and, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Clock, todayOf } from '../occurrences/service';

const { notification, obligation, occurrence, reminderPolicy, tenant } = schema;

export interface Actor {
  tenantId: string;
  userId: string;
}

export class ReminderError extends Error {
  constructor(readonly problem: 'invalid') {
    super(problem);
    this.name = 'ReminderError';
  }
}

/** Occurrence statuses that still get reminders (submitted work awaits approval). */
const REMINDED_STATUSES = ['open', 'in_progress'] as const;

/** The company's reminder schedule per risk rating; a missing rating is not set. */
export async function getReminderPolicies(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const rows = await tx.select().from(reminderPolicy);
    const byRisk: Partial<Record<RiskRating, number[]>> = {};
    for (const r of rows) byRisk[r.riskRating] = r.daysBefore;
    return byRisk;
  });
}

const policyInput = z.object({
  riskRating: z.enum(RISK_RATINGS),
  days: z.string().max(200),
});

/** Sets the company schedule for one risk rating ("30, 7, 1"; empty = no reminders). */
export async function setReminderPolicy(db: Db, actor: Actor, input: z.input<typeof policyInput>) {
  const parsed = policyInput.safeParse(input);
  const days = parsed.success ? parseReminderDays(parsed.data.days) : null;
  if (!parsed.success || !days) throw new ReminderError('invalid');
  const { riskRating } = parsed.data;
  return withTenant(db, actor.tenantId, async (tx) => {
    const [current] = await tx
      .select()
      .from(reminderPolicy)
      .where(eq(reminderPolicy.riskRating, riskRating))
      .for('update');
    if (current && current.daysBefore.join() === days.join()) return;
    let id = current?.id;
    if (current) {
      await tx
        .update(reminderPolicy)
        .set({ daysBefore: days, updatedAt: new Date(), updatedBy: actor.userId })
        .where(eq(reminderPolicy.id, current.id));
    } else {
      const [row] = await tx
        .insert(reminderPolicy)
        .values({ tenantId: actor.tenantId, riskRating, daysBefore: days, updatedBy: actor.userId })
        .returning({ id: reminderPolicy.id });
      id = row!.id;
    }
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'reminder_policy.set',
      entityType: 'reminder_policy',
      entityId: id!,
      before: current ? { riskRating, daysBefore: current.daysBefore } : null,
      after: { riskRating, daysBefore: days },
    });
  });
}

/**
 * The daily reminder job, run by /api/jobs/tick after the occurrence job.
 * For every outstanding deadline of an active obligation it works out which
 * reminder (if any) is due today and creates one in-app notification per
 * PIC and backup. The unique key on notification makes a repeated run, or two
 * runs at once, send nothing twice.
 */
export async function runReminderJob(db: Db, clock: Clock = {}) {
  const today: CivilDate = todayOf(clock);
  // withSystem: listing tenant ids is cross-tenant by nature; all work per
  // tenant then runs inside withTenant() under RLS.
  const tenants = await withSystem(db, (tx) =>
    tx.select({ id: tenant.id }).from(tenant).where(isNull(tenant.archivedAt)),
  );
  let sent = 0;
  for (const t of tenants) {
    await withTenant(db, t.id, async (tx) => {
      const policies = await tx.select().from(reminderPolicy);
      const byRisk: Partial<Record<RiskRating, number[]>> = {};
      for (const p of policies) byRisk[p.riskRating] = p.daysBefore;
      const rows = await tx
        .select({
          occurrenceId: occurrence.id,
          dueOn: occurrence.dueOn,
          obligationId: obligation.id,
          riskRating: obligation.riskRating,
          reminderDays: obligation.reminderDays,
          picUserId: obligation.picUserId,
          backupPicUserId: obligation.backupPicUserId,
        })
        .from(occurrence)
        .innerJoin(obligation, eq(obligation.id, occurrence.obligationId))
        .where(
          and(
            eq(obligation.status, 'active'),
            isNull(obligation.archivedAt),
            eq(occurrence.scheduleVersion, obligation.scheduleVersion),
            inArray(occurrence.status, [...REMINDED_STATUSES]),
            gte(occurrence.dueOn, today),
            lte(occurrence.dueOn, addDays(today, 366)),
          ),
        );
      for (const r of rows) {
        const days = resolveReminderDays(r.reminderDays, byRisk, r.riskRating);
        if (!days || !r.dueOn) continue;
        const daysBefore = reminderDueToday(r.dueOn, today, days);
        if (daysBefore === null) continue;
        const recipients = [...new Set([r.picUserId, r.backupPicUserId])].filter((u): u is string =>
          Boolean(u),
        );
        if (!recipients.length) continue;
        const created = await tx
          .insert(notification)
          .values(
            recipients.map((userId) => ({
              tenantId: t.id,
              userId,
              kind: 'deadline_reminder' as const,
              obligationId: r.obligationId,
              occurrenceId: r.occurrenceId,
              dueOn: r.dueOn!,
              daysBefore,
            })),
          )
          .onConflictDoNothing()
          .returning();
        for (const n of created) {
          await recordAudit(tx, {
            tenantId: t.id,
            actorUserId: null,
            action: 'notification.created',
            entityType: 'notification',
            entityId: n.id,
            after: {
              kind: n.kind,
              userId: n.userId,
              obligationId: n.obligationId,
              occurrenceId: n.occurrenceId,
              dueOn: n.dueOn,
              daysBefore: n.daysBefore,
            },
          });
        }
        sent += created.length;
      }
    });
  }
  return { tenants: tenants.length, sent };
}

/** The signed-in person's notifications, newest first. */
export async function listNotifications(db: Db, actor: Actor, limit = 100) {
  return withTenant(db, actor.tenantId, (tx) =>
    tx
      .select({
        id: notification.id,
        kind: notification.kind,
        dueOn: notification.dueOn,
        daysBefore: notification.daysBefore,
        createdAt: notification.createdAt,
        readAt: notification.readAt,
        obligationId: obligation.id,
        obligationNumber: obligation.number,
        obligationTitle: obligation.title,
      })
      .from(notification)
      .innerJoin(obligation, eq(obligation.id, notification.obligationId))
      .where(eq(notification.userId, actor.userId))
      .orderBy(desc(notification.createdAt), desc(notification.id))
      .limit(limit),
  );
}

export async function unreadNotificationCount(db: Db, actor: Actor) {
  return withTenant(db, actor.tenantId, async (tx) => {
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(notification)
      .where(and(eq(notification.userId, actor.userId), isNull(notification.readAt)));
    return row?.n ?? 0;
  });
}

/** Marks all of the person's unread notifications as read. */
export async function markAllNotificationsRead(db: Db, actor: Actor) {
  return withTenant(db, actor.tenantId, async (tx) => {
    const rows = await tx
      .update(notification)
      .set({ readAt: new Date() })
      .where(and(eq(notification.userId, actor.userId), isNull(notification.readAt)))
      .returning({ id: notification.id });
    for (const r of rows) {
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'notification.read',
        entityType: 'notification',
        entityId: r.id,
        before: { readAt: null },
        after: { read: true },
      });
    }
    return rows.length;
  });
}
