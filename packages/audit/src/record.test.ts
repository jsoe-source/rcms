/** Integration tests for the audit trail (see packages/db/src/test-db.ts for requirements). */
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, expectDbError, testDatabaseUrl } from '@rcms/db/testing';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GENESIS_HASH } from './hash';
import { recordAudit } from './record';
import { verifyAuditChain } from './verify';

const { appUser, auditEvent, tenant } = schema;

describe.skipIf(!testDatabaseUrl)('audit trail', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tenantA: '01970000-0000-7000-8000-00000000a00a',
    tenantB: '01970000-0000-7000-8000-00000000a00b',
    user: '01970000-0000-7000-8000-00000000a0aa',
    entity: '01970000-0000-7000-8000-00000000a0e1',
  };
  const event = (tenantId: string, n: number) => ({
    tenantId,
    actorUserId: ids.user,
    action: 'obligation.updated',
    entityType: 'obligation',
    entityId: ids.entity,
    before: { status: 'open', n },
    after: { status: 'in_progress', n, due: new Date('2027-01-15T17:00:00Z') },
  });
  const verify = (tenantId: string) =>
    withTenant(db, tenantId, (tx) => verifyAuditChain(tx, tenantId, 2));

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tenantA, name: 'Tenant A', slug: 'audit-a' },
        { id: ids.tenantB, name: 'Tenant B', slug: 'audit-b' },
      ]);
      await tx.insert(appUser).values({ id: ids.user, email: 'u@example.test', fullName: 'U' });
    });
  });

  afterAll(async () => {
    await client.end();
  });

  it('starts each tenant chain at seq 1 from the genesis hash', async () => {
    const first = await withTenant(db, ids.tenantA, (tx) => recordAudit(tx, event(ids.tenantA, 1)));
    expect(first).toMatchObject({ seq: 1, prevHash: GENESIS_HASH });
    expect(first.after).toEqual({ status: 'in_progress', n: 1, due: '2027-01-15T17:00:00.000Z' });
    const second = await withTenant(db, ids.tenantA, (tx) =>
      recordAudit(tx, event(ids.tenantA, 2)),
    );
    expect(second).toMatchObject({ seq: 2, prevHash: first.hash });
    const other = await withTenant(db, ids.tenantB, (tx) => recordAudit(tx, event(ids.tenantB, 1)));
    expect(other).toMatchObject({ seq: 1, prevHash: GENESIS_HASH });
  });

  it('verifies an intact chain across pages', async () => {
    await withTenant(db, ids.tenantA, async (tx) => {
      for (const n of [3, 4, 5]) await recordAudit(tx, event(ids.tenantA, n));
    });
    expect(await verify(ids.tenantA)).toMatchObject({ ok: true, checked: 5 });
    expect(await verify(ids.tenantB)).toMatchObject({ ok: true, checked: 1 });
  });

  it('keeps the chain gap-free under concurrent writers', async () => {
    await Promise.all(
      [10, 11, 12, 13, 14].map((n) =>
        withTenant(db, ids.tenantB, (tx) => recordAudit(tx, event(ids.tenantB, n))),
      ),
    );
    const seqs = await withTenant(db, ids.tenantB, (tx) =>
      tx.select({ seq: auditEvent.seq }).from(auditEvent).orderBy(asc(auditEvent.seq)),
    );
    expect(seqs.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(await verify(ids.tenantB)).toMatchObject({ ok: true, checked: 6 });
  });

  it('rolls back with the change it describes', async () => {
    await expect(
      withTenant(db, ids.tenantA, async (tx) => {
        await recordAudit(tx, event(ids.tenantA, 99));
        throw new Error('business write failed');
      }),
    ).rejects.toThrow('business write failed');
    expect(await verify(ids.tenantA)).toMatchObject({ ok: true, checked: 5 });
  });

  it("never shows or accepts another tenant's events", async () => {
    const seen = await withTenant(db, ids.tenantB, (tx) =>
      tx.select().from(auditEvent).where(eq(auditEvent.tenantId, ids.tenantA)),
    );
    expect(seen).toEqual([]);
    await expectDbError(
      withTenant(db, ids.tenantB, (tx) => recordAudit(tx, event(ids.tenantA, 1))),
      /row-level security|duplicate key/,
    );
  });

  it('rejects malformed input before touching the database', async () => {
    await expect(
      withTenant(db, ids.tenantA, (tx) =>
        recordAudit(tx, { ...event(ids.tenantA, 1), action: 'Updated Obligation' }),
      ),
    ).rejects.toThrow(/entity\.verb/);
  });

  it('refuses UPDATE, DELETE and TRUNCATE for the app role', async () => {
    for (const stmt of [
      sql`update rcms.audit_event set action = 'x.y'`,
      sql`delete from rcms.audit_event`,
      sql`truncate rcms.audit_event`,
    ]) {
      await expectDbError(
        withTenant(db, ids.tenantA, (tx) => tx.execute(stmt)),
        /permission denied/,
      );
    }
  });

  it('refuses UPDATE, DELETE and TRUNCATE even for the owner role', async () => {
    for (const stmt of [
      sql`update rcms.audit_event set action = 'x.y'`,
      sql`delete from rcms.audit_event`,
      sql`truncate rcms.audit_event`,
    ]) {
      // withSystem: proving the triggers also stop privileged roles.
      await expectDbError(
        withSystem(db, (tx) => tx.execute(stmt)),
        /append-only/,
      );
    }
  });

  it('detects tampering done around the triggers', async () => {
    // Simulates someone with DDL rights disabling the trigger and editing history.
    await client.unsafe(`
      alter table rcms.audit_event disable trigger audit_event_no_update_delete;
      update rcms.audit_event set after = '{"status":"done"}'
        where tenant_id = '${ids.tenantA}' and seq = 3;
      alter table rcms.audit_event enable trigger audit_event_no_update_delete;
    `);
    expect(await verify(ids.tenantA)).toEqual({
      ok: false,
      checked: 2,
      seq: 3,
      reason: 'hash_mismatch',
    });
    expect(await verify(ids.tenantB)).toMatchObject({ ok: true });
  });
});
