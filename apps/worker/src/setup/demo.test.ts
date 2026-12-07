/** Integration test for the demo seed (see packages/db/src/test-db.ts for requirements). */
import { verifyAuditChain } from '@rcms/audit';
import { schema, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_DEPARTMENTS, DEMO_USERS, seedDemo } from './demo';

const { auditEvent, department, membership } = schema;

describe.skipIf(!testDatabaseUrl)('demo seed', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  let tenantId: string;

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    ({ tenantId } = await seedDemo(db));
  });

  afterAll(async () => {
    await client.end();
  });

  it('creates the company, departments and one member per demo user', async () => {
    const [members, depts] = await withTenant(db, tenantId, (tx) =>
      Promise.all([tx.select().from(membership), tx.select().from(department)]),
    );
    expect(members).toHaveLength(DEMO_USERS.length);
    expect(depts.map((d) => d.name).sort()).toEqual([...DEMO_DEPARTMENTS].sort());
    expect(new Set(members.map((m) => m.role))).toEqual(
      new Set(['admin', 'compliance', 'pic', 'viewer', 'auditor']),
    );
  });

  it('audits every record it creates, with an intact chain', async () => {
    const events = await withTenant(db, tenantId, (tx) => tx.select().from(auditEvent));
    // tenant + entity + departments + (user + membership) per demo user
    expect(events).toHaveLength(2 + DEMO_DEPARTMENTS.length + 2 * DEMO_USERS.length);
    expect(events.every((e) => e.actorUserId === null)).toBe(true);
    expect(await withTenant(db, tenantId, (tx) => verifyAuditChain(tx, tenantId))).toMatchObject({
      ok: true,
    });
  });

  it('is idempotent, and can add a real admin later', async () => {
    const before = await withTenant(db, tenantId, (tx) => tx.select().from(auditEvent));
    await seedDemo(db);
    const again = await withTenant(db, tenantId, (tx) => tx.select().from(auditEvent));
    expect(again).toHaveLength(before.length);

    await seedDemo(db, { admin: { email: 'Someone@Example.test', fullName: 'Someone' } });
    const members = await withTenant(db, tenantId, (tx) => tx.select().from(membership));
    expect(members).toHaveLength(DEMO_USERS.length + 1);
    const after = await withTenant(db, tenantId, (tx) => tx.select().from(auditEvent));
    expect(after).toHaveLength(before.length + 2);
  });
});
