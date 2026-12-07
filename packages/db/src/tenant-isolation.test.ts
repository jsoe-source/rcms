/**
 * Integration tests for Row-Level Security. They need a disposable Postgres in
 * TEST_DATABASE_URL (CI provides one). They DROP the rcms schema first, so never
 * point TEST_DATABASE_URL at Supabase or any database with real data.
 */
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from './client';
import { appUser, department, legalEntity, membership, tenant } from './schema';
import { withSystem, withTenant } from './tenant';

const url = process.env.TEST_DATABASE_URL;

/** Drizzle wraps driver errors as "Failed query"; the Postgres message is on `cause`. */
async function expectDbError(promise: Promise<unknown>, pattern: RegExp) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, 'expected the database to reject the query').toBeInstanceOf(Error);
  const cause = (error as Error & { cause?: { message?: string; constraint_name?: string } }).cause;
  expect(`${cause?.message ?? (error as Error).message} ${cause?.constraint_name ?? ''}`).toMatch(
    pattern,
  );
}

describe.skipIf(!url)('tenant isolation (RLS)', () => {
  const { db, sql: client } = createDb(url);
  const ids = {
    tenantA: '01970000-0000-7000-8000-00000000000a',
    tenantB: '01970000-0000-7000-8000-00000000000b',
    entityA: '01970000-0000-7000-8000-0000000000ea',
    entityB: '01970000-0000-7000-8000-0000000000eb',
    deptA: '01970000-0000-7000-8000-0000000000da',
    userA: '01970000-0000-7000-8000-0000000000aa',
    userB: '01970000-0000-7000-8000-0000000000bb',
  };

  beforeAll(async () => {
    if (/supabase\.(co|com)/.test(url ?? '')) {
      throw new Error('TEST_DATABASE_URL must be a disposable local or CI database, not Supabase');
    }
    await client.unsafe(
      'drop schema if exists rcms cascade; drop schema if exists drizzle cascade;',
    );
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)),
    });
    // Provisioning bypasses RLS on purpose: tenants are created by the system, not by a tenant.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tenantA, name: 'PT Contoh Multifinance', slug: 'contoh-a' },
        { id: ids.tenantB, name: 'PT Lain Asuransi', slug: 'lain-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.userA, email: 'a@example.test', fullName: 'User A' },
        { id: ids.userB, email: 'b@example.test', fullName: 'User B' },
      ]);
      await tx.insert(legalEntity).values([
        {
          id: ids.entityA,
          tenantId: ids.tenantA,
          name: 'Entity A',
          sector: 'multifinance',
          regulators: ['OJK'],
        },
        {
          id: ids.entityB,
          tenantId: ids.tenantB,
          name: 'Entity B',
          sector: 'insurance',
          regulators: ['OJK'],
        },
      ]);
      await tx.insert(department).values({
        id: ids.deptA,
        tenantId: ids.tenantA,
        legalEntityId: ids.entityA,
        name: 'Compliance',
      });
      await tx.insert(membership).values([
        { tenantId: ids.tenantA, userId: ids.userA, role: 'compliance', departmentId: ids.deptA },
        { tenantId: ids.tenantB, userId: ids.userB, role: 'admin' },
      ]);
    });
  });

  afterAll(async () => {
    await client.end();
  });

  it('shows a tenant only its own rows', async () => {
    const rows = await withTenant(db, ids.tenantA, async (tx) => ({
      tenants: await tx.select({ id: tenant.id }).from(tenant),
      entities: await tx.select({ id: legalEntity.id }).from(legalEntity),
      members: await tx.select({ userId: membership.userId }).from(membership),
      users: await tx.select({ id: appUser.id }).from(appUser),
    }));
    expect(rows.tenants.map((r) => r.id)).toEqual([ids.tenantA]);
    expect(rows.entities.map((r) => r.id)).toEqual([ids.entityA]);
    expect(rows.members.map((r) => r.userId)).toEqual([ids.userA]);
    expect(rows.users.map((r) => r.id)).toEqual([ids.userA]);
  });

  it('cannot read another tenant’s row even by id', async () => {
    const rows = await withTenant(db, ids.tenantA, (tx) =>
      tx.select().from(legalEntity).where(eq(legalEntity.id, ids.entityB)),
    );
    expect(rows).toEqual([]);
  });

  it('rejects writing a row for another tenant', async () => {
    await expectDbError(
      withTenant(db, ids.tenantA, (tx) =>
        tx.insert(legalEntity).values({ tenantId: ids.tenantB, name: 'Sneaky', sector: 'other' }),
      ),
      /row-level security/,
    );
  });

  it('cannot update or move another tenant’s rows', async () => {
    const updated = await withTenant(db, ids.tenantA, (tx) =>
      tx
        .update(legalEntity)
        .set({ name: 'Hijacked' })
        .where(eq(legalEntity.id, ids.entityB))
        .returning(),
    );
    expect(updated).toEqual([]);
    await expectDbError(
      withTenant(db, ids.tenantA, (tx) =>
        tx
          .update(legalEntity)
          .set({ tenantId: ids.tenantB })
          .where(eq(legalEntity.id, ids.entityA)),
      ),
      /row-level security/,
    );
  });

  it('does not allow hard deletes', async () => {
    await expectDbError(
      withTenant(db, ids.tenantA, (tx) =>
        tx.delete(legalEntity).where(eq(legalEntity.id, ids.entityA)),
      ),
      /permission denied/,
    );
  });

  it('does not allow a tenant to create tenants', async () => {
    await expectDbError(
      withTenant(db, ids.tenantA, (tx) => tx.insert(tenant).values({ name: 'New', slug: 'new' })),
      /row-level security/,
    );
  });

  it('rejects a department whose legal entity belongs to another tenant', async () => {
    await expectDbError(
      withSystem(db, (tx) =>
        tx
          .insert(department)
          .values({ tenantId: ids.tenantA, legalEntityId: ids.entityB, name: 'Cross' }),
      ),
      /department_legal_entity_same_tenant_fk/,
    );
  });

  it('sees nothing as rcms_app without a tenant context', async () => {
    const rows = await db.transaction(async (tx) => {
      await tx.execute(sql`set local role rcms_app`);
      return tx.select().from(legalEntity);
    });
    expect(rows).toEqual([]);
  });

  it('does not leak the tenant context to the next transaction', async () => {
    await withTenant(db, ids.tenantA, async () => undefined);
    const [row] = await db.execute<{ tenant: string | null; role: string }>(
      sql`select nullif(current_setting('app.tenant_id', true), '') as tenant, current_user as role`,
    );
    expect(row?.tenant ?? null).toBeNull();
    expect(row?.role).not.toBe('rcms_app');
  });

  it('has RLS enabled, forced and at least one policy on every rcms table', async () => {
    const unprotected = await client<{ table: string }[]>`
      select c.relname as table
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'rcms' and c.relkind = 'r'
        and (not c.relrowsecurity or not c.relforcerowsecurity
             or not exists (select 1 from pg_policies p where p.schemaname = 'rcms' and p.tablename = c.relname))`;
    expect(unprotected.map((r) => r.table)).toEqual([]);
  });

  it('refuses a tenant id that is not a UUID', async () => {
    await expect(
      withTenant(db, "x'; drop table rcms.tenant; --", async () => undefined),
    ).rejects.toThrow(/must be a UUID/);
  });
});
