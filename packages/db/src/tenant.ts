import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { z } from 'zod';
import { APP_ROLE } from './schema/rcms';

export type Db = PostgresJsDatabase<Record<string, unknown>>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const tenantIdSchema = z.uuid();

/**
 * Runs `fn` in a transaction scoped to one tenant. Inside it the session runs as
 * the rcms_app role with `app.tenant_id` set, so Postgres Row-Level Security
 * limits every read and write to that tenant. This is the only way app code
 * should touch tenant data (CLAUDE.md rule 3).
 */
export async function withTenant<T>(
  db: Db,
  tenantId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  const parsed = tenantIdSchema.safeParse(tenantId);
  if (!parsed.success) {
    throw new Error('withTenant: tenantId must be a UUID');
  }
  return db.transaction(async (tx) => {
    // set_config(..., true) and SET LOCAL both end with the transaction, so a pooled
    // connection never carries one tenant's context into another request.
    await tx.execute(sql`select set_config('app.tenant_id', ${parsed.data}, true)`);
    await tx.execute(sql.raw(`set local role ${APP_ROLE}`));
    return fn(tx);
  });
}

/**
 * Runs `fn` as the connecting (owner) role, which bypasses RLS on Supabase.
 * Only for provisioning tenants, seeding and maintenance scripts; never call it
 * from request handlers. Every call site must say why in a comment.
 */
export async function withSystem<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(fn);
}
