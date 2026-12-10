/** Integration tests for the license inventory (S4.1, ADR 0023). */
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  archiveLicenseType,
  CompanyError,
  createLicenseType,
  listLicenseTypes,
  renameLicenseType,
} from '../company/service';
import {
  completeUpload,
  getDocument,
  prepareUpload,
  updateDocumentDetails,
  UploadError,
} from '../documents/service';
import { MemoryStorage } from '../documents/storage';
import { listLicenses, parseLicenseFilters } from './service';

const { appUser, legalEntity, membership, tenant } = schema;
const PDF = 'application/pdf';
const text = { title: (t: string) => `Renew: ${t}`, evidence: 'The renewed license.' };
const TODAY = '2027-03-01';

describe.skipIf(!testDatabaseUrl)('license inventory', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const storage = new MemoryStorage();
  const ids = {
    tA: '01970000-0000-7000-8000-00000000e50a',
    tB: '01970000-0000-7000-8000-00000000e50b',
    entA: '01970000-0000-7000-8000-00000000e5ea',
    entA2: '01970000-0000-7000-8000-00000000e5eb',
    admin: '01970000-0000-7000-8000-00000000e5a1',
    pic: '01970000-0000-7000-8000-00000000e5a2',
    adminB: '01970000-0000-7000-8000-00000000e5b1',
  };
  const admin = { tenantId: ids.tA, userId: ids.admin };
  const adminB = { tenantId: ids.tB, userId: ids.adminB };
  let business: string;
  let branch: string;

  async function upload(
    actor: typeof admin,
    name: string,
    extra: Partial<Parameters<typeof completeUpload>[3]> = {},
  ) {
    const bytes = new TextEncoder().encode(`%PDF-1.7\n${name}`);
    const { path } = await prepareUpload(storage, actor, {
      fileName: `${name}.pdf`,
      size: bytes.byteLength,
      mimeType: PDF,
    });
    storage.objects.set(path, bytes);
    return completeUpload(
      db,
      storage,
      actor,
      { key: path, fileName: `${name}.pdf`, mimeType: PDF, kind: 'license', title: name, ...extra },
      text,
    );
  }
  const list = (q: Record<string, string> = {}, tenantId = ids.tA) =>
    listLicenses(db, tenantId, parseLicenseFilters(q), TODAY);

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Lic A', slug: 'lic-a' },
        { id: ids.tB, name: 'Lic B', slug: 'lic-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'lic-admin@example.test', fullName: 'Lic Admin' },
        { id: ids.pic, email: 'lic-pic@example.test', fullName: 'Lic Pic' },
        { id: ids.adminB, email: 'lic-b@example.test', fullName: 'Lic B' },
      ]);
      await tx.insert(legalEntity).values([
        { id: ids.entA, tenantId: ids.tA, name: 'PT Example Finance', sector: 'multifinance' },
        { id: ids.entA2, tenantId: ids.tA, name: 'PT Example Ventures', sector: 'multifinance' },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tA, userId: ids.pic, role: 'pic' },
        { tenantId: ids.tB, userId: ids.adminB, role: 'admin' },
      ]);
    });
  });

  afterAll(async () => {
    await client.end();
  });

  it('keeps license types per company, unique while active', async () => {
    business = (await createLicenseType(db, admin, { name: 'Business license (placeholder)' })).id;
    branch = (await createLicenseType(db, admin, { name: 'Branch permit (placeholder)' })).id;
    await expect(
      createLicenseType(db, admin, { name: 'business LICENSE (placeholder)' }),
    ).rejects.toThrow(CompanyError);
    await renameLicenseType(db, admin, branch, { name: 'Branch office permit (placeholder)' });
    // Another company has its own list, and cannot touch this one.
    await createLicenseType(db, adminB, { name: 'Business license (placeholder)' });
    await expect(archiveLicenseType(db, adminB, branch)).rejects.toThrow(CompanyError);
    expect((await listLicenseTypes(db, ids.tA)).map((t) => t.name)).toEqual([
      'Branch office permit (placeholder)',
      'Business license (placeholder)',
    ]);
  });

  it('saves license details on license documents only', async () => {
    const r = await upload(admin, 'Business license', {
      licenseTypeId: business,
      licenseScope: 'Multifinance business (placeholder)',
      reference: 'KEP-000/PLACEHOLDER',
      legalEntityId: ids.entA,
      expiresOn: '2027-04-15',
      renewal: {
        plan: 'renew',
        picUserId: ids.pic,
        leadDays: 30,
        businessDayRule: 'keep',
        riskRating: 'high',
      },
    });
    const doc = await getDocument(db, ids.tA, r.id);
    expect(doc).toMatchObject({
      licenseTypeName: 'Business license (placeholder)',
      licenseScope: 'Multifinance business (placeholder)',
    });
    // A contract never keeps license fields.
    const c = await upload(admin, 'A contract', {
      kind: 'contract',
      licenseTypeId: business,
      licenseScope: 'ignored',
    });
    expect(await getDocument(db, ids.tA, c.id)).toMatchObject({
      licenseTypeId: null,
      licenseScope: null,
    });
    // Another company's type is refused.
    const [typeB] = await listLicenseTypes(db, ids.tB);
    await expect(upload(admin, 'Bad type', { licenseTypeId: typeB!.id })).rejects.toThrow(
      UploadError,
    );
  });

  it('lists the newest version of each license with its renewal', async () => {
    await upload(admin, 'Branch permit Surabaya', {
      licenseTypeId: branch,
      legalEntityId: ids.entA2,
      expiresOn: '2027-02-01',
      renewal: { plan: 'not_renewed', reason: 'Branch closing (placeholder)' },
    });
    const old = await upload(admin, 'Branch permit Medan v1', {
      licenseTypeId: branch,
      expiresOn: '2027-02-15',
      renewal: { plan: 'not_renewed', reason: 'Replaced' },
    });
    const next = await upload(admin, 'Branch permit Medan v2', {
      licenseTypeId: branch,
      // The renewal obligation needs an entity when the company has several.
      legalEntityId: ids.entA2,
      effectiveOn: '2027-02-15',
      expiresOn: '2030-02-15',
      renewal: {
        plan: 'renew',
        picUserId: ids.pic,
        leadDays: 90,
        businessDayRule: 'keep',
        riskRating: 'medium',
      },
      previousVersionId: old.id,
    });
    await upload(admin, 'Permit without expiry', { licenseTypeId: branch });

    const rows = await list();
    expect(rows.map((r) => r.title)).toEqual([
      'Branch permit Surabaya',
      'Business license',
      'Branch permit Medan v2',
      'Permit without expiry',
    ]);
    const byTitle = new Map(rows.map((r) => [r.title, r]));
    expect(byTitle.get('Branch permit Surabaya')).toMatchObject({
      status: 'expired',
      legalEntityName: 'PT Example Ventures',
      renewal: { state: 'not_renewed', reason: 'Branch closing (placeholder)' },
    });
    expect(byTitle.get('Business license')).toMatchObject({
      status: 'current',
      reference: 'KEP-000/PLACEHOLDER',
      renewal: { state: 'tracked', picName: 'Lic Pic', dueOn: '2027-03-16' },
    });
    expect(byTitle.get('Branch permit Medan v2')).toMatchObject({ versionNo: 2, id: next.id });
    expect(byTitle.get('Permit without expiry')!.renewal).toEqual({ state: 'none' });
  });

  it('filters by entity, type, status, expiry window, renewal and words', async () => {
    const titles = async (q: Record<string, string>) => (await list(q)).map((r) => r.title);
    expect(await titles({ entity: ids.entA })).toEqual(['Business license']);
    expect(await titles({ type: business })).toEqual(['Business license']);
    expect(await titles({ status: 'expired' })).toEqual(['Branch permit Surabaya']);
    expect(await titles({ within: '60' })).toEqual(['Business license']);
    expect(await titles({ within: '7' })).toHaveLength(4); // not an offered window: ignored
    expect(await titles({ renewal: 'not_renewed' })).toEqual(['Branch permit Surabaya']);
    expect(await titles({ q: 'multifinance' })).toEqual(['Business license']);
    expect(await titles({ q: 'KEP-000' })).toEqual(['Business license']);
  });

  it('clears license fields when a license becomes another document type', async () => {
    const [row] = await list({ q: 'without expiry' });
    await updateDocumentDetails(db, admin, row!.id, {
      kind: 'other',
      title: row!.title,
      licenseTypeId: branch,
    });
    expect(await getDocument(db, ids.tA, row!.id)).toMatchObject({
      kind: 'other',
      licenseTypeId: null,
    });
  });

  it('keeps companies apart', async () => {
    expect(await list({}, ids.tB)).toEqual([]);
  });

  it('keeps the audit chain intact', async () => {
    const result = await withSystem(db, (tx) => verifyAuditChain(tx, ids.tA));
    expect(result.ok).toBe(true);
  });
});
