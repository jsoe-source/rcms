/**
 * Idempotent building blocks for provisioning and seeding. Each `ensure*`
 * returns the existing row when it is already there, otherwise creates it and
 * writes an audit event in the same transaction. Call inside withSystem().
 * The system acts here, so every audit event has actorUserId null.
 */
import { recordAudit } from '@rcms/audit';
import { schema, type Tx } from '@rcms/db';
import { and, eq, sql } from 'drizzle-orm';

const { appUser, department, legalEntity, membership, tenant } = schema;

export type Sector = (typeof schema.sectorEnum.enumValues)[number];
export type MemberRole = (typeof schema.memberRoleEnum.enumValues)[number];

const audit = (
  tx: Tx,
  tenantId: string,
  action: string,
  entityType: string,
  entityId: string,
  after: Record<string, unknown>,
) => recordAudit(tx, { tenantId, actorUserId: null, action, entityType, entityId, after });

export async function ensureTenant(tx: Tx, input: { name: string; slug: string }) {
  const [existing] = await tx.select().from(tenant).where(eq(tenant.slug, input.slug));
  if (existing) return existing;
  const [t] = await tx.insert(tenant).values(input).returning();
  await audit(tx, t!.id, 'tenant.provisioned', 'tenant', t!.id, { name: t!.name, slug: t!.slug });
  return t!;
}

export async function ensureLegalEntity(
  tx: Tx,
  tenantId: string,
  input: { name: string; sector: Sector; regulators: string[] },
) {
  const [existing] = await tx
    .select()
    .from(legalEntity)
    .where(and(eq(legalEntity.tenantId, tenantId), eq(legalEntity.name, input.name)));
  if (existing) return existing;
  const [e] = await tx
    .insert(legalEntity)
    .values({ tenantId, ...input })
    .returning();
  await audit(tx, tenantId, 'legal_entity.created', 'legal_entity', e!.id, input);
  return e!;
}

export async function ensureDepartment(
  tx: Tx,
  tenantId: string,
  legalEntityId: string,
  name: string,
) {
  const [existing] = await tx
    .select()
    .from(department)
    .where(and(eq(department.legalEntityId, legalEntityId), eq(department.name, name)));
  if (existing) return existing;
  const [d] = await tx.insert(department).values({ tenantId, legalEntityId, name }).returning();
  await audit(tx, tenantId, 'department.created', 'department', d!.id, { legalEntityId, name });
  return d!;
}

/** app_user is global; its creation is recorded in the tenant it is being added to. */
export async function ensureUser(
  tx: Tx,
  tenantId: string,
  input: { email: string; fullName: string },
) {
  const email = input.email.trim().toLowerCase();
  const [existing] = await tx
    .select()
    .from(appUser)
    .where(sql`lower(${appUser.email}) = ${email}`);
  if (existing) return existing;
  const [u] = await tx.insert(appUser).values({ email, fullName: input.fullName }).returning();
  await audit(tx, tenantId, 'app_user.created', 'app_user', u!.id, {
    email: u!.email,
    fullName: u!.fullName,
  });
  return u!;
}

/** Adds the membership if missing. An existing membership keeps its role. */
export async function ensureMembership(
  tx: Tx,
  tenantId: string,
  input: { userId: string; role: MemberRole; departmentId?: string | null },
) {
  const [m] = await tx
    .insert(membership)
    .values({ tenantId, ...input })
    .onConflictDoNothing({ target: [membership.tenantId, membership.userId] })
    .returning();
  if (m) {
    await audit(tx, tenantId, 'membership.created', 'membership', m.id, {
      userId: m.userId,
      role: m.role,
      departmentId: m.departmentId,
    });
  }
  return m ?? null;
}
