/**
 * Deadline reminders (M5, S3.1, docs/adr/0019). Which reminder is due is
 * decided in @rcms/core; this file reads and writes the records. Everything
 * runs inside withTenant() and audits its writes in the same transaction.
 */
import { recordAudit } from '@rcms/audit';
import {
  addDays,
  escalationsDueToday,
  type EscalationPolicy,
  type EscalationStep,
  parseReminderDays,
  reminderDueToday,
  resolveReminderDays,
  RISK_RATINGS,
  type CivilDate,
  type RiskRating,
} from '@rcms/core';
import { type Db, schema, type Tx, withSystem, withTenant } from '@rcms/db';
import { and, desc, eq, gte, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Clock, todayOf } from '../occurrences/service';

const {
  appUser,
  department,
  membership,
  notification,
  obligation,
  occurrence,
  reminderPolicy,
  tenant,
} = schema;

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

/** The company's overdue escalation settings (S3.2). */
export async function getEscalationPolicy(db: Db, tenantId: string): Promise<EscalationPolicy> {
  return withTenant(db, tenantId, (tx) => escalationPolicyOf(tx, tenantId));
}

async function escalationPolicyOf(tx: Tx, tenantId: string): Promise<EscalationPolicy> {
  const [row] = await tx
    .select({
      headAfterDays: tenant.escalateHeadAfterDays,
      complianceAfterDays: tenant.escalateComplianceAfterDays,
    })
    .from(tenant)
    .where(eq(tenant.id, tenantId));
  return row ?? { headAfterDays: null, complianceAfterDays: null };
}

const dayCount = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (v === '') return null;
    if (!/^\d{1,3}$/.test(v) || Number(v) < 1 || Number(v) > 365) {
      ctx.addIssue({ code: 'custom', message: 'days' });
      return z.NEVER;
    }
    return Number(v);
  });
const escalationInput = z.object({ headAfterDays: dayCount, complianceAfterDays: dayCount });

/** Sets the escalation days ("" turns a step off). */
export async function setEscalationPolicy(
  db: Db,
  actor: Actor,
  input: z.input<typeof escalationInput>,
) {
  const parsed = escalationInput.safeParse(input);
  if (!parsed.success) throw new ReminderError('invalid');
  const next = parsed.data;
  return withTenant(db, actor.tenantId, async (tx) => {
    // Serialize with other writers of this company's settings.
    await tx
      .select({ id: tenant.id })
      .from(tenant)
      .where(eq(tenant.id, actor.tenantId))
      .for('update');
    const before = await escalationPolicyOf(tx, actor.tenantId);
    if (
      before.headAfterDays === next.headAfterDays &&
      before.complianceAfterDays === next.complianceAfterDays
    ) {
      return;
    }
    await tx
      .update(tenant)
      .set({
        escalateHeadAfterDays: next.headAfterDays,
        escalateComplianceAfterDays: next.complianceAfterDays,
      })
      .where(eq(tenant.id, actor.tenantId));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'tenant.settings_updated',
      entityType: 'tenant',
      entityId: actor.tenantId,
      before: { escalation: before },
      after: { escalation: next },
    });
  });
}

const STEP_KIND = {
  overdue: 'overdue',
  head: 'escalation_head',
  compliance: 'escalation_compliance',
} as const satisfies Record<EscalationStep, string>;

/**
 * Overdue escalation for one company (S3.2): for every outstanding deadline
 * past its due date, each step whose day has come goes once to its people.
 */
async function escalate(tx: Tx, tenantId: string, today: CivilDate): Promise<number> {
  const policy = await escalationPolicyOf(tx, tenantId);
  if (policy.headAfterDays === null && policy.complianceAfterDays === null) return 0;
  const rows = await tx
    .select({
      occurrenceId: occurrence.id,
      dueOn: occurrence.dueOn,
      obligationId: obligation.id,
      picUserId: obligation.picUserId,
      backupPicUserId: obligation.backupPicUserId,
      headUserId: department.headUserId,
    })
    .from(occurrence)
    .innerJoin(obligation, eq(obligation.id, occurrence.obligationId))
    .leftJoin(
      department,
      and(eq(department.id, obligation.departmentId), isNull(department.archivedAt)),
    )
    .where(
      and(
        eq(obligation.status, 'active'),
        isNull(obligation.archivedAt),
        eq(occurrence.scheduleVersion, obligation.scheduleVersion),
        inArray(occurrence.status, [...REMINDED_STATUSES]),
        lt(occurrence.dueOn, today),
      ),
    );
  if (!rows.length) return 0;
  // Active members of this company: escalations go only to people who can sign in here.
  const members = await tx
    .select({ userId: membership.userId, role: membership.role })
    .from(membership)
    .innerJoin(appUser, eq(appUser.id, membership.userId))
    .where(and(isNull(membership.archivedAt), isNull(appUser.archivedAt)));
  const active = new Set(members.map((m) => m.userId));
  const compliance = members.filter((m) => m.role === 'compliance').map((m) => m.userId);

  let sent = 0;
  for (const r of rows) {
    const { daysOverdue, steps } = escalationsDueToday(r.dueOn!, today, policy);
    for (const step of steps) {
      const people =
        step === 'overdue'
          ? [r.picUserId, r.backupPicUserId]
          : step === 'head'
            ? [r.headUserId]
            : compliance;
      const recipients = [...new Set(people)].filter(
        (u): u is string => Boolean(u) && active.has(u!),
      );
      if (!recipients.length) continue;
      sent += await insertNotifications(
        tx,
        tenantId,
        recipients.map((userId) => ({
          userId,
          kind: STEP_KIND[step],
          obligationId: r.obligationId,
          occurrenceId: r.occurrenceId,
          dueOn: r.dueOn!,
          daysBefore: 0,
          daysOverdue,
        })),
      );
    }
  }
  return sent;
}

type NewNotification = Omit<typeof notification.$inferInsert, 'tenantId'>;

/** Inserts what was not sent before (unique key) and audits each new row. */
async function insertNotifications(tx: Tx, tenantId: string, values: NewNotification[]) {
  const created = await tx
    .insert(notification)
    .values(values.map((v) => ({ ...v, tenantId })))
    .onConflictDoNothing()
    .returning();
  for (const n of created) {
    await recordAudit(tx, {
      tenantId,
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
        ...(n.daysOverdue === null ? {} : { daysOverdue: n.daysOverdue }),
      },
    });
  }
  return created.length;
}

/**
 * The daily reminder and escalation job, run by /api/jobs/tick after the
 * occurrence job.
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
  let reminded = 0;
  let escalated = 0;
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
        reminded += await insertNotifications(
          tx,
          t.id,
          recipients.map((userId) => ({
            userId,
            kind: 'deadline_reminder' as const,
            obligationId: r.obligationId,
            occurrenceId: r.occurrenceId,
            dueOn: r.dueOn!,
            daysBefore,
          })),
        );
      }
      escalated += await escalate(tx, t.id, today);
    });
  }
  return { tenants: tenants.length, sent: reminded + escalated, reminded, escalated };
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
        daysOverdue: notification.daysOverdue,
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
