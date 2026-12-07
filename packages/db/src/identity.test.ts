/** Integration tests for identity resolution (see test-db.ts for requirements). */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isProvisionedEmail, resolveIdentity } from './identity';
import { appUser, membership, tenant } from './schema';
import { withSystem } from './tenant';
import { createTestDb, testDatabaseUrl } from './test-db';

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

  it('finds the user by auth id afterwards, even if the email changed', async () => {
    const identity = await resolveIdentity(db, {
      authUserId: ids.authMulti,
      email: 'new@example.test',
    });
    expect(identity?.user.id).toBe(ids.multi);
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
