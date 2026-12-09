/**
 * Email delivery of notifications (S3.3, docs/adr/0021). The daily job queues
 * one delivery per new notification when the company has email turned on,
 * then sends what is pending. Sending happens outside the database
 * transaction; each outcome is recorded and audited. Delivery is
 * at-least-once: a crash between send and record can repeat one email.
 */
import { recordAudit } from '@rcms/audit';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, eq, isNull, lt, or } from 'drizzle-orm';
import { describeSendError, type Mailer } from './mailer';
import { notificationEmail } from './notification-email';

const { appUser, membership, notification, notificationDelivery, obligation, tenant } = schema;

/** Attempts before a failing delivery is left as failed for good. */
export const MAX_EMAIL_ATTEMPTS = 3;

/** Queues email for the given new notifications if the company has email on. */
export async function queueEmails(tx: Tx, tenantId: string, notificationIds: string[]) {
  if (notificationIds.length === 0) return 0;
  const [t] = await tx
    .select({ on: tenant.emailNotifications })
    .from(tenant)
    .where(eq(tenant.id, tenantId));
  if (!t?.on) return 0;
  const rows = await tx
    .insert(notificationDelivery)
    .values(
      notificationIds.map((notificationId) => ({
        tenantId,
        notificationId,
        channel: 'email' as const,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: notificationDelivery.id });
  return rows.length;
}

interface Outcome {
  status: 'sent' | 'failed' | 'skipped';
  error?: string;
  messageId?: string | null;
}

/** Sends the company's pending (and retryable failed) emails. */
export async function sendPendingEmails(
  db: Db,
  tenantId: string,
  mailer: Mailer,
  appUrl: string | undefined = process.env.APP_URL,
) {
  const due = await withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: notificationDelivery.id,
        attempts: notificationDelivery.attempts,
        notificationId: notification.id,
        userId: notification.userId,
        kind: notification.kind,
        dueOn: notification.dueOn,
        daysBefore: notification.daysBefore,
        daysOverdue: notification.daysOverdue,
        obligationId: obligation.id,
        obligationNumber: obligation.number,
        obligationTitle: obligation.title,
        companyName: tenant.name,
        email: appUser.email,
        userArchived: appUser.archivedAt,
        memberId: membership.id,
      })
      .from(notificationDelivery)
      .innerJoin(notification, eq(notification.id, notificationDelivery.notificationId))
      .innerJoin(obligation, eq(obligation.id, notification.obligationId))
      .innerJoin(tenant, eq(tenant.id, notificationDelivery.tenantId))
      .leftJoin(appUser, eq(appUser.id, notification.userId))
      .leftJoin(
        membership,
        and(eq(membership.userId, notification.userId), isNull(membership.archivedAt)),
      )
      .where(
        and(
          eq(notificationDelivery.channel, 'email'),
          or(
            eq(notificationDelivery.status, 'pending'),
            and(
              eq(notificationDelivery.status, 'failed'),
              lt(notificationDelivery.attempts, MAX_EMAIL_ATTEMPTS),
            ),
          ),
        ),
      ),
  );

  const counts = { sent: 0, failed: 0, skipped: 0 };
  for (const d of due) {
    let outcome: Outcome;
    if (!mailer.sends) {
      outcome = { status: 'skipped', error: 'smtp_not_configured' };
    } else if (!d.email || d.userArchived || !d.memberId) {
      outcome = { status: 'skipped', error: 'recipient_inactive' };
    } else {
      const email = notificationEmail({
        kind: d.kind,
        daysBefore: d.daysBefore,
        daysOverdue: d.daysOverdue,
        dueOn: d.dueOn,
        obligationId: d.obligationId,
        obligationNumber: d.obligationNumber,
        obligationTitle: d.obligationTitle,
        companyName: d.companyName,
        appUrl,
      });
      try {
        const r = await mailer.send({ to: d.email, ...email });
        outcome = { status: 'sent', messageId: r.messageId };
      } catch (error) {
        outcome = { status: 'failed', error: describeSendError(error) };
      }
    }
    counts[outcome.status] += 1;
    await withTenant(db, tenantId, (tx) => record(tx, tenantId, d, outcome));
  }
  return counts;
}

async function record(
  tx: Tx,
  tenantId: string,
  d: { id: string; attempts: number; notificationId: string },
  outcome: Outcome,
) {
  const now = new Date();
  const attempted = outcome.status !== 'skipped';
  await tx
    .update(notificationDelivery)
    .set({
      status: outcome.status,
      attempts: attempted ? d.attempts + 1 : d.attempts,
      lastAttemptAt: attempted ? now : null,
      lastError: outcome.error ?? null,
      providerMessageId: outcome.messageId ?? null,
      sentAt: outcome.status === 'sent' ? now : null,
    })
    .where(eq(notificationDelivery.id, d.id));
  await recordAudit(tx, {
    tenantId,
    actorUserId: null,
    action: `notification.email_${outcome.status}`,
    entityType: 'notification_delivery',
    entityId: d.id,
    before: null,
    after: {
      notificationId: d.notificationId,
      status: outcome.status,
      attempts: attempted ? d.attempts + 1 : d.attempts,
      ...(outcome.error ? { error: outcome.error } : {}),
    },
  });
}
