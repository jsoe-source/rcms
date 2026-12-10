/**
 * Licensed people (M7, S4.2, docs/adr/0024): staff records, the licenses and
 * certificates they hold. A person is not necessarily an app user. Every write is audited in the same transaction;
 * nothing is deleted, only archived.
 */
import { recordAudit } from '@rcms/audit';
import {
  addDays,
  type CivilDate,
  renewalProblems,
  staffLicenseStatus,
  type StaffLicenseStatus,
} from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, asc, desc, eq, ilike, inArray, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { checkUploadedFile } from '../documents/service';
import { RenewalError } from '../documents/renewal';
import type { ObjectStorage } from '../documents/storage';
import type { Clock } from '../occurrences/service';
import {
  parseStaffRenewal,
  replaceStaffLicenseInTx,
  retireStaffRenewalInTx,
  type StaffRenewalText,
  staffRenewalsInTx,
  syncStaffRenewalInTx,
} from './renewal';

const {
  appUser,
  certificationType,
  department,
  issuer,
  legalEntity,
  membership,
  person,
  staffLicense,
} = schema;

export interface Actor {
  tenantId: string;
  userId: string;
}

export type PeopleProblem =
  | 'invalid' // missing or malformed fields
  | 'not_found' // not in this company, or archived
  | 'duplicate' // staff number or app user already on another active record
  | 'dates' // expiry before issue date
  | 'type' // choose an active certification type
  | 'replaces' // the replaced license must be an active one of the same person and type
  | 'user'; // the app user is not a member of this company

export class PeopleError extends Error {
  constructor(readonly problem: PeopleProblem) {
    super(`People rejected: ${problem}`);
    this.name = 'PeopleError';
  }
}

const pgCode = (e: unknown) =>
  (e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
const isId = (v: string) => z.uuid().safeParse(v).success;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optionalId = z
  .union([z.uuid(), z.literal('')])
  .optional()
  .nullable()
  .transform((v) => v || null);
const optionalDate = z
  .union([z.iso.date(), z.literal('')])
  .optional()
  .nullable()
  .transform((v) => v || null);

function parse<T extends z.ZodType>(s: T, input: unknown): z.output<T> {
  const r = s.safeParse(input);
  if (!r.success) throw new PeopleError('invalid');
  return r.data;
}

// ---------------------------------------------------------------- people

export const personInput = z.object({
  fullName: z.string().trim().min(1).max(200),
  employeeNo: optionalText(50),
  position: optionalText(200),
  legalEntityId: optionalId,
  departmentId: optionalId,
  userId: optionalId,
});

const PERSON_FIELDS = [
  'fullName',
  'employeeNo',
  'position',
  'legalEntityId',
  'departmentId',
  'userId',
] as const;

/** Entity, department and app user must be active in this company. */
async function assertPersonLinks(
  tx: Tx,
  data: z.output<typeof personInput>,
  current?: typeof person.$inferSelect,
) {
  if (data.legalEntityId && data.legalEntityId !== current?.legalEntityId) {
    const [e] = await tx
      .select({ id: legalEntity.id })
      .from(legalEntity)
      .where(and(eq(legalEntity.id, data.legalEntityId), isNull(legalEntity.archivedAt)));
    if (!e) throw new PeopleError('invalid');
  }
  if (data.departmentId && data.departmentId !== current?.departmentId) {
    const [d] = await tx
      .select({ id: department.id })
      .from(department)
      .where(and(eq(department.id, data.departmentId), isNull(department.archivedAt)));
    if (!d) throw new PeopleError('invalid');
  }
  if (data.userId && data.userId !== current?.userId) {
    const [m] = await tx
      .select({ id: membership.id })
      .from(membership)
      .where(and(eq(membership.userId, data.userId), isNull(membership.archivedAt)));
    if (!m) throw new PeopleError('user');
  }
}

export async function createPerson(db: Db, actor: Actor, input: unknown) {
  const data = parse(personInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    await assertPersonLinks(tx, data);
    try {
      const [row] = await tx
        .insert(person)
        .values({ tenantId: actor.tenantId, ...data, createdBy: actor.userId })
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'person.created',
        entityType: 'person',
        entityId: row!.id,
        after: Object.fromEntries(PERSON_FIELDS.map((k) => [k, row![k]])),
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new PeopleError('duplicate');
      throw e;
    }
  });
}

async function loadPerson(tx: Tx, id: string) {
  if (!isId(id)) throw new PeopleError('not_found');
  const [row] = await tx
    .select()
    .from(person)
    .where(and(eq(person.id, id), isNull(person.archivedAt)))
    .for('update');
  if (!row) throw new PeopleError('not_found');
  return row;
}

export async function updatePerson(db: Db, actor: Actor, id: string, input: unknown) {
  const data = parse(personInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadPerson(tx, id);
    await assertPersonLinks(tx, data, current);
    const changed = PERSON_FIELDS.filter((k) => (current[k] ?? null) !== (data[k] ?? null));
    if (changed.length === 0) return current;
    try {
      const [row] = await tx.update(person).set(data).where(eq(person.id, id)).returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'person.updated',
        entityType: 'person',
        entityId: id,
        before: Object.fromEntries(changed.map((k) => [k, current[k] ?? null])),
        after: Object.fromEntries(changed.map((k) => [k, data[k] ?? null])),
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new PeopleError('duplicate');
      throw e;
    }
  });
}

/** Archives a person (left the company); their records stay for the audit trail. */
export async function archivePerson(db: Db, actor: Actor, id: string) {
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadPerson(tx, id);
    await tx.update(person).set({ archivedAt: new Date() }).where(eq(person.id, id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'person.archived',
      entityType: 'person',
      entityId: id,
      before: { fullName: current.fullName, employeeNo: current.employeeNo },
    });
  });
}

/** Expiry windows offered as filters, in days. A filter, not a rule. */
export const EXPIRY_WINDOWS = [30, 60, 90, 180] as const;

export const peopleFilters = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  entity: z.uuid().optional().catch(undefined),
  department: z.uuid().optional().catch(undefined),
  type: z.uuid().optional().catch(undefined),
  attention: z.enum(['expired', 'no_renewal']).optional().catch(undefined),
  within: z.coerce
    .number()
    .refine((n) => (EXPIRY_WINDOWS as readonly number[]).includes(n))
    .optional()
    .catch(undefined),
});
export type PeopleFilters = z.output<typeof peopleFilters>;

export function parsePeopleFilters(p: Record<string, string | undefined>): PeopleFilters {
  return peopleFilters.parse(
    Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v || undefined])),
  );
}

export interface LicenseSummary {
  id: string;
  typeName: string;
  certificationTypeId: string;
  expiresOn: CivilDate | null;
  status: StaffLicenseStatus;
  /** Has an expiry date and nobody owns its renewal (no decision, or no live obligation). */
  renewalGap: boolean;
}

/**
 * Active people with their active licenses, filtered. Sorted by name.
 */
export async function listPeople(
  db: Db,
  tenantId: string,
  filters: PeopleFilters,
  today: CivilDate,
) {
  const data = await withTenant(db, tenantId, async (tx) => {
    const people = await tx
      .select({
        id: person.id,
        fullName: person.fullName,
        employeeNo: person.employeeNo,
        position: person.position,
        legalEntityName: legalEntity.name,
        departmentName: department.name,
        userId: person.userId,
      })
      .from(person)
      .leftJoin(legalEntity, eq(legalEntity.id, person.legalEntityId))
      .leftJoin(department, eq(department.id, person.departmentId))
      .where(
        and(
          isNull(person.archivedAt),
          filters.entity ? eq(person.legalEntityId, filters.entity) : undefined,
          filters.department ? eq(person.departmentId, filters.department) : undefined,
          filters.q
            ? or(
                ilike(person.fullName, `%${filters.q}%`),
                ilike(person.employeeNo, `%${filters.q}%`),
                ilike(person.position, `%${filters.q}%`),
              )
            : undefined,
        ),
      )
      .orderBy(asc(person.fullName));
    const ids = people.map((p) => p.id);
    const licenses = ids.length
      ? await tx
          .select({
            id: staffLicense.id,
            personId: staffLicense.personId,
            certificationTypeId: staffLicense.certificationTypeId,
            typeName: certificationType.name,
            expiresOn: staffLicense.expiresOn,
            renewalPlan: staffLicense.renewalPlan,
          })
          .from(staffLicense)
          .innerJoin(certificationType, eq(certificationType.id, staffLicense.certificationTypeId))
          .where(and(inArray(staffLicense.personId, ids), isNull(staffLicense.archivedAt)))
          .orderBy(asc(staffLicense.expiresOn))
      : [];
    const renewals = await staffRenewalsInTx(
      tx,
      licenses.map((l) => l.id),
    );
    return { people, licenses, renewals };
  });

  const until = filters.within ? addDays(today, filters.within) : null;
  return data.people
    .map((p) => {
      const held = data.licenses.filter((l) => l.personId === p.id);
      const licenses: LicenseSummary[] = held.map((l) => ({
        id: l.id,
        typeName: l.typeName,
        certificationTypeId: l.certificationTypeId,
        expiresOn: l.expiresOn,
        status: staffLicenseStatus(l.expiresOn, today),
        renewalGap:
          l.expiresOn !== null &&
          (l.renewalPlan === null || (l.renewalPlan === 'renew' && !data.renewals.has(l.id))),
      }));
      return { ...p, licenses };
    })
    .filter((p) => !filters.type || p.licenses.some((l) => l.certificationTypeId === filters.type))
    .filter(
      (p) =>
        !filters.attention ||
        p.licenses.some((l) =>
          filters.attention === 'expired' ? l.status === 'expired' : l.renewalGap,
        ),
    )
    .filter(
      (p) =>
        !until ||
        p.licenses.some(
          (l) => l.status === 'valid' && l.expiresOn !== null && l.expiresOn <= until,
        ),
    );
}

/** One person with their licenses and certificates. */
export async function getPerson(db: Db, tenantId: string, id: string, today: CivilDate) {
  if (!isId(id)) return null;
  const data = await withTenant(db, tenantId, async (tx) => {
    const [p] = await tx
      .select({
        person,
        legalEntityName: legalEntity.name,
        departmentName: department.name,
        userName: appUser.fullName,
      })
      .from(person)
      .leftJoin(legalEntity, eq(legalEntity.id, person.legalEntityId))
      .leftJoin(department, eq(department.id, person.departmentId))
      .leftJoin(appUser, eq(appUser.id, person.userId))
      .where(eq(person.id, id));
    if (!p) return null;
    const licenses = await tx
      .select({
        id: staffLicense.id,
        certificationTypeId: staffLicense.certificationTypeId,
        typeName: certificationType.name,
        issuerName: issuer.name,
        issuerShortName: issuer.shortName,
        licenseNumber: staffLicense.licenseNumber,
        issuedOn: staffLicense.issuedOn,
        expiresOn: staffLicense.expiresOn,
        fileName: staffLicense.fileName,
        renewalPlan: staffLicense.renewalPlan,
        renewalLeadDays: staffLicense.renewalLeadDays,
        noRenewalReason: staffLicense.noRenewalReason,
        createdAt: staffLicense.createdAt,
      })
      .from(staffLicense)
      .innerJoin(certificationType, eq(certificationType.id, staffLicense.certificationTypeId))
      .leftJoin(issuer, eq(issuer.id, certificationType.issuerId))
      .where(and(eq(staffLicense.personId, id), isNull(staffLicense.archivedAt)))
      .orderBy(asc(certificationType.name), desc(staffLicense.expiresOn));
    const renewals = await staffRenewalsInTx(
      tx,
      licenses.map((l) => l.id),
    );
    return { p, licenses, renewals };
  });
  if (!data) return null;
  return {
    ...data.p.person,
    legalEntityName: data.p.legalEntityName,
    departmentName: data.p.departmentName,
    userName: data.p.userName,
    licenses: data.licenses.map((l) => ({
      ...l,
      status: staffLicenseStatus(l.expiresOn, today),
      renewal: data.renewals.get(l.id) ?? null,
    })),
  };
}

// ---------------------------------------------------------------- staff licenses

export const staffLicenseInput = z.object({
  certificationTypeId: z.uuid(),
  licenseNumber: optionalText(200),
  issuedOn: optionalDate,
  expiresOn: optionalDate,
  /** Optional copy of the license, uploaded by the browser first. */
  file: z
    .object({
      key: z.string().min(1),
      fileName: z.string().trim().min(1).max(255),
      mimeType: z.string(),
    })
    .optional()
    .nullable(),
  /** An older license of the same type that this one replaces (a renewal). */
  replacesLicenseId: z
    .union([z.uuid(), z.literal('')])
    .optional()
    .nullable()
    .transform((v) => v || null),
  /** The renewal section (S4.2): required when there is an expiry date. */
  renewal: z.record(z.string(), z.unknown()).optional().nullable(),
});

async function assertActiveType(tx: Tx, id: string | null) {
  if (!id) return;
  const [row] = await tx
    .select({ id: certificationType.id })
    .from(certificationType)
    .where(and(eq(certificationType.id, id), isNull(certificationType.archivedAt)));
  if (!row) throw new PeopleError('type');
}

async function loadReplaced(tx: Tx, id: string | null, personId: string, typeId: string) {
  if (!id) return null;
  const [row] = await tx
    .select()
    .from(staffLicense)
    .where(and(eq(staffLicense.id, id), isNull(staffLicense.archivedAt)))
    .for('update');
  if (!row || row.personId !== personId || row.certificationTypeId !== typeId) {
    throw new PeopleError('replaces');
  }
  return row;
}

/**
 * Records a license or certificate a person holds, with an optional copy and
 * its renewal decision. When it replaces an older license, the older one's
 * renewal deadline is completed and the older license archived.
 */
export async function addStaffLicense(
  db: Db,
  storage: ObjectStorage,
  actor: Actor,
  personId: string,
  input: unknown,
  text: StaffRenewalText,
  clock: Clock = {},
) {
  const data = parse(staffLicenseInput, input);
  if (data.issuedOn && data.expiresOn && data.expiresOn < data.issuedOn) {
    throw new PeopleError('dates');
  }
  const choice = parseStaffRenewal(data.renewal);
  const missing = renewalProblems({ kind: 'license', expiresOn: data.expiresOn }, choice);
  if (missing.length) throw new RenewalError(missing);
  // The person, type and replaced license are checked before the file is read.
  await withTenant(db, actor.tenantId, async (tx) => {
    await loadPerson(tx, personId);
    await assertActiveType(tx, data.certificationTypeId);
    await loadReplaced(tx, data.replacesLicenseId, personId, data.certificationTypeId);
  });
  const checked = data.file ? await checkUploadedFile(db, storage, actor, data.file) : null;
  try {
    return await withTenant(db, actor.tenantId, async (tx) => {
      await loadPerson(tx, personId);
      await assertActiveType(tx, data.certificationTypeId);
      const replaced = await loadReplaced(
        tx,
        data.replacesLicenseId,
        personId,
        data.certificationTypeId,
      );
      const [row] = await tx
        .insert(staffLicense)
        .values({
          tenantId: actor.tenantId,
          personId,
          certificationTypeId: data.certificationTypeId,
          licenseNumber: data.licenseNumber,
          issuedOn: data.issuedOn,
          expiresOn: data.expiresOn,
          ...(data.file && checked
            ? {
                storageKey: data.file.key,
                fileName: data.file.fileName,
                mimeType: data.file.mimeType,
                sizeBytes: checked.bytes.byteLength,
                sha256: checked.sha256,
              }
            : {}),
          createdBy: actor.userId,
        })
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'staff_license.added',
        entityType: 'staff_license',
        entityId: row!.id,
        after: {
          personId,
          certificationTypeId: data.certificationTypeId,
          licenseNumber: data.licenseNumber,
          issuedOn: data.issuedOn,
          expiresOn: data.expiresOn,
          ...(checked ? { fileName: data.file!.fileName, sha256: checked.sha256 } : {}),
          ...(replaced ? { replaces: replaced.id } : {}),
        },
      });
      if (replaced) await replaceStaffLicenseInTx(tx, actor, replaced, row!.id);
      if (data.expiresOn) {
        await syncStaffRenewalInTx(tx, actor, row!.id, choice, text, clock);
      }
      return row!;
    });
  } catch (error) {
    // Nothing points to the checked file, so it is not needed.
    if (data.file && checked) await storage.discard(data.file.key);
    throw error;
  }
}

/** Archives a staff license (replaced, revoked or entered by mistake). */
export async function archiveStaffLicense(db: Db, actor: Actor, id: string) {
  if (!isId(id)) throw new PeopleError('not_found');
  return withTenant(db, actor.tenantId, async (tx) => {
    const [row] = await tx
      .update(staffLicense)
      .set({ archivedAt: new Date() })
      .where(and(eq(staffLicense.id, id), isNull(staffLicense.archivedAt)))
      .returning();
    if (!row) throw new PeopleError('not_found');
    await retireStaffRenewalInTx(tx, actor, id);
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'staff_license.archived',
      entityType: 'staff_license',
      entityId: id,
      before: {
        personId: row.personId,
        certificationTypeId: row.certificationTypeId,
        licenseNumber: row.licenseNumber,
        expiresOn: row.expiresOn,
      },
    });
    return row;
  });
}

/** A 60-second download link for a staff license copy in this company. */
export async function staffLicenseDownloadUrl(
  db: Db,
  storage: ObjectStorage,
  tenantId: string,
  id: string,
) {
  if (!isId(id)) return null;
  const [row] = await withTenant(db, tenantId, (tx) =>
    tx
      .select({ key: staffLicense.storageKey, fileName: staffLicense.fileName })
      .from(staffLicense)
      .where(eq(staffLicense.id, id)),
  );
  return row?.key && row.fileName ? storage.createDownloadUrl(row.key, row.fileName, 60) : null;
}

/** Choices for the people forms: entities, departments, members, certification types. */
export async function peopleFormOptions(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const [entities, departments, members, types] = await Promise.all([
      tx
        .select({ id: legalEntity.id, name: legalEntity.name })
        .from(legalEntity)
        .where(isNull(legalEntity.archivedAt))
        .orderBy(asc(legalEntity.name)),
      tx
        .select({ id: department.id, name: department.name })
        .from(department)
        .where(isNull(department.archivedAt))
        .orderBy(asc(department.name)),
      tx
        .select({ id: appUser.id, name: appUser.fullName })
        .from(membership)
        .innerJoin(appUser, eq(appUser.id, membership.userId))
        .where(and(isNull(membership.archivedAt), isNull(appUser.archivedAt)))
        .orderBy(asc(appUser.fullName)),
      tx
        .select({
          id: certificationType.id,
          name: certificationType.name,
          renewalLeadDays: certificationType.renewalLeadDays,
          renewalBusinessDayRule: certificationType.renewalBusinessDayRule,
        })
        .from(certificationType)
        .where(isNull(certificationType.archivedAt))
        .orderBy(asc(certificationType.name)),
    ]);
    return { entities, departments, members, types };
  });
}
