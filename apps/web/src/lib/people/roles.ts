/**
 * Licensed roles and who holds them (S4.3, docs/modules/licensed-people.md,
 * ADR 0026). A role lists the certification types its holder must have,
 * valid. Assigning someone who lacks one is never blocked: the person saving
 * confirms it with a reason, the audit event records what was missing, and the
 * assignment shows as at risk until the license is in order (Julius's choice).
 * The check itself is `checkRoleLicenses` in @rcms/core.
 */
import { recordAudit } from '@rcms/audit';
import { addDays, type CivilDate, checkRoleLicenses, type RoleLicenseCheck } from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';

const {
  certificationType,
  legalEntity,
  licensedRole,
  licensedRoleRequirement,
  person,
  roleAssignment,
  staffLicense,
} = schema;

export interface Actor {
  tenantId: string;
  userId: string;
}

export type RoleProblem =
  | 'invalid' // missing or malformed fields
  | 'not_found' // not in this company, or archived
  | 'duplicate' // same role name, or the person already holds the role
  | 'type' // a required certification type is not active
  | 'entity' // the legal entity is not active
  | 'in_use' // the role still has current holders
  | 'unlicensed' // the person lacks a required valid license: confirm with a reason
  | 'reason' // the confirmation needs a reason
  | 'dates'; // the end date is before the start date

export class RoleError extends Error {
  constructor(
    readonly problem: RoleProblem,
    /** For 'unlicensed': the names of the certification types missing. */
    readonly missing: string[] = [],
  ) {
    super(`Licensed role rejected: ${problem}`);
    this.name = 'RoleError';
  }
}

const pgCode = (e: unknown) =>
  (e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
const isId = (v: string) => z.uuid().safeParse(v).success;

function parse<T extends z.ZodType>(s: T, input: unknown): z.output<T> {
  const r = s.safeParse(input);
  if (!r.success) throw new RoleError('invalid');
  return r.data;
}

const optionalId = z
  .union([z.uuid(), z.literal('')])
  .optional()
  .nullable()
  .transform((v) => v || null);

// ---------------------------------------------------------------- roles (Settings)

export const licensedRoleInput = z.object({
  name: z.string().trim().min(1).max(200),
  legalEntityId: optionalId,
  requiredTypeIds: z.array(z.uuid()).max(20).default([]),
});

async function assertUsable(tx: Tx, data: z.output<typeof licensedRoleInput>) {
  if (data.legalEntityId) {
    const [e] = await tx
      .select({ id: legalEntity.id })
      .from(legalEntity)
      .where(and(eq(legalEntity.id, data.legalEntityId), isNull(legalEntity.archivedAt)));
    if (!e) throw new RoleError('entity');
  }
  if (data.requiredTypeIds.length) {
    const types = await tx
      .select({ id: certificationType.id })
      .from(certificationType)
      .where(
        and(
          inArray(certificationType.id, data.requiredTypeIds),
          isNull(certificationType.archivedAt),
        ),
      );
    if (types.length !== new Set(data.requiredTypeIds).size) throw new RoleError('type');
  }
}

async function activeRequirements(tx: Tx, roleIds: string[]) {
  if (roleIds.length === 0) return [];
  return tx
    .select({
      id: licensedRoleRequirement.id,
      roleId: licensedRoleRequirement.roleId,
      certificationTypeId: licensedRoleRequirement.certificationTypeId,
      typeName: certificationType.name,
    })
    .from(licensedRoleRequirement)
    .innerJoin(
      certificationType,
      eq(certificationType.id, licensedRoleRequirement.certificationTypeId),
    )
    .where(
      and(
        inArray(licensedRoleRequirement.roleId, roleIds),
        isNull(licensedRoleRequirement.archivedAt),
      ),
    )
    .orderBy(asc(certificationType.name));
}

/** Makes the role's active requirements equal `typeIds`; returns the before and after lists. */
async function setRequirements(tx: Tx, actor: Actor, roleId: string, typeIds: string[]) {
  const current = await activeRequirements(tx, [roleId]);
  const want = new Set(typeIds);
  const have = new Set(current.map((r) => r.certificationTypeId));
  const removed = current.filter((r) => !want.has(r.certificationTypeId));
  if (removed.length) {
    await tx
      .update(licensedRoleRequirement)
      .set({ archivedAt: new Date() })
      .where(
        inArray(
          licensedRoleRequirement.id,
          removed.map((r) => r.id),
        ),
      );
  }
  const added = [...want].filter((id) => !have.has(id));
  if (added.length) {
    await tx.insert(licensedRoleRequirement).values(
      added.map((certificationTypeId) => ({
        tenantId: actor.tenantId,
        roleId,
        certificationTypeId,
        createdBy: actor.userId,
      })),
    );
  }
  return { before: [...have].sort(), after: [...want].sort() };
}

export async function createLicensedRole(db: Db, actor: Actor, input: unknown) {
  const data = parse(licensedRoleInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    await assertUsable(tx, data);
    try {
      const [row] = await tx
        .insert(licensedRole)
        .values({
          tenantId: actor.tenantId,
          name: data.name,
          legalEntityId: data.legalEntityId,
          createdBy: actor.userId,
        })
        .returning();
      const req = await setRequirements(tx, actor, row!.id, data.requiredTypeIds);
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'licensed_role.created',
        entityType: 'licensed_role',
        entityId: row!.id,
        after: { name: data.name, legalEntityId: data.legalEntityId, requiredTypeIds: req.after },
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new RoleError('duplicate');
      throw e;
    }
  });
}

async function loadRole(tx: Tx, id: string) {
  if (!isId(id)) throw new RoleError('not_found');
  const [row] = await tx
    .select()
    .from(licensedRole)
    .where(and(eq(licensedRole.id, id), isNull(licensedRole.archivedAt)))
    .for('update');
  if (!row) throw new RoleError('not_found');
  return row;
}

export async function updateLicensedRole(db: Db, actor: Actor, id: string, input: unknown) {
  const data = parse(licensedRoleInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadRole(tx, id);
    await assertUsable(tx, data);
    try {
      await tx
        .update(licensedRole)
        .set({ name: data.name, legalEntityId: data.legalEntityId })
        .where(eq(licensedRole.id, id));
      const req = await setRequirements(tx, actor, id, data.requiredTypeIds);
      const before = {
        name: current.name,
        legalEntityId: current.legalEntityId,
        requiredTypeIds: req.before,
      };
      const after = {
        name: data.name,
        legalEntityId: data.legalEntityId,
        requiredTypeIds: req.after,
      };
      const changed = (Object.keys(after) as (keyof typeof after)[]).filter(
        (k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]),
      );
      if (changed.length) {
        await recordAudit(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: 'licensed_role.updated',
          entityType: 'licensed_role',
          entityId: id,
          before: Object.fromEntries(changed.map((k) => [k, before[k]])),
          after: Object.fromEntries(changed.map((k) => [k, after[k]])),
        });
      }
    } catch (e) {
      if (pgCode(e) === '23505') throw new RoleError('duplicate');
      throw e;
    }
  });
}

/** Archives a role with no current holders (end their assignments first). */
export async function archiveLicensedRole(db: Db, actor: Actor, id: string) {
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadRole(tx, id);
    const [holder] = await tx
      .select({ id: roleAssignment.id })
      .from(roleAssignment)
      .where(
        and(
          eq(roleAssignment.roleId, id),
          isNull(roleAssignment.endsOn),
          isNull(roleAssignment.archivedAt),
        ),
      )
      .limit(1);
    if (holder) throw new RoleError('in_use');
    await tx.update(licensedRole).set({ archivedAt: new Date() }).where(eq(licensedRole.id, id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'licensed_role.archived',
      entityType: 'licensed_role',
      entityId: id,
      before: { name: current.name },
    });
  });
}

/** Active roles with their required types and how many people hold each now. */
export async function listLicensedRoles(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const roles = await tx
      .select({
        id: licensedRole.id,
        name: licensedRole.name,
        legalEntityId: licensedRole.legalEntityId,
        legalEntityName: legalEntity.name,
      })
      .from(licensedRole)
      .leftJoin(legalEntity, eq(legalEntity.id, licensedRole.legalEntityId))
      .where(isNull(licensedRole.archivedAt))
      .orderBy(asc(licensedRole.name));
    const ids = roles.map((r) => r.id);
    const [requirements, holders] = await Promise.all([
      activeRequirements(tx, ids),
      ids.length
        ? tx
            .select({ roleId: roleAssignment.roleId })
            .from(roleAssignment)
            .where(
              and(
                inArray(roleAssignment.roleId, ids),
                isNull(roleAssignment.endsOn),
                isNull(roleAssignment.archivedAt),
              ),
            )
        : [],
    ]);
    return roles.map((r) => ({
      ...r,
      required: requirements
        .filter((q) => q.roleId === r.id)
        .map((q) => ({ id: q.certificationTypeId, name: q.typeName })),
      holderCount: holders.filter((h) => h.roleId === r.id).length,
    }));
  });
}

// ---------------------------------------------------------------- assignments

async function personLicenses(tx: Tx, personIds: string[]) {
  if (personIds.length === 0) return [];
  return tx
    .select({
      personId: staffLicense.personId,
      certificationTypeId: staffLicense.certificationTypeId,
      expiresOn: staffLicense.expiresOn,
    })
    .from(staffLicense)
    .where(and(inArray(staffLicense.personId, personIds), isNull(staffLicense.archivedAt)));
}

export const assignRoleInput = z.object({
  roleId: z.uuid(),
  startsOn: z.iso.date(),
  /** Set when the person saving has seen the warning and assigns anyway. */
  confirmUnlicensed: z
    .union([z.boolean(), z.literal('on'), z.literal('true'), z.literal('')])
    .optional()
    .transform((v) => v === true || v === 'on' || v === 'true'),
  reason: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable()
    .transform((v) => v || null),
});

/**
 * Assigns a person to a licensed role from a date. When a required license is
 * missing, the first try fails with 'unlicensed' (and the missing type names);
 * the person saving can then confirm with a reason, which is stored and audited.
 */
export async function assignRole(
  db: Db,
  actor: Actor,
  personId: string,
  input: unknown,
  today: CivilDate,
) {
  if (!isId(personId)) throw new RoleError('not_found');
  const data = parse(assignRoleInput, input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const [p] = await tx
      .select({ id: person.id, legalEntityId: person.legalEntityId })
      .from(person)
      .where(and(eq(person.id, personId), isNull(person.archivedAt)))
      .for('update');
    if (!p) throw new RoleError('not_found');
    const role = await loadRole(tx, data.roleId);
    const requirements = await activeRequirements(tx, [role.id]);
    const licenses = await personLicenses(tx, [personId]);
    // Checked on the start date when it is in the future, else today.
    const on = data.startsOn > today ? data.startsOn : today;
    const check = checkRoleLicenses(
      requirements.map((r) => r.certificationTypeId),
      licenses,
      on,
    );
    const missingNames = requirements
      .filter((r) => check.missing.includes(r.certificationTypeId))
      .map((r) => r.typeName);
    if (check.missing.length && !data.confirmUnlicensed) {
      throw new RoleError('unlicensed', missingNames);
    }
    if (check.missing.length && !data.reason) throw new RoleError('reason', missingNames);
    try {
      const [row] = await tx
        .insert(roleAssignment)
        .values({
          tenantId: actor.tenantId,
          personId,
          roleId: role.id,
          startsOn: data.startsOn,
          unlicensedReason: check.missing.length ? data.reason : null,
          createdBy: actor.userId,
        })
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'role_assignment.created',
        entityType: 'role_assignment',
        entityId: row!.id,
        after: {
          personId,
          roleId: role.id,
          startsOn: data.startsOn,
          licensed: check.missing.length === 0,
          ...(check.missing.length
            ? { missingTypeIds: check.missing, unlicensedReason: data.reason }
            : {}),
        },
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new RoleError('duplicate');
      throw e;
    }
  });
}

/** Ends a current assignment on a date (the person left the role). */
export async function endRoleAssignment(db: Db, actor: Actor, id: string, endsOn: string) {
  if (!isId(id)) throw new RoleError('not_found');
  if (!z.iso.date().safeParse(endsOn).success) throw new RoleError('invalid');
  return withTenant(db, actor.tenantId, async (tx) => {
    const [row] = await tx
      .select()
      .from(roleAssignment)
      .where(
        and(
          eq(roleAssignment.id, id),
          isNull(roleAssignment.endsOn),
          isNull(roleAssignment.archivedAt),
        ),
      )
      .for('update');
    if (!row) throw new RoleError('not_found');
    if (endsOn < row.startsOn) throw new RoleError('dates');
    await tx.update(roleAssignment).set({ endsOn }).where(eq(roleAssignment.id, id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'role_assignment.ended',
      entityType: 'role_assignment',
      entityId: id,
      before: { endsOn: null },
      after: { personId: row.personId, roleId: row.roleId, endsOn },
    });
  });
}

export interface AssignmentView {
  id: string;
  personId: string;
  personName: string;
  roleId: string;
  roleName: string;
  startsOn: CivilDate;
  endsOn: CivilDate | null;
  unlicensedReason: string | null;
  /** Names of required types with no valid license today. */
  missing: string[];
  /** Required licenses that expire on or before the window end. */
  expiring: { typeName: string; expiresOn: CivilDate }[];
}

async function assignmentViews(
  tx: Tx,
  where: ReturnType<typeof and>,
  today: CivilDate,
  until: CivilDate | null,
): Promise<AssignmentView[]> {
  const rows = await tx
    .select({
      id: roleAssignment.id,
      personId: roleAssignment.personId,
      personName: person.fullName,
      roleId: roleAssignment.roleId,
      roleName: licensedRole.name,
      startsOn: roleAssignment.startsOn,
      endsOn: roleAssignment.endsOn,
      unlicensedReason: roleAssignment.unlicensedReason,
    })
    .from(roleAssignment)
    .innerJoin(person, eq(person.id, roleAssignment.personId))
    .innerJoin(licensedRole, eq(licensedRole.id, roleAssignment.roleId))
    .where(where)
    .orderBy(asc(licensedRole.name), asc(person.fullName));
  const [requirements, licenses] = await Promise.all([
    activeRequirements(tx, [...new Set(rows.map((r) => r.roleId))]),
    personLicenses(tx, [...new Set(rows.map((r) => r.personId))]),
  ]);
  const typeName = new Map(requirements.map((q) => [q.certificationTypeId, q.typeName]));
  return rows.map((r) => {
    const check: RoleLicenseCheck = checkRoleLicenses(
      requirements.filter((q) => q.roleId === r.roleId).map((q) => q.certificationTypeId),
      licenses.filter((l) => l.personId === r.personId),
      today,
      until,
    );
    return {
      ...r,
      missing: check.missing.map((id) => typeName.get(id) ?? id),
      expiring: check.expiring.map((e) => ({
        typeName: typeName.get(e.certificationTypeId) ?? e.certificationTypeId,
        expiresOn: e.expiresOn,
      })),
    };
  });
}

/** One person's role assignments, current first, each checked today. */
export async function listPersonAssignments(
  db: Db,
  tenantId: string,
  personId: string,
  today: CivilDate,
) {
  if (!isId(personId)) return [];
  return withTenant(db, tenantId, async (tx) => {
    const views = await assignmentViews(
      tx,
      and(eq(roleAssignment.personId, personId), isNull(roleAssignment.archivedAt)),
      today,
      null,
    );
    return views.sort((a, b) => Number(a.endsOn !== null) - Number(b.endsOn !== null));
  });
}

/** Expiry windows offered on the at-risk page, in days. A view filter, not a rule. */
export const RISK_WINDOWS = [30, 60, 90, 180] as const;

/**
 * People at risk (S4.3): current holders missing a required valid license,
 * current holders whose required license expires within `withinDays`, and
 * active roles nobody holds.
 */
export async function peopleAtRisk(db: Db, tenantId: string, today: CivilDate, withinDays: number) {
  const until = addDays(today, withinDays);
  return withTenant(db, tenantId, async (tx) => {
    const current = await assignmentViews(
      tx,
      and(
        isNull(roleAssignment.endsOn),
        isNull(roleAssignment.archivedAt),
        isNull(person.archivedAt),
        isNull(licensedRole.archivedAt),
      ),
      today,
      until,
    );
    const roles = await tx
      .select({ id: licensedRole.id, name: licensedRole.name })
      .from(licensedRole)
      .where(isNull(licensedRole.archivedAt))
      .orderBy(asc(licensedRole.name));
    const held = new Set(current.map((a) => a.roleId));
    return {
      unlicensed: current.filter((a) => a.missing.length > 0),
      expiring: current.filter((a) => a.missing.length === 0 && a.expiring.length > 0),
      vacant: roles.filter((r) => !held.has(r.id)),
      until,
    };
  });
}

/** Active roles for the assign form. */
export async function roleOptions(db: Db, tenantId: string) {
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({ id: licensedRole.id, name: licensedRole.name })
      .from(licensedRole)
      .where(isNull(licensedRole.archivedAt))
      .orderBy(asc(licensedRole.name)),
  );
}
