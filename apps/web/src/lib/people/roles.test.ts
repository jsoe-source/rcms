/** Integration tests for licensed roles and assignments (S4.3, ADR 0026). */
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  archiveLicensedRole,
  assignRole,
  createLicensedRole,
  endRoleAssignment,
  listLicensedRoles,
  listPersonAssignments,
  peopleAtRisk,
  RoleError,
  updateLicensedRole,
} from './roles';

const {
  appUser,
  auditEvent,
  certificationType,
  legalEntity,
  membership,
  person,
  staffLicense,
  tenant,
} = schema;
const TODAY = '2027-03-01';

describe.skipIf(!testDatabaseUrl)('licensed roles', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-00000000e70a',
    tB: '01970000-0000-7000-8000-00000000e70b',
    entA: '01970000-0000-7000-8000-00000000e7ea',
    admin: '01970000-0000-7000-8000-00000000e7a1',
    adminB: '01970000-0000-7000-8000-00000000e7b1',
    rep: '01970000-0000-7000-8000-00000000e7c1',
    risk: '01970000-0000-7000-8000-00000000e7c2',
    ani: '01970000-0000-7000-8000-00000000e7f1',
    budi: '01970000-0000-7000-8000-00000000e7f2',
  };
  const admin = { tenantId: ids.tA, userId: ids.admin };
  const adminB = { tenantId: ids.tB, userId: ids.adminB };
  let director: string;
  let branch: string;

  const problem = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      if (e instanceof RoleError) return e.problem;
      throw e;
    }
    return 'ok';
  };

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Roles A', slug: 'roles-a' },
        { id: ids.tB, name: 'Roles B', slug: 'roles-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'lr-admin@example.test', fullName: 'Roles Admin' },
        { id: ids.adminB, email: 'lr-b@example.test', fullName: 'Roles B' },
      ]);
      await tx
        .insert(legalEntity)
        .values({ id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' });
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tB, userId: ids.adminB, role: 'admin' },
      ]);
      await tx.insert(certificationType).values([
        { id: ids.rep, tenantId: ids.tA, name: 'Representative license (placeholder)' },
        { id: ids.risk, tenantId: ids.tA, name: 'Risk certificate (placeholder)' },
      ]);
      await tx.insert(person).values([
        { id: ids.ani, tenantId: ids.tA, fullName: 'Ani' },
        { id: ids.budi, tenantId: ids.tA, fullName: 'Budi' },
      ]);
      await tx.insert(staffLicense).values([
        // Ani: both, the risk certificate expiring in April.
        { tenantId: ids.tA, personId: ids.ani, certificationTypeId: ids.rep, expiresOn: null },
        {
          tenantId: ids.tA,
          personId: ids.ani,
          certificationTypeId: ids.risk,
          expiresOn: '2027-04-15',
        },
        // Budi: an expired representative license only.
        {
          tenantId: ids.tA,
          personId: ids.budi,
          certificationTypeId: ids.rep,
          expiresOn: '2027-01-31',
        },
      ]);
    });
  });

  afterAll(async () => {
    await client.end();
  });

  it('keeps licensed roles per company, each with the types it requires', async () => {
    director = (
      await createLicensedRole(db, admin, {
        name: 'Compliance director (placeholder)',
        legalEntityId: ids.entA,
        requiredTypeIds: [ids.rep, ids.risk],
      })
    ).id;
    branch = (
      await createLicensedRole(db, admin, {
        name: 'Branch representative (placeholder)',
        requiredTypeIds: [ids.rep],
      })
    ).id;
    expect(
      await problem(createLicensedRole(db, admin, { name: 'compliance DIRECTOR (placeholder)' })),
    ).toBe('duplicate');
    // A certification type from another company is not usable.
    expect(
      await problem(createLicensedRole(db, adminB, { name: 'Copy', requiredTypeIds: [ids.rep] })),
    ).toBe('type');
    await updateLicensedRole(db, admin, branch, {
      name: 'Branch representative (placeholder)',
      requiredTypeIds: [ids.risk],
    });
    await updateLicensedRole(db, admin, branch, {
      name: 'Branch representative (placeholder)',
      requiredTypeIds: [ids.rep],
    });
    const roles = await listLicensedRoles(db, ids.tA);
    expect(roles.map((r) => [r.name, r.required.map((q) => q.name), r.legalEntityName])).toEqual([
      ['Branch representative (placeholder)', ['Representative license (placeholder)'], null],
      [
        'Compliance director (placeholder)',
        ['Representative license (placeholder)', 'Risk certificate (placeholder)'],
        'Entity A',
      ],
    ]);
    expect(await listLicensedRoles(db, ids.tB)).toEqual([]);
  });

  it('assigns a licensed person straight away', async () => {
    await assignRole(db, admin, ids.ani, { roleId: director, startsOn: '2027-01-01' }, TODAY);
    expect(
      await problem(
        assignRole(db, admin, ids.ani, { roleId: director, startsOn: '2027-02-01' }, TODAY),
      ),
    ).toBe('duplicate');
    const [a] = await listPersonAssignments(db, ids.tA, ids.ani, TODAY);
    expect(a).toMatchObject({ roleName: 'Compliance director (placeholder)', missing: [] });
  });

  it('warns about a missing license, then assigns on confirmation with a reason', async () => {
    let caught: RoleError | null = null;
    try {
      await assignRole(db, admin, ids.budi, { roleId: branch, startsOn: TODAY }, TODAY);
    } catch (e) {
      caught = e as RoleError;
    }
    expect(caught?.problem).toBe('unlicensed');
    expect(caught?.missing).toEqual(['Representative license (placeholder)']);
    expect(
      await problem(
        assignRole(
          db,
          admin,
          ids.budi,
          { roleId: branch, startsOn: TODAY, confirmUnlicensed: 'on' },
          TODAY,
        ),
      ),
    ).toBe('reason');
    const row = await assignRole(
      db,
      admin,
      ids.budi,
      {
        roleId: branch,
        startsOn: TODAY,
        confirmUnlicensed: 'on',
        reason: 'Acting while the renewal is processed (placeholder)',
      },
      TODAY,
    );
    expect(row.unlicensedReason).toBe('Acting while the renewal is processed (placeholder)');
    const [audit] = await withSystem(db, (tx) =>
      tx
        .select()
        .from(auditEvent)
        .where(and(eq(auditEvent.entityType, 'role_assignment'), eq(auditEvent.entityId, row.id))),
    );
    expect(audit!.after).toMatchObject({ licensed: false, missingTypeIds: [ids.rep] });
  });

  it('lists people at risk: unlicensed, expiring within the window, and vacant roles', async () => {
    const vacant = (
      await createLicensedRole(db, admin, { name: 'Actuary (placeholder)', requiredTypeIds: [] })
    ).id;
    const risk30 = await peopleAtRisk(db, ids.tA, TODAY, 30);
    expect(risk30.unlicensed.map((a) => [a.personName, a.missing])).toEqual([
      ['Budi', ['Representative license (placeholder)']],
    ]);
    expect(risk30.expiring).toEqual([]);
    expect(risk30.vacant.map((r) => r.name)).toEqual(['Actuary (placeholder)']);
    const risk60 = await peopleAtRisk(db, ids.tA, TODAY, 60);
    expect(risk60.expiring.map((a) => [a.personName, a.expiring])).toEqual([
      ['Ani', [{ typeName: 'Risk certificate (placeholder)', expiresOn: '2027-04-15' }]],
    ]);
    expect((await peopleAtRisk(db, ids.tB, TODAY, 60)).unlicensed).toEqual([]);
    await archiveLicensedRole(db, admin, vacant);
  });

  it('ends assignments, and archives a role only when nobody holds it', async () => {
    expect(await problem(archiveLicensedRole(db, admin, branch))).toBe('in_use');
    const [a] = await listPersonAssignments(db, ids.tA, ids.budi, TODAY);
    expect(await problem(endRoleAssignment(db, admin, a!.id, '2027-02-01'))).toBe('dates');
    expect(await problem(endRoleAssignment(db, adminB, a!.id, '2027-03-31'))).toBe('not_found');
    await endRoleAssignment(db, admin, a!.id, '2027-03-31');
    await archiveLicensedRole(db, admin, branch);
    const risk = await peopleAtRisk(db, ids.tA, TODAY, 30);
    expect(risk.unlicensed).toEqual([]);
    const [ended] = await listPersonAssignments(db, ids.tA, ids.budi, TODAY);
    expect(ended!.endsOn).toBe('2027-03-31');
  });

  it('keeps the audit chain intact', async () => {
    const result = await withSystem(db, (tx) => verifyAuditChain(tx, ids.tA));
    expect(result.ok).toBe(true);
  });
});
