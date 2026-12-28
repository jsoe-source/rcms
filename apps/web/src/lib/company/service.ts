/**
 * Company admin (S2.4b): departments, members and document issuers. Callers check permissions
 * first (tenant.manage for departments, members.manage for members);
 * everything runs inside withTenant() and audits its writes in the same
 * transaction. Nothing is deleted: departments and memberships are archived.
 */
import { recordAudit } from '@rcms/audit';
import { BUSINESS_DAY_RULES, ROLES } from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, asc, count, eq, isNull, ne, or, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';

const {
  appUser,
  certificationType,
  department,
  issuer,
  legalEntity,
  licenseType,
  membership,
  obligation,
  sourceDocument,
  tenant,
} = schema;

export const ISSUER_KINDS = schema.issuerKindEnum.enumValues;
export type IssuerKind = (typeof ISSUER_KINDS)[number];

export const SECTORS = schema.sectorEnum.enumValues;

export interface Actor {
  tenantId: string;
  userId: string;
}

export type CompanyProblem =
  | 'not_found'
  | 'invalid'
  | 'duplicate'
  | 'entity_required'
  | 'in_use'
  | 'already_member'
  | 'user_archived'
  | 'last_admin'
  | 'is_pic'
  | 'last_entity'
  | 'number_format';

export class CompanyError extends Error {
  constructor(readonly problems: CompanyProblem[]) {
    super(`Rejected: ${problems.join(', ')}`);
    this.name = 'CompanyError';
  }
}

const pgCode = (e: unknown) =>
  (e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
const pgHint = (e: unknown) =>
  (e as { cause?: { hint?: string } }).cause?.hint ?? (e as { hint?: string }).hint;

const optionalId = z
  .union([z.uuid(), z.literal('')])
  .optional()
  .nullable()
  .transform((v) => v || null);

function parse<T extends z.ZodType>(s: T, input: unknown): z.output<T> {
  const r = s.safeParse(input);
  if (!r.success) throw new CompanyError(['invalid']);
  return r.data;
}

const isId = (id: string) => z.uuid().safeParse(id).success;

// ---------------------------------------------------------------- company profile

export async function getCompanyProfile(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const [row] = await tx
      .select({ name: tenant.name, slug: tenant.slug, dataRegion: tenant.dataRegion })
      .from(tenant)
      .where(eq(tenant.id, tenantId));
    return row ?? null;
  });
}

export async function renameCompany(db: Db, actor: Actor, rawName: unknown) {
  const name = parse(z.string().trim().min(1).max(200), rawName);
  return withTenant(db, actor.tenantId, async (tx) => {
    const [current] = await tx
      .select({ name: tenant.name })
      .from(tenant)
      .where(eq(tenant.id, actor.tenantId))
      .for('update');
    if (!current) throw new CompanyError(['not_found']);
    if (current.name === name) return;
    await tx.update(tenant).set({ name }).where(eq(tenant.id, actor.tenantId));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'tenant.updated',
      entityType: 'tenant',
      entityId: actor.tenantId,
      before: { name: current.name },
      after: { name },
    });
  });
}

// ---------------------------------------------------------------- legal entities

/** "OJK, bi" → ["OJK", "BI"]; free text, so no regulator list is invented here. */
const regulatorsField = z
  .string()
  .max(300)
  .optional()
  .transform((v) =>
    [
      ...new Set(
        (v ?? '')
          .split(',')
          .map((r) => r.trim().toUpperCase())
          .filter(Boolean),
      ),
    ].slice(0, 10),
  )
  .pipe(z.array(z.string().max(30)));

export const legalEntityInput = z.object({
  name: z.string().trim().min(1).max(200),
  sector: z.enum(SECTORS),
  regulators: regulatorsField,
});

export async function listAllLegalEntities(db: Db, tenantId: string) {
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: legalEntity.id,
        name: legalEntity.name,
        sector: legalEntity.sector,
        regulators: legalEntity.regulators,
        archivedAt: legalEntity.archivedAt,
      })
      .from(legalEntity)
      .orderBy(asc(legalEntity.name)),
  );
}

export async function createLegalEntity(db: Db, actor: Actor, input: unknown) {
  const data = parse(legalEntityInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const [row] = await tx
      .insert(legalEntity)
      .values({ tenantId: actor.tenantId, ...data, createdBy: actor.userId })
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'legal_entity.created',
      entityType: 'legal_entity',
      entityId: row!.id,
      after: data,
    });
    return row!;
  });
}

async function loadEntity(tx: Tx, id: string) {
  if (!isId(id)) throw new CompanyError(['not_found']);
  const [row] = await tx
    .select()
    .from(legalEntity)
    .where(and(eq(legalEntity.id, id), isNull(legalEntity.archivedAt)))
    .for('update');
  if (!row) throw new CompanyError(['not_found']);
  return row;
}

export async function updateLegalEntity(db: Db, actor: Actor, id: string, input: unknown) {
  const data = parse(legalEntityInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadEntity(tx, id);
    const before = { name: current.name, sector: current.sector, regulators: current.regulators };
    const changed = (['name', 'sector', 'regulators'] as const).filter(
      (k) => JSON.stringify(before[k]) !== JSON.stringify(data[k]),
    );
    if (changed.length === 0) return current;
    const [row] = await tx.update(legalEntity).set(data).where(eq(legalEntity.id, id)).returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'legal_entity.updated',
      entityType: 'legal_entity',
      entityId: id,
      before: Object.fromEntries(changed.map((k) => [k, before[k]])),
      after: Object.fromEntries(changed.map((k) => [k, data[k]])),
    });
    return row!;
  });
}

/** Archives a legal entity with no active departments or open obligations; one must remain. */
export async function archiveLegalEntity(db: Db, actor: Actor, id: string) {
  return withTenant(db, actor.tenantId, async (tx) => {
    await loadEntity(tx, id);
    const [others] = await tx
      .select({ n: count() })
      .from(legalEntity)
      .where(and(isNull(legalEntity.archivedAt), ne(legalEntity.id, id)));
    if ((others?.n ?? 0) === 0) throw new CompanyError(['last_entity']);
    const [depts] = await tx
      .select({ n: count() })
      .from(department)
      .where(and(eq(department.legalEntityId, id), isNull(department.archivedAt)));
    const [obls] = await tx
      .select({ n: count() })
      .from(obligation)
      .where(
        and(
          eq(obligation.legalEntityId, id),
          ne(obligation.status, 'retired'),
          isNull(obligation.archivedAt),
        ),
      );
    if ((depts?.n ?? 0) > 0 || (obls?.n ?? 0) > 0) throw new CompanyError(['in_use']);
    await tx.update(legalEntity).set({ archivedAt: new Date() }).where(eq(legalEntity.id, id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'legal_entity.archived',
      entityType: 'legal_entity',
      entityId: id,
    });
  });
}

// ---------------------------------------------------------------- departments

export const departmentInput = z.object({
  name: z.string().trim().min(1).max(120),
  legalEntityId: optionalId,
});

export async function listDepartments(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const rows = await tx
      .select({
        id: department.id,
        name: department.name,
        headUserId: department.headUserId,
        archivedAt: department.archivedAt,
        legalEntityName: legalEntity.name,
      })
      .from(department)
      .innerJoin(legalEntity, eq(legalEntity.id, department.legalEntityId))
      .orderBy(asc(department.name));
    const members = await tx
      .select({ departmentId: membership.departmentId, n: count() })
      .from(membership)
      .where(isNull(membership.archivedAt))
      .groupBy(membership.departmentId);
    const byDept = new Map(members.map((m) => [m.departmentId, m.n]));
    return rows.map((r) => ({ ...r, memberCount: byDept.get(r.id) ?? 0 }));
  });
}

export async function listLegalEntities(db: Db, tenantId: string) {
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({ id: legalEntity.id, name: legalEntity.name })
      .from(legalEntity)
      .where(isNull(legalEntity.archivedAt))
      .orderBy(asc(legalEntity.name)),
  );
}

async function resolveEntity(tx: Tx, legalEntityId: string | null): Promise<string> {
  const entities = await tx
    .select({ id: legalEntity.id })
    .from(legalEntity)
    .where(isNull(legalEntity.archivedAt));
  if (legalEntityId) {
    if (!entities.some((e) => e.id === legalEntityId)) throw new CompanyError(['entity_required']);
    return legalEntityId;
  }
  // A company with exactly one legal entity does not need to choose.
  if (entities.length === 1) return entities[0]!.id;
  throw new CompanyError(['entity_required']);
}

export async function createDepartment(db: Db, actor: Actor, input: unknown) {
  const data = parse(departmentInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const legalEntityId = await resolveEntity(tx, data.legalEntityId);
    try {
      const [row] = await tx
        .insert(department)
        .values({
          tenantId: actor.tenantId,
          legalEntityId,
          name: data.name,
          createdBy: actor.userId,
        })
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'department.created',
        entityType: 'department',
        entityId: row!.id,
        after: { name: row!.name, legalEntityId },
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new CompanyError(['duplicate']);
      throw e;
    }
  });
}

async function loadDepartment(tx: Tx, id: string) {
  if (!isId(id)) throw new CompanyError(['not_found']);
  const [row] = await tx
    .select()
    .from(department)
    .where(and(eq(department.id, id), isNull(department.archivedAt)))
    .for('update');
  if (!row) throw new CompanyError(['not_found']);
  return row;
}

export async function renameDepartment(db: Db, actor: Actor, id: string, rawName: unknown) {
  const name = parse(departmentInput.shape.name, rawName);
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadDepartment(tx, id);
    if (current.name === name) return current;
    try {
      const [row] = await tx
        .update(department)
        .set({ name })
        .where(eq(department.id, id))
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'department.updated',
        entityType: 'department',
        entityId: id,
        before: { name: current.name },
        after: { name },
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new CompanyError(['duplicate']);
      throw e;
    }
  });
}

/**
 * Sets (or clears, with "") the department head, who receives overdue
 * escalations for the department's obligations (S3.2). Must be an active
 * member of this company.
 */
export async function setDepartmentHead(db: Db, actor: Actor, id: string, rawUserId: unknown) {
  const userId = parse(z.union([z.uuid(), z.literal('')]), rawUserId) || null;
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadDepartment(tx, id);
    if (current.headUserId === userId) return current;
    if (userId) {
      const [m] = await tx
        .select({ id: membership.id })
        .from(membership)
        .where(and(eq(membership.userId, userId), isNull(membership.archivedAt)));
      if (!m) throw new CompanyError(['invalid']);
    }
    const [row] = await tx
      .update(department)
      .set({ headUserId: userId })
      .where(eq(department.id, id))
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'department.updated',
      entityType: 'department',
      entityId: id,
      before: { headUserId: current.headUserId },
      after: { headUserId: userId },
    });
    return row!;
  });
}

/** Archives a department that no draft or active obligation uses any more. */
export async function archiveDepartment(db: Db, actor: Actor, id: string) {
  return withTenant(db, actor.tenantId, async (tx) => {
    await loadDepartment(tx, id);
    const [used] = await tx
      .select({ n: count() })
      .from(obligation)
      .where(
        and(
          eq(obligation.departmentId, id),
          ne(obligation.status, 'retired'),
          isNull(obligation.archivedAt),
        ),
      );
    if ((used?.n ?? 0) > 0) throw new CompanyError(['in_use']);
    await tx.update(department).set({ archivedAt: new Date() }).where(eq(department.id, id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'department.archived',
      entityType: 'department',
      entityId: id,
    });
  });
}

// ---------------------------------------------------------------- members

export const memberInput = z.object({
  email: z.email().trim().max(320),
  fullName: z.string().trim().min(1).max(200),
  role: z.enum(ROLES),
  departmentId: optionalId,
});

export const memberUpdateInput = z.object({
  role: z.enum(ROLES),
  departmentId: optionalId,
});

export async function listMembers(db: Db, tenantId: string) {
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: membership.id,
        userId: appUser.id,
        fullName: appUser.fullName,
        email: appUser.email,
        role: membership.role,
        departmentId: membership.departmentId,
        departmentName: department.name,
        signedIn: sql<boolean>`${appUser.authUserId} is not null`,
      })
      .from(membership)
      .innerJoin(appUser, eq(appUser.id, membership.userId))
      .leftJoin(department, eq(department.id, membership.departmentId))
      .where(isNull(membership.archivedAt))
      .orderBy(asc(appUser.fullName)),
  );
}

async function checkDepartment(tx: Tx, departmentId: string | null) {
  if (!departmentId) return;
  const [d] = await tx
    .select({ id: department.id })
    .from(department)
    .where(and(eq(department.id, departmentId), isNull(department.archivedAt)));
  if (!d) throw new CompanyError(['invalid']);
}

/** Locks the company's memberships and fails if no active admin would remain. */
async function assertAdminRemains(tx: Tx, tenantId: string, changingMembershipId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'rcms.membership.admins:' + tenantId}, 0))`,
  );
  const [others] = await tx
    .select({ n: count() })
    .from(membership)
    .where(
      and(
        eq(membership.role, 'admin'),
        isNull(membership.archivedAt),
        ne(membership.id, changingMembershipId),
      ),
    );
  if ((others?.n ?? 0) === 0) throw new CompanyError(['last_admin']);
}

/**
 * Adds a person to the company. A new person gets an RCMS user; someone who
 * already uses RCMS for another company keeps their account and name. They sign
 * in with a magic link sent to this email (no email is sent from here).
 */
export async function inviteMember(db: Db, actor: Actor, input: unknown) {
  const data = parse(memberInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    await checkDepartment(tx, data.departmentId);
    let userId: string;
    try {
      const result = await tx.execute<{ id: string }>(
        sql`select rcms.ensure_app_user(${uuidv7()}::uuid, ${data.email}, ${data.fullName}) as id`,
      );
      userId = result[0]!.id;
    } catch (e) {
      if (pgHint(e) === 'user_archived') throw new CompanyError(['user_archived']);
      if (pgCode(e) === '22023') throw new CompanyError(['invalid']);
      throw e;
    }
    const [existing] = await tx
      .select()
      .from(membership)
      .where(eq(membership.userId, userId))
      .for('update');
    if (existing && !existing.archivedAt) throw new CompanyError(['already_member']);

    const values = { role: data.role, departmentId: data.departmentId };
    const [row] = existing
      ? await tx
          .update(membership)
          .set({ ...values, archivedAt: null })
          .where(eq(membership.id, existing.id))
          .returning()
      : await tx
          .insert(membership)
          .values({ tenantId: actor.tenantId, userId, createdBy: actor.userId, ...values })
          .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: existing ? 'membership.restored' : 'membership.created',
      entityType: 'membership',
      entityId: row!.id,
      after: { userId, ...values },
    });
    return row!;
  });
}

async function loadMembership(tx: Tx, id: string) {
  if (!isId(id)) throw new CompanyError(['not_found']);
  const [row] = await tx
    .select()
    .from(membership)
    .where(and(eq(membership.id, id), isNull(membership.archivedAt)))
    .for('update');
  if (!row) throw new CompanyError(['not_found']);
  return row;
}

export async function updateMember(db: Db, actor: Actor, id: string, input: unknown) {
  const data = parse(memberUpdateInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadMembership(tx, id);
    await checkDepartment(tx, data.departmentId);
    if (current.role === 'admin' && data.role !== 'admin') {
      await assertAdminRemains(tx, actor.tenantId, id);
    }
    const changed = (['role', 'departmentId'] as const).filter((k) => current[k] !== data[k]);
    if (changed.length === 0) return current;
    // Audited before the change: an admin may give up their own role, and from then
    // on recordAudit would refuse them as a read-only member (ADR 0045).
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'membership.updated',
      entityType: 'membership',
      entityId: id,
      before: Object.fromEntries(changed.map((k) => [k, current[k]])),
      after: Object.fromEntries(changed.map((k) => [k, data[k]])),
    });
    const [row] = await tx.update(membership).set(data).where(eq(membership.id, id)).returning();
    return row!;
  });
}

/**
 * Removes someone's access to this company (archives the membership). Their
 * user account stays for the audit trail and any other company.
 */
export async function removeMember(db: Db, actor: Actor, id: string) {
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadMembership(tx, id);
    if (current.role === 'admin') await assertAdminRemains(tx, actor.tenantId, id);
    const [assigned] = await tx
      .select({ n: count() })
      .from(obligation)
      .where(
        and(
          or(
            eq(obligation.picUserId, current.userId),
            eq(obligation.backupPicUserId, current.userId),
          ),
          ne(obligation.status, 'retired'),
          isNull(obligation.archivedAt),
        ),
      );
    if ((assigned?.n ?? 0) > 0) throw new CompanyError(['is_pic']);
    await tx.update(membership).set({ archivedAt: new Date() }).where(eq(membership.id, id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'membership.archived',
      entityType: 'membership',
      entityId: id,
      before: { userId: current.userId, role: current.role },
    });
  });
}

// ---------------------------------------------------------------- issuers

export const issuerInput = z.object({
  name: z.string().trim().min(1).max(200),
  shortName: z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable()
    .transform((v) => v || null),
  kind: z.enum(ISSUER_KINDS),
});

/** Every issuer, active first, with how many active documents point to it. */
export async function listIssuers(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const [rows, docs] = await Promise.all([
      tx.select().from(issuer).orderBy(asc(issuer.name)),
      tx
        .select({ issuerId: sourceDocument.issuerId, n: count() })
        .from(sourceDocument)
        .where(isNull(sourceDocument.archivedAt))
        .groupBy(sourceDocument.issuerId),
    ]);
    const byIssuer = new Map(docs.map((d) => [d.issuerId, d.n]));
    return rows.map((r) => ({ ...r, documentCount: byIssuer.get(r.id) ?? 0 }));
  });
}

const issuerSnapshot = (r: { name: string; shortName: string | null; kind: string }) => ({
  name: r.name,
  shortName: r.shortName,
  kind: r.kind,
});

export async function createIssuer(db: Db, actor: Actor, input: unknown) {
  const data = parse(issuerInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    try {
      const [row] = await tx
        .insert(issuer)
        .values({ tenantId: actor.tenantId, ...data, createdBy: actor.userId })
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'issuer.created',
        entityType: 'issuer',
        entityId: row!.id,
        after: issuerSnapshot(row!),
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new CompanyError(['duplicate']);
      throw e;
    }
  });
}

async function loadIssuer(tx: Tx, id: string) {
  if (!isId(id)) throw new CompanyError(['not_found']);
  const [row] = await tx
    .select()
    .from(issuer)
    .where(and(eq(issuer.id, id), isNull(issuer.archivedAt)))
    .for('update');
  if (!row) throw new CompanyError(['not_found']);
  return row;
}

export async function updateIssuer(db: Db, actor: Actor, id: string, input: unknown) {
  const data = parse(issuerInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadIssuer(tx, id);
    const before = issuerSnapshot(current);
    const after = issuerSnapshot(data);
    const changed = (Object.keys(after) as (keyof typeof after)[]).filter(
      (k) => before[k] !== after[k],
    );
    if (changed.length === 0) return current;
    try {
      const [row] = await tx.update(issuer).set(data).where(eq(issuer.id, id)).returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'issuer.updated',
        entityType: 'issuer',
        entityId: id,
        before: Object.fromEntries(changed.map((k) => [k, before[k]])),
        after: Object.fromEntries(changed.map((k) => [k, after[k]])),
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new CompanyError(['duplicate']);
      throw e;
    }
  });
}

/**
 * Archives an issuer: it disappears from the pickers, and documents that point
 * to it keep showing it. Nothing is deleted.
 */
export async function archiveIssuer(db: Db, actor: Actor, id: string) {
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadIssuer(tx, id);
    await tx.update(issuer).set({ archivedAt: new Date() }).where(eq(issuer.id, id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'issuer.archived',
      entityType: 'issuer',
      entityId: id,
      before: issuerSnapshot(current),
    });
  });
}

// ---------------------------------------------------------------- license types (S4.1)

export const licenseTypeInput = z.object({ name: z.string().trim().min(1).max(200) });

/** Every license type, active first by name, with how many active licenses use it. */
export async function listLicenseTypes(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const [rows, docs] = await Promise.all([
      tx.select().from(licenseType).orderBy(asc(licenseType.name)),
      tx
        .select({ id: sourceDocument.licenseTypeId, n: count() })
        .from(sourceDocument)
        .where(isNull(sourceDocument.archivedAt))
        .groupBy(sourceDocument.licenseTypeId),
    ]);
    const byType = new Map(docs.map((d) => [d.id, d.n]));
    return rows.map((r) => ({ ...r, licenseCount: byType.get(r.id) ?? 0 }));
  });
}

export async function createLicenseType(db: Db, actor: Actor, input: unknown) {
  const data = parse(licenseTypeInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    try {
      const [row] = await tx
        .insert(licenseType)
        .values({ tenantId: actor.tenantId, name: data.name, createdBy: actor.userId })
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'license_type.created',
        entityType: 'license_type',
        entityId: row!.id,
        after: { name: row!.name },
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new CompanyError(['duplicate']);
      throw e;
    }
  });
}

async function loadLicenseType(tx: Tx, id: string) {
  if (!isId(id)) throw new CompanyError(['not_found']);
  const [row] = await tx
    .select()
    .from(licenseType)
    .where(and(eq(licenseType.id, id), isNull(licenseType.archivedAt)))
    .for('update');
  if (!row) throw new CompanyError(['not_found']);
  return row;
}

export async function renameLicenseType(db: Db, actor: Actor, id: string, input: unknown) {
  const data = parse(licenseTypeInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadLicenseType(tx, id);
    if (current.name === data.name) return current;
    try {
      const [row] = await tx
        .update(licenseType)
        .set({ name: data.name })
        .where(eq(licenseType.id, id))
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'license_type.updated',
        entityType: 'license_type',
        entityId: id,
        before: { name: current.name },
        after: { name: data.name },
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new CompanyError(['duplicate']);
      throw e;
    }
  });
}

/** Archives a license type: gone from pickers; licenses that use it keep showing it. */
export async function archiveLicenseType(db: Db, actor: Actor, id: string) {
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadLicenseType(tx, id);
    await tx.update(licenseType).set({ archivedAt: new Date() }).where(eq(licenseType.id, id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'license_type.archived',
      entityType: 'license_type',
      entityId: id,
      before: { name: current.name },
    });
  });
}

// ---------------------------------------------------------------- certification types (S4.2)

export const certificationTypeInput = z.object({
  name: z.string().trim().min(1).max(200),
  issuerId: optionalId,
  /** Company default for renewal obligations of this type (S4.2); none built in. */
  renewalLeadDays: z
    .union([z.literal(''), z.coerce.number().int().min(0).max(3650)])
    .optional()
    .nullable()
    .transform((v) => (v === '' || v === undefined ? null : v)),
  renewalBusinessDayRule: z
    .union([z.enum(BUSINESS_DAY_RULES), z.literal('')])
    .optional()
    .nullable()
    .transform((v) => v || null),
});

/** Every certification type, by name, with how many active staff licenses use it. */
export async function listCertificationTypes(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const [rows, held] = await Promise.all([
      tx
        .select({
          id: certificationType.id,
          name: certificationType.name,
          issuerId: certificationType.issuerId,
          issuerName: issuer.name,
          renewalLeadDays: certificationType.renewalLeadDays,
          renewalBusinessDayRule: certificationType.renewalBusinessDayRule,
          archivedAt: certificationType.archivedAt,
        })
        .from(certificationType)
        .leftJoin(issuer, eq(issuer.id, certificationType.issuerId))
        .orderBy(asc(certificationType.name)),
      tx
        .select({ id: schema.staffLicense.certificationTypeId, n: count() })
        .from(schema.staffLicense)
        .where(isNull(schema.staffLicense.archivedAt))
        .groupBy(schema.staffLicense.certificationTypeId),
    ]);
    const byType = new Map(held.map((h) => [h.id, h.n]));
    return rows.map((r) => ({ ...r, licenseCount: byType.get(r.id) ?? 0 }));
  });
}

async function assertIssuerUsable(tx: Tx, issuerId: string | null, keep: string | null = null) {
  if (!issuerId || issuerId === keep) return;
  const [row] = await tx
    .select({ id: issuer.id })
    .from(issuer)
    .where(and(eq(issuer.id, issuerId), isNull(issuer.archivedAt)));
  if (!row) throw new CompanyError(['invalid']);
}

const certSnapshot = (r: {
  name: string;
  issuerId: string | null;
  renewalLeadDays: number | null;
  renewalBusinessDayRule: string | null;
}) => ({
  name: r.name,
  issuerId: r.issuerId,
  renewalLeadDays: r.renewalLeadDays,
  renewalBusinessDayRule: r.renewalBusinessDayRule,
});

export async function createCertificationType(db: Db, actor: Actor, input: unknown) {
  const data = parse(certificationTypeInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    await assertIssuerUsable(tx, data.issuerId);
    try {
      const [row] = await tx
        .insert(certificationType)
        .values({ tenantId: actor.tenantId, ...data, createdBy: actor.userId })
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'certification_type.created',
        entityType: 'certification_type',
        entityId: row!.id,
        after: certSnapshot(row!),
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new CompanyError(['duplicate']);
      throw e;
    }
  });
}

async function loadCertificationType(tx: Tx, id: string) {
  if (!isId(id)) throw new CompanyError(['not_found']);
  const [row] = await tx
    .select()
    .from(certificationType)
    .where(and(eq(certificationType.id, id), isNull(certificationType.archivedAt)))
    .for('update');
  if (!row) throw new CompanyError(['not_found']);
  return row;
}

export async function updateCertificationType(db: Db, actor: Actor, id: string, input: unknown) {
  const data = parse(certificationTypeInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadCertificationType(tx, id);
    await assertIssuerUsable(tx, data.issuerId, current.issuerId);
    const before = certSnapshot(current);
    const after = certSnapshot(data);
    const changed = (Object.keys(after) as (keyof typeof after)[]).filter(
      (k) => before[k] !== after[k],
    );
    if (changed.length === 0) return current;
    try {
      const [row] = await tx
        .update(certificationType)
        .set(data)
        .where(eq(certificationType.id, id))
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'certification_type.updated',
        entityType: 'certification_type',
        entityId: id,
        before: Object.fromEntries(changed.map((k) => [k, before[k]])),
        after: Object.fromEntries(changed.map((k) => [k, after[k]])),
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new CompanyError(['duplicate']);
      throw e;
    }
  });
}

/** Archives a certification type: gone from pickers; licenses that use it keep it. */
export async function archiveCertificationType(db: Db, actor: Actor, id: string) {
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadCertificationType(tx, id);
    await tx
      .update(certificationType)
      .set({ archivedAt: new Date() })
      .where(eq(certificationType.id, id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'certification_type.archived',
      entityType: 'certification_type',
      entityId: id,
      before: certSnapshot(current),
    });
  });
}
