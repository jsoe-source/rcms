import { sql } from 'drizzle-orm';
import { bigint, index, jsonb, pgPolicy, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { id } from './columns';
import { APP_ROLE, rcms } from './rcms';
import { appUser, tenant } from './tenancy';

const sameTenant = sql`tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid`;

/**
 * Append-only audit trail, one hash chain per tenant (docs/adr/0004).
 * Write only through @rcms/audit recordAudit(). Rows are never updated or
 * deleted: rcms_app has SELECT and INSERT only, and triggers in migration 0003
 * reject UPDATE, DELETE and TRUNCATE for every role.
 */
export const auditEvent = rcms
  .table(
    'audit_event',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      /** Position in this tenant's chain, starting at 1 with no gaps. */
      seq: bigint('seq', { mode: 'number' }).notNull(),
      occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
      /** NULL when the system acted (provisioning, scheduled jobs). */
      actorUserId: uuid('actor_user_id').references(() => appUser.id),
      /** Dotted verb, e.g. `tenant.provisioned`, `obligation.updated`. */
      action: text('action').notNull(),
      entityType: text('entity_type').notNull(),
      entityId: uuid('entity_id').notNull(),
      before: jsonb('before'),
      after: jsonb('after'),
      prevHash: text('prev_hash').notNull(),
      hash: text('hash').notNull(),
    },
    (t) => [
      unique('audit_event_tenant_seq_key').on(t.tenantId, t.seq),
      index('audit_event_entity_idx').on(t.tenantId, t.entityType, t.entityId),
      pgPolicy('audit_event_tenant_read', {
        for: 'select',
        to: APP_ROLE,
        using: sameTenant,
      }),
      pgPolicy('audit_event_tenant_append', {
        for: 'insert',
        to: APP_ROLE,
        withCheck: sameTenant,
      }),
    ],
  )
  .enableRLS();
