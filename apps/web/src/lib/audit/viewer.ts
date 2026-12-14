/**
 * The audit trail viewer (M8, S6.1, docs/modules/audit-trail.md, ADR 0031).
 * Read-only: search one company's audit events and re-check its hash chain.
 * Audit rows are never changed or deleted (CLAUDE.md rule 4); personal data
 * was already left out when each event was written.
 */
import { verifyAuditChain } from '@rcms/audit';
import { type Db, schema, withTenant } from '@rcms/db';
import { and, asc, count, desc, eq, gte, ilike, isNull, lt } from 'drizzle-orm';
import { z } from 'zod';

const { appUser, auditEvent } = schema;

const date = z.iso.date().optional().catch(undefined);

export const auditFilters = z.object({
  /** Who acted; "system" for scheduled jobs and provisioning. */
  actor: z
    .union([z.uuid(), z.literal('system')])
    .optional()
    .catch(undefined),
  /** Record type, such as obligation or regulatory_event. */
  type: z
    .string()
    .regex(/^[a-z_]{1,60}$/)
    .optional()
    .catch(undefined),
  /** Action, such as obligation.updated, or the start of one ("obligation."). */
  action: z
    .string()
    .regex(/^[a-z_.]{1,80}$/)
    .optional()
    .catch(undefined),
  /** One record's history. */
  entity: z.uuid().optional().catch(undefined),
  /** Calendar days in Asia/Jakarta, inclusive. */
  from: date,
  to: date,
});
export type AuditFilters = z.output<typeof auditFilters>;

export function parseAuditFilters(p: Record<string, string | undefined>): AuditFilters {
  return auditFilters.parse(
    Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v || undefined])),
  );
}

/** The start of a Jakarta calendar day as an instant (UTC+7, no daylight saving). */
const jakartaStart = (day: string) => new Date(`${day}T00:00:00+07:00`);
const nextDay = (day: string) => new Date(jakartaStart(day).getTime() + 86_400_000);

function where(f: AuditFilters) {
  return and(
    f.actor === 'system'
      ? isNull(auditEvent.actorUserId)
      : f.actor
        ? eq(auditEvent.actorUserId, f.actor)
        : undefined,
    f.type ? eq(auditEvent.entityType, f.type) : undefined,
    f.action
      ? f.action.endsWith('.')
        ? ilike(auditEvent.action, `${f.action}%`)
        : eq(auditEvent.action, f.action)
      : undefined,
    f.entity ? eq(auditEvent.entityId, f.entity) : undefined,
    f.from ? gte(auditEvent.occurredAt, jakartaStart(f.from)) : undefined,
    f.to ? lt(auditEvent.occurredAt, nextDay(f.to)) : undefined,
  );
}

/**
 * One page of audit events, newest first, and the total that match. Paged in
 * SQL: the trail only grows.
 */
export async function listAuditEvents(
  db: Db,
  tenantId: string,
  filters: AuditFilters,
  page: { offset: number; size: number },
) {
  return withTenant(db, tenantId, async (tx) => {
    const [total] = await tx.select({ n: count() }).from(auditEvent).where(where(filters));
    const rows = await tx
      .select({
        id: auditEvent.id,
        seq: auditEvent.seq,
        occurredAt: auditEvent.occurredAt,
        actorUserId: auditEvent.actorUserId,
        actorName: appUser.fullName,
        action: auditEvent.action,
        entityType: auditEvent.entityType,
        entityId: auditEvent.entityId,
        before: auditEvent.before,
        after: auditEvent.after,
        hash: auditEvent.hash,
      })
      .from(auditEvent)
      .leftJoin(appUser, eq(appUser.id, auditEvent.actorUserId))
      .where(where(filters))
      .orderBy(desc(auditEvent.seq))
      .limit(page.size)
      .offset(page.offset);
    return { total: total?.n ?? 0, rows };
  });
}

/** Choices for the filters: people who acted, record types and actions in this trail. */
export async function auditFilterOptions(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const [actors, types, actions] = await Promise.all([
      tx
        .selectDistinct({ id: appUser.id, name: appUser.fullName })
        .from(auditEvent)
        .innerJoin(appUser, eq(appUser.id, auditEvent.actorUserId))
        .orderBy(asc(appUser.fullName)),
      tx
        .selectDistinct({ type: auditEvent.entityType })
        .from(auditEvent)
        .orderBy(asc(auditEvent.entityType)),
      tx
        .selectDistinct({ action: auditEvent.action })
        .from(auditEvent)
        .orderBy(asc(auditEvent.action)),
    ]);
    return {
      actors,
      types: types.map((t) => t.type),
      actions: actions.map((a) => a.action),
    };
  });
}

/**
 * Re-computes every hash of the company's chain and reports where it first
 * breaks. Read-only; linear in the size of the trail.
 */
export async function auditChainStatus(db: Db, tenantId: string) {
  const startedAt = Date.now();
  const result = await withTenant(db, tenantId, (tx) => verifyAuditChain(tx, tenantId));
  return { ...result, tookMs: Date.now() - startedAt };
}

/** The page of a record that an audit event is about, when the app has one. */
export function entityHref(entityType: string, entityId: string): string | null {
  switch (entityType) {
    case 'obligation':
      return `/obligations/${entityId}`;
    case 'source_document':
      return `/documents/${entityId}`;
    case 'regulatory_event':
      return `/events/${entityId}`;
    case 'person':
      return `/people/${entityId}`;
    default:
      return null;
  }
}

// Kept for the type of a listed row.
export type AuditRow = Awaited<ReturnType<typeof listAuditEvents>>['rows'][number];
