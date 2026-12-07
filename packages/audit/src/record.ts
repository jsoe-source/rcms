import { schema, type Tx } from '@rcms/db';
import { desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { GENESIS_HASH, hashAuditEvent, toJson } from './hash';

const { auditEvent } = schema;

const inputSchema = z.object({
  tenantId: z.uuid(),
  /** null when the system acts (provisioning, scheduled jobs). */
  actorUserId: z.uuid().nullable(),
  action: z.string().regex(/^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/, 'action must look like entity.verb'),
  entityType: z.string().regex(/^[a-z][a-z_]*$/),
  entityId: z.uuid(),
  before: z.unknown().optional(),
  after: z.unknown().optional(),
});

export type AuditInput = z.input<typeof inputSchema>;
export type AuditEvent = typeof auditEvent.$inferSelect;

/**
 * Appends one event to the tenant's hash chain, in the caller's transaction so
 * the event commits or rolls back with the change it describes. Call it in the
 * same withTenant()/withSystem() transaction as the write.
 *
 * Do not put secrets or raw document text in before/after (CLAUDE.md rule 5).
 */
export async function recordAudit(tx: Tx, input: AuditInput): Promise<AuditEvent> {
  const event = inputSchema.parse(input);

  // One writer per tenant chain at a time; the lock ends with the transaction.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'rcms.audit_event:' + event.tenantId}, 0))`,
  );
  const [last] = await tx
    .select({ seq: auditEvent.seq, hash: auditEvent.hash })
    .from(auditEvent)
    .where(eq(auditEvent.tenantId, event.tenantId))
    .orderBy(desc(auditEvent.seq))
    .limit(1);

  const fields = {
    tenantId: event.tenantId,
    seq: (last?.seq ?? 0) + 1,
    // Millisecond precision so the stored timestamptz round-trips exactly.
    occurredAt: new Date(),
    actorUserId: event.actorUserId,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    before: toJson(event.before),
    after: toJson(event.after),
    prevHash: last?.hash ?? GENESIS_HASH,
  };
  const [row] = await tx
    .insert(auditEvent)
    .values({ ...fields, hash: hashAuditEvent(fields) })
    .returning();
  return row!;
}
