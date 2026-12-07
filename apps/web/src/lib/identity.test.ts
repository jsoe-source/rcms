/** Integration tests for identity resolution (see test-db.ts for requirements). */
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isProvisionedEmail, resolveIdentity } from './identity';

const { appUser, auditEvent, membership, tenant } = schema;

describe.skipIf(!testDatabaseUrl)('identity', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    t1: '01970000-0000-7000-8000-0000000001a1',
    t2: '01970000-0000-7000-8000-0000000001a2',
    t3: '01970000-0000-7000-8000-0000000001a3',
    multi: '01970000-0000-7000-8000-0000000001b1',
    archived: '01970000-0000-7000-8000-0000000001b2',
    linked: '01970000-0000-7000-8000-0000000001b3',
    authMulti: '01970000-0000-7000-8000-0000000001c1',
    authOther: '01970000-0000-7000-8000-0000000001c2',
    authLinked: '01970000-0000-7000-8000-0000000001c3',
  };

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.t1, name: 'Bravo Finance', slug: 'bravo' },
        { id: ids.t2, name: 'Alpha Insurance', slug: 'alpha' },
        { id: ids.t3, name: 'Charlie Archived', slug: 'charlie', archivedAt: new Date() },
      ]);
      await tx.insert(appUser).values([
        { id: ids.multi, email: 'Multi@Example.test', fullName: 'Multi Tenant' },
        { id: ids.archived, email: 'gone@example.test', fullName: 'Gone', archivedAt: new Date() },
        {
          id: ids.linked,
          email: 'linked@example.test',
          fullName: 'Linked',
          authUserId: ids.authLinked,
        },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.t1, userId: ids.multi, role: 'compliance' },
        { tenantId: ids.t2, userId: ids.multi, role: 'viewer' },
        { tenantId: ids.t3, userId: ids.multi, role: 'admin' },
      ]);
    });
  });

  afterAll(async () => {
    await client.end();
  });

  it('knows which emails are provisioned, case-insensitively', async () => {
    expect(await isProvisionedEmail(db, ' multi@example.TEST ')).toBe(true);
    expect(await isProvisionedEmail(db, 'gone@example.test')).toBe(false);
    expect(await isProvisionedEmail(db, 'stranger@example.test')).toBe(false);
  });

  it('links the auth user on first sign-in and lists active memberships by name', async () => {
    const identity = await resolveIdentity(db, {
      authUserId: ids.authMulti,
      email: 'multi@example.test',
    });
    expect(identity?.user.id).toBe(ids.multi);
    expect(identity?.memberships).toEqual([
      { tenantId: ids.t2, tenantName: 'Alpha Insurance', role: 'viewer' },
      { tenantId: ids.t1, tenantName: 'Bravo Finance', role: 'compliance' },
    ]);
    const [row] = await db.select().from(appUser).where(eq(appUser.id, ids.multi));
    expect(row?.authUserId).toBe(ids.authMulti);
  });

  it('audits the link in each tenant the user belongs to', async () => {
    for (const tenantId of [ids.t1, ids.t2]) {
      const events = await withTenant(db, tenantId, (tx) => tx.select().from(auditEvent));
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        action: 'app_user.auth_linked',
        actorUserId: ids.multi,
        entityId: ids.multi,
        after: { authUserId: ids.authMulti },
      });
      expect(await withTenant(db, tenantId, (tx) => verifyAuditChain(tx, tenantId))).toMatchObject({
        ok: true,
        checked: 1,
      });
    }
  });

  it('finds the user by auth id afterwards, even if the email changed', async () => {
    const identity = await resolveIdentity(db, {
      authUserId: ids.authMulti,
      email: 'new@example.test',
    });
    expect(identity?.user.id).toBe(ids.multi);
    // Already linked: no second audit event.
    const events = await withTenant(db, ids.t1, (tx) => tx.select().from(auditEvent));
    expect(events).toHaveLength(1);
  });

  it('never re-links an email that belongs to another auth account', async () => {
    expect(
      await resolveIdentity(db, { authUserId: ids.authOther, email: 'linked@example.test' }),
    ).toBeNull();
    expect(
      await resolveIdentity(db, { authUserId: ids.authOther, email: 'multi@example.test' }),
    ).toBeNull();
  });

  it('refuses archived and unknown users', async () => {
    expect(
      await resolveIdentity(db, { authUserId: ids.authOther, email: 'gone@example.test' }),
    ).toBeNull();
    expect(await resolveIdentity(db, { authUserId: ids.authOther, email: null })).toBeNull();
  });
});
