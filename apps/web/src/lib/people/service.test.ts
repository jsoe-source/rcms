/** Integration tests for licensed people (S4.2, ADR 0024) and their renewals (ADR 0025). */
import { verifyAuditChain } from '@rcms/audit';
import { eq } from 'drizzle-orm';
import { schema, withSystem } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  archiveCertificationType,
  CompanyError,
  createCertificationType,
  listCertificationTypes,
  updateCertificationType,
} from '../company/service';
import { RenewalError } from '../documents/renewal';
import { prepareUpload } from '../documents/service';
import { MemoryStorage } from '../documents/storage';
import {
  addStaffLicense,
  archivePerson,
  archiveStaffLicense,
  createPerson,
  getPerson,
  listPeople,
  parsePeopleFilters,
  PeopleError,
  staffLicenseDownloadUrl,
  updatePerson,
} from './service';
import { saveStaffRenewal } from './renewal';

const {
  appUser,
  department,
  legalEntity,
  membership,
  obligation,
  occurrence,
  staffLicense,
  tenant,
} = schema;
const PDF = 'application/pdf';
const TODAY = '2027-03-01';
const clock = { today: TODAY };
const text = {
  title: (person: string, type: string) => `Renew ${type}: ${person}`,
  evidence: 'The renewed license.',
};

describe.skipIf(!testDatabaseUrl)('licensed people', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const storage = new MemoryStorage();
  const ids = {
    tA: '01970000-0000-7000-8000-00000000e60a',
    tB: '01970000-0000-7000-8000-00000000e60b',
    entA: '01970000-0000-7000-8000-00000000e6ea',
    deptA: '01970000-0000-7000-8000-00000000e6d1',
    admin: '01970000-0000-7000-8000-00000000e6a1',
    member: '01970000-0000-7000-8000-00000000e6a2',
    adminB: '01970000-0000-7000-8000-00000000e6b1',
  };
  const admin = { tenantId: ids.tA, userId: ids.admin };
  const adminB = { tenantId: ids.tB, userId: ids.adminB };
  let rep: string;
  let risk: string;
  let ani: string;
  let budi: string;

  const problem = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      if (e instanceof PeopleError) return e.problem;
      if (e instanceof CompanyError) return e.problems[0];
      if (e instanceof RenewalError) return e.problems[0];
      throw e;
    }
    return 'ok';
  };
  const list = (q: Record<string, string> = {}, tenantId = ids.tA) =>
    listPeople(db, tenantId, parsePeopleFilters(q), TODAY);

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'People A', slug: 'people-a' },
        { id: ids.tB, name: 'People B', slug: 'people-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'pp-admin@example.test', fullName: 'People Admin' },
        { id: ids.member, email: 'pp-member@example.test', fullName: 'Ani Member' },
        { id: ids.adminB, email: 'pp-b@example.test', fullName: 'People B' },
      ]);
      await tx
        .insert(legalEntity)
        .values({ id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' });
      await tx
        .insert(department)
        .values({ id: ids.deptA, tenantId: ids.tA, legalEntityId: ids.entA, name: 'Sales' });
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tA, userId: ids.member, role: 'viewer' },
        { tenantId: ids.tB, userId: ids.adminB, role: 'admin' },
      ]);
    });
  });

  afterAll(async () => {
    await client.end();
  });

  it('keeps certification types per company, with optional renewal defaults', async () => {
    rep = (
      await createCertificationType(db, admin, {
        name: 'Representative license (placeholder)',
        renewalLeadDays: '60',
        renewalBusinessDayRule: 'keep',
      })
    ).id;
    expect(
      await problem(createCertificationType(db, admin, { name: 'Bad', renewalLeadDays: '-1' })),
    ).toBe('invalid');
    risk = (await createCertificationType(db, admin, { name: 'Risk certificate (placeholder)' }))
      .id;
    expect(
      await problem(createCertificationType(db, admin, { name: 'risk CERTIFICATE (placeholder)' })),
    ).toBe('duplicate');
    expect(await problem(createCertificationType(db, admin, { name: '' }))).toBe('invalid');
    await updateCertificationType(db, admin, risk, { name: 'Risk certificate (placeholder)' });
    expect(await problem(archiveCertificationType(db, adminB, rep))).toBe('not_found');
    const types = await listCertificationTypes(db, ids.tA);
    expect(types.map((c) => [c.name, c.renewalLeadDays, c.renewalBusinessDayRule])).toEqual([
      ['Representative license (placeholder)', 60, 'keep'],
      ['Risk certificate (placeholder)', null, null],
    ]);
  });

  it('records people without a login, or linked to a member', async () => {
    ani = (
      await createPerson(db, admin, {
        fullName: 'Ani',
        employeeNo: 'E-001',
        position: 'Marketing agent',
        departmentId: ids.deptA,
        userId: ids.member,
      })
    ).id;
    budi = (await createPerson(db, admin, { fullName: 'Budi', employeeNo: 'E-002' })).id;
    expect(await problem(createPerson(db, admin, { fullName: 'Copy', employeeNo: 'e-001' }))).toBe(
      'duplicate',
    );
    expect(await problem(createPerson(db, admin, { fullName: 'Ani 2', userId: ids.member }))).toBe(
      'duplicate',
    );
    // A user from another company cannot be linked.
    expect(await problem(createPerson(db, admin, { fullName: 'X', userId: ids.adminB }))).toBe(
      'user',
    );
    await updatePerson(db, admin, budi, { fullName: 'Budi Santoso', employeeNo: 'E-002' });
    expect(await getPerson(db, ids.tA, ani, TODAY)).toMatchObject({
      userName: 'Ani Member',
      departmentName: 'Sales',
    });
  });

  it('adds staff licenses with an optional copy, and shows expiry', async () => {
    const bytes = new TextEncoder().encode('%PDF-1.7\nlicense');
    const { path } = await prepareUpload(storage, admin, {
      fileName: 'license.pdf',
      size: bytes.byteLength,
      mimeType: PDF,
    });
    storage.objects.set(path, bytes);
    // A license with an expiry date needs a renewal decision, checked before the file.
    expect(
      await problem(
        addStaffLicense(
          db,
          storage,
          admin,
          ani,
          { certificationTypeId: rep, expiresOn: '2027-12-31' },
          text,
          clock,
        ),
      ),
    ).toBe('decision');
    const withCopy = await addStaffLicense(
      db,
      storage,
      admin,
      ani,
      {
        certificationTypeId: rep,
        licenseNumber: 'REP-000 (placeholder)',
        issuedOn: '2025-01-01',
        expiresOn: '2027-12-31',
        file: { key: path, fileName: 'license.pdf', mimeType: PDF },
        renewal: {
          plan: 'renew',
          picUserId: ids.admin,
          leadDays: '60',
          businessDayRule: 'keep',
          riskRating: 'high',
        },
      },
      text,
      clock,
    );
    expect(withCopy.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await staffLicenseDownloadUrl(db, storage, ids.tA, withCopy.id)).toMatch(/^memory:/);
    expect(await staffLicenseDownloadUrl(db, storage, ids.tB, withCopy.id)).toBeNull();
    await addStaffLicense(
      db,
      storage,
      admin,
      budi,
      {
        certificationTypeId: risk,
        expiresOn: '2027-02-01',
        renewal: { plan: 'not_renewed', reason: 'Role ended (placeholder)' },
      },
      text,
      clock,
    );
    expect(
      await problem(
        addStaffLicense(
          db,
          storage,
          admin,
          budi,
          { certificationTypeId: risk, issuedOn: '2027-02-01', expiresOn: '2026-01-01' },
          text,
          clock,
        ),
      ),
    ).toBe('dates');
    const [typeB] = await listCertificationTypes(db, ids.tB);
    expect(typeB).toBeUndefined();
    const budiPage = await getPerson(db, ids.tA, budi, TODAY);
    expect(budiPage!.licenses.map((l) => l.status)).toEqual(['expired']);
  });

  it('lists people with filters for type, attention and expiry window', async () => {
    const names = async (q: Record<string, string>) => (await list(q)).map((p) => p.fullName);
    expect(await names({})).toEqual(['Ani', 'Budi Santoso']);
    expect(await names({ type: risk })).toEqual(['Budi Santoso']);
    expect(await names({ attention: 'expired' })).toEqual(['Budi Santoso']);
    expect(await names({ within: '90' })).toEqual([]);
    expect(await names({ within: '180' })).toEqual([]);
    expect(await names({ q: 'agent' })).toEqual(['Ani']);
    expect(await names({ department: ids.deptA })).toEqual(['Ani']);
  });

  it('creates a renewal obligation, and completes it when a new license replaces the old', async () => {
    const before = await getPerson(db, ids.tA, ani, TODAY);
    const old = before!.licenses[0]!;
    expect(old.renewal).toMatchObject({
      picName: 'People Admin',
      dueOn: '2027-11-01', // 60 days before 31 December
      status: 'active',
    });
    const oldObligationId = old.renewal!.obligationId;
    const [o] = await withSystem(db, (tx) =>
      tx.select().from(obligation).where(eq(obligation.id, oldObligationId)),
    );
    expect(o).toMatchObject({
      origin: 'staff_license_renewal',
      renewalStaffLicenseId: old.id,
      title: 'Renew Representative license (placeholder): Ani',
      legalEntityId: ids.entA,
    });
    expect((await list({ attention: 'no_renewal' })).map((p) => p.fullName)).toEqual([]);

    // Only a license of the same person and type can be replaced.
    expect(
      await problem(
        addStaffLicense(
          db,
          storage,
          admin,
          ani,
          { certificationTypeId: risk, replacesLicenseId: old.id },
          text,
          clock,
        ),
      ),
    ).toBe('replaces');

    const renewed = await addStaffLicense(
      db,
      storage,
      admin,
      ani,
      {
        certificationTypeId: rep,
        expiresOn: '2029-12-31',
        replacesLicenseId: old.id,
        renewal: {
          plan: 'renew',
          picUserId: ids.admin,
          leadDays: '60',
          businessDayRule: 'keep',
          riskRating: 'high',
        },
      },
      text,
      clock,
    );
    const after = await getPerson(db, ids.tA, ani, TODAY);
    expect(after!.licenses.map((l) => l.id)).toEqual([renewed.id]);
    expect(after!.licenses[0]!.renewal).toMatchObject({ dueOn: '2029-11-01' });
    const [oldRow, oldObligation, oldDeadlines] = await withSystem(db, (tx) =>
      Promise.all([
        tx.select().from(staffLicense).where(eq(staffLicense.id, old.id)),
        tx.select().from(obligation).where(eq(obligation.id, oldObligationId)),
        tx.select().from(occurrence).where(eq(occurrence.obligationId, oldObligationId)),
      ]),
    );
    expect(oldRow[0]!.archivedAt).not.toBeNull();
    expect(oldObligation[0]!.status).toBe('retired');
    expect(oldDeadlines.map((d) => [d.status, d.statusNote])).toEqual([
      ['completed', 'renewed_by_new_license'],
    ]);

    // Changing the decision to "not required" retires the obligation.
    const newObligationId = after!.licenses[0]!.renewal!.obligationId;
    expect(
      await problem(saveStaffRenewal(db, admin, renewed.id, { plan: 'not_renewed' }, text)),
    ).toBe('reason');
    await saveStaffRenewal(
      db,
      admin,
      renewed.id,
      { plan: 'not_renewed', reason: 'Leaving the role (placeholder)' },
      text,
      clock,
    );
    const [retired] = await withSystem(db, (tx) =>
      tx.select().from(obligation).where(eq(obligation.id, newObligationId)),
    );
    expect(retired!.status).toBe('retired');
    const page = await getPerson(db, ids.tA, ani, TODAY);
    expect(page!.licenses[0]).toMatchObject({
      renewalPlan: 'not_renewed',
      noRenewalReason: 'Leaving the role (placeholder)',
      renewal: null,
    });

    // Tracked again, then archiving the license retires its renewal.
    await saveStaffRenewal(
      db,
      admin,
      renewed.id,
      {
        plan: 'renew',
        picUserId: ids.admin,
        leadDays: '30',
        businessDayRule: 'keep',
        riskRating: 'low',
      },
      text,
      clock,
    );
    const tracked = (await getPerson(db, ids.tA, ani, TODAY))!.licenses[0]!.renewal!;
    expect(tracked.dueOn).toBe('2029-12-01');
    await archiveStaffLicense(db, admin, renewed.id);
    const [gone] = await withSystem(db, (tx) =>
      tx.select().from(obligation).where(eq(obligation.id, tracked.obligationId)),
    );
    expect(gone!.status).toBe('retired');
  });

  it('archives licenses and people instead of deleting them', async () => {
    const page = await getPerson(db, ids.tA, budi, TODAY);
    await archiveStaffLicense(db, admin, page!.licenses[0]!.id);
    expect(await problem(archiveStaffLicense(db, admin, page!.licenses[0]!.id))).toBe('not_found');
    await archivePerson(db, admin, budi);
    expect((await list()).map((p) => p.fullName)).toEqual(['Ani']);
    expect(await getPerson(db, ids.tA, budi, TODAY)).toMatchObject({ fullName: 'Budi Santoso' });
    expect(await problem(updatePerson(db, admin, budi, { fullName: 'Late edit' }))).toBe(
      'not_found',
    );
  });

  it('keeps companies apart', async () => {
    expect(await list({}, ids.tB)).toEqual([]);
    expect(await getPerson(db, ids.tB, ani, TODAY)).toBeNull();
    expect(await problem(updatePerson(db, adminB, ani, { fullName: 'Hijack' }))).toBe('not_found');
  });

  it('keeps the audit chain intact', async () => {
    const result = await withSystem(db, (tx) => verifyAuditChain(tx, ids.tA));
    expect(result.ok).toBe(true);
  });
});
