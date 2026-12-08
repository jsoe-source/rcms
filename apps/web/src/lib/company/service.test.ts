/** Integration tests for company admin (see packages/db/src/test-db.ts for requirements). */
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createObligation } from '../obligations/service';
import {
  archiveDepartment,
  archiveLegalEntity,
  createLegalEntity,
  getCompanyProfile,
  listAllLegalEntities,
  renameCompany,
  updateLegalEntity,
  CompanyError,
  createDepartment,
  inviteMember,
  listDepartments,
  listMembers,
  removeMember,
  renameDepartment,
  updateMember,
} from './service';

const { appUser, auditEvent, legalEntity, membership, tenant } = schema;

const failure = (p: Promise<unknown>) =>
  p.then(
    () => [],
    (e: unknown) => (e instanceof CompanyError ? e.problems : [String(e)]),
  );

describe.skipIf(!testDatabaseUrl)('company admin', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-00000000d00a',
    tB: '01970000-0000-7000-8000-00000000d00b',
    entA: '01970000-0000-7000-8000-00000000d0ea',
    entA2: '01970000-0000-7000-8000-00000000d0e2',
    entB: '01970000-0000-7000-8000-00000000d0eb',
    admin: '01970000-0000-7000-8000-00000000d0a1',
    outsider: '01970000-0000-7000-8000-00000000d0b1',
  };
  const actor = { tenantId: ids.tA, userId: ids.admin };
  const outsider = { tenantId: ids.tB, userId: ids.outsider };

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Co A', slug: 'co-a' },
        { id: ids.tB, name: 'Co B', slug: 'co-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'ca@example.test', fullName: 'Admin A' },
        { id: ids.outsider, email: 'cb@example.test', fullName: 'Admin B' },
      ]);
      await tx.insert(legalEntity).values([
        { id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'securities' },
        { id: ids.entB, tenantId: ids.tB, name: 'Entity B', sector: 'insurance' },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tB, userId: ids.outsider, role: 'admin' },
      ]);
    });
  });

  afterAll(async () => {
    await client.end();
  });

  let financeId: string;

  it('creates departments under the only legal entity and audits them', async () => {
    const d = await createDepartment(db, actor, { name: '  Finance ' });
    financeId = d.id;
    expect(d).toMatchObject({ name: 'Finance', legalEntityId: ids.entA, tenantId: ids.tA });
    expect(await failure(createDepartment(db, actor, { name: 'Finance' }))).toEqual(['duplicate']);
    expect(await failure(createDepartment(db, actor, { name: '' }))).toEqual(['invalid']);
    const [event] = await withTenant(db, ids.tA, (tx) =>
      tx.select().from(auditEvent).where(eq(auditEvent.entityId, d.id)),
    );
    expect(event).toMatchObject({ action: 'department.created', actorUserId: ids.admin });
  });

  it('asks for a legal entity once a company has several', async () => {
    await withSystem(db, (tx) =>
      tx
        .insert(legalEntity)
        .values({ id: ids.entA2, tenantId: ids.tA, name: 'Entity A2', sector: 'securities' }),
    );
    expect(await failure(createDepartment(db, actor, { name: 'Legal' }))).toEqual([
      'entity_required',
    ]);
    // Another company's entity is not accepted.
    expect(
      await failure(createDepartment(db, actor, { name: 'Legal', legalEntityId: ids.entB })),
    ).toEqual(['entity_required']);
    const legal = await createDepartment(db, actor, { name: 'Legal', legalEntityId: ids.entA2 });
    expect(legal.legalEntityId).toBe(ids.entA2);
  });

  it('renames and archives departments; another company cannot', async () => {
    const hr = await createDepartment(db, actor, { name: 'HR', legalEntityId: ids.entA });
    await renameDepartment(db, actor, hr.id, 'People & Culture');
    expect(await failure(renameDepartment(db, actor, hr.id, 'Finance'))).toEqual(['duplicate']);
    expect(await failure(renameDepartment(db, outsider, hr.id, 'Mine'))).toEqual(['not_found']);
    expect(await failure(archiveDepartment(db, outsider, hr.id))).toEqual(['not_found']);
    await archiveDepartment(db, actor, hr.id);
    const list = await listDepartments(db, ids.tA);
    expect(list.find((d) => d.id === hr.id)).toMatchObject({ name: 'People & Culture' });
    expect(list.find((d) => d.id === hr.id)?.archivedAt).not.toBeNull();
    expect(await failure(renameDepartment(db, actor, hr.id, 'Again'))).toEqual(['not_found']);
    expect(await listDepartments(db, ids.tB)).toEqual([]);
  });

  let picMembershipId: string;
  let picUserId: string;

  it('invites new people and people from another company', async () => {
    const m = await inviteMember(db, actor, {
      email: 'New.Person@Example.test',
      fullName: 'New Person',
      role: 'pic',
      departmentId: financeId,
    });
    picMembershipId = m.id;
    picUserId = m.userId;
    const members = await listMembers(db, ids.tA);
    expect(members.find((x) => x.id === m.id)).toMatchObject({
      email: 'new.person@example.test',
      fullName: 'New Person',
      role: 'pic',
      departmentName: 'Finance',
      signedIn: false,
    });
    expect(
      await failure(
        inviteMember(db, actor, {
          email: 'new.person@example.test',
          fullName: 'X',
          role: 'viewer',
        }),
      ),
    ).toEqual(['already_member']);

    // Admin B already uses RCMS for company B: same account, name unchanged.
    const shared = await inviteMember(db, actor, {
      email: 'cb@example.test',
      fullName: 'Renamed By A',
      role: 'auditor',
    });
    expect(shared.userId).toBe(ids.outsider);
    const [b] = await withSystem(db, (tx) =>
      tx.select().from(appUser).where(eq(appUser.id, ids.outsider)),
    );
    expect(b?.fullName).toBe('Admin B');
    // Company B still sees only its own members.
    expect((await listMembers(db, ids.tB)).map((x) => x.userId)).toEqual([ids.outsider]);

    expect(
      await failure(inviteMember(db, actor, { email: 'not-an-email', fullName: 'X', role: 'pic' })),
    ).toEqual(['invalid']);
    expect(
      await failure(
        inviteMember(db, actor, { email: 'z@example.test', fullName: 'Z', role: 'superuser' }),
      ),
    ).toEqual(['invalid']);
  });

  it('changes roles and departments, and keeps at least one admin', async () => {
    const updated = await updateMember(db, actor, picMembershipId, {
      role: 'compliance',
      departmentId: '',
    });
    expect(updated).toMatchObject({ role: 'compliance', departmentId: null });
    const [own] = (await listMembers(db, ids.tA)).filter((x) => x.userId === ids.admin);
    expect(await failure(updateMember(db, actor, own!.id, { role: 'viewer' }))).toEqual([
      'last_admin',
    ]);
    expect(await failure(removeMember(db, actor, own!.id))).toEqual(['last_admin']);
    // With a second admin, the first can step down.
    await updateMember(db, actor, picMembershipId, { role: 'admin' });
    await updateMember(db, actor, own!.id, { role: 'compliance' });
    await updateMember(db, actor, own!.id, { role: 'admin' });
    await updateMember(db, actor, picMembershipId, { role: 'pic', departmentId: financeId });
  });

  it('will not remove a PIC or archive a department still in use', async () => {
    await createObligation(db, actor, {
      title: 'Report (placeholder)',
      frequency: 'monthly',
      riskRating: 'low',
      legalEntityId: ids.entA,
      departmentId: financeId,
      picUserId,
    });
    expect(await failure(removeMember(db, actor, picMembershipId))).toEqual(['is_pic']);
    expect(await failure(archiveDepartment(db, actor, financeId))).toEqual(['in_use']);
  });

  it('removes access by archiving, and can restore it', async () => {
    const viewer = await inviteMember(db, actor, {
      email: 'viewer@example.test',
      fullName: 'Viewer',
      role: 'viewer',
    });
    await removeMember(db, actor, viewer.id);
    expect((await listMembers(db, ids.tA)).some((x) => x.id === viewer.id)).toBe(false);
    const back = await inviteMember(db, actor, {
      email: 'viewer@example.test',
      fullName: 'Viewer',
      role: 'pic',
    });
    expect(back.id).toBe(viewer.id);
    expect(back.role).toBe('pic');
  });

  it('refuses the user lookup outside a company context', async () => {
    await expect(
      client`select rcms.ensure_app_user(gen_random_uuid(), 'x@example.test', 'X')`,
    ).rejects.toThrow(/tenant context/);
  });

  it('renames the company and manages legal entities', async () => {
    await renameCompany(db, actor, '  Co A Renamed ');
    expect((await getCompanyProfile(db, ids.tA))?.name).toBe('Co A Renamed');
    expect((await getCompanyProfile(db, ids.tB))?.name).toBe('Co B');
    expect(await failure(renameCompany(db, actor, ''))).toEqual(['invalid']);

    const e = await createLegalEntity(db, actor, {
      name: 'PT Anak Usaha',
      sector: 'multifinance',
      regulators: ' ojk, OJK , bi',
    });
    expect(e).toMatchObject({ regulators: ['OJK', 'BI'], sector: 'multifinance' });
    expect(
      await failure(createLegalEntity(db, actor, { name: 'X', sector: 'casino', regulators: '' })),
    ).toEqual(['invalid']);
    await updateLegalEntity(db, actor, e.id, {
      name: 'PT Anak Usaha Baru',
      sector: 'multifinance',
      regulators: 'OJK',
    });
    expect(
      await failure(updateLegalEntity(db, outsider, e.id, { name: 'x', sector: 'other' })),
    ).toEqual(['not_found']);
    await archiveLegalEntity(db, actor, e.id);
    // Entity A has departments and obligations, so it stays.
    expect(await failure(archiveLegalEntity(db, actor, ids.entA))).toEqual(['in_use']);
    const all = await listAllLegalEntities(db, ids.tA);
    expect(all.find((x) => x.id === e.id)?.archivedAt).not.toBeNull();
    // Company B has a single entity, which cannot be archived.
    expect(await failure(archiveLegalEntity(db, outsider, ids.entB))).toEqual(['last_entity']);
  });

  it('keeps the audit chain intact', async () => {
    await withTenant(db, ids.tA, async (tx) => {
      expect((await verifyAuditChain(tx, ids.tA)).ok).toBe(true);
    });
  });
});
