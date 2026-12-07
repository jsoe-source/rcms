/**
 * Identity lookup for sign-in: maps a Supabase Auth user to the RCMS user and
 * their memberships. Lives above @rcms/db and @rcms/audit because linking an
 * account is a write that must be audited in the same transaction.
 */
import { recordAudit } from '@rcms/audit';
import { type Db, schema, withSystem } from '@rcms/db';
import { and, eq, isNull, sql } from 'drizzle-orm';

const { appUser, membership, tenant } = schema;

export type MemberRole = (typeof membership.$inferSelect)['role'];

export interface Identity {
  user: { id: string; email: string; fullName: string };
  memberships: { tenantId: string; tenantName: string; role: MemberRole }[];
}

const normalize = (email: string) => email.trim().toLowerCase();

/**
 * True when an active RCMS user exists for this email. Used before sending a
 * magic link so only provisioned people get sign-in emails.
 * withSystem: identity lookup happens before any tenant is chosen.
 */
export async function isProvisionedEmail(db: Db, email: string): Promise<boolean> {
  const rows = await withSystem(db, (tx) =>
    tx
      .select({ id: appUser.id })
      .from(appUser)
      .where(and(sql`lower(${appUser.email}) = ${normalize(email)}`, isNull(appUser.archivedAt)))
      .limit(1),
  );
  return rows.length > 0;
}

/**
 * Maps a Supabase Auth user to the RCMS user and their active memberships.
 * On first sign-in the auth user id is linked by verified email. Returns null if
 * no active RCMS user matches, or if the email is already linked to a different
 * auth account (never re-link silently).
 * withSystem: runs before a tenant is chosen and reads only this user's own rows.
 */
export async function resolveIdentity(
  db: Db,
  auth: { authUserId: string; email: string | null | undefined },
): Promise<Identity | null> {
  return withSystem(db, async (tx) => {
    let linked = false;
    let [user] = await tx
      .select({ id: appUser.id, email: appUser.email, fullName: appUser.fullName })
      .from(appUser)
      .where(and(eq(appUser.authUserId, auth.authUserId), isNull(appUser.archivedAt)))
      .limit(1);

    if (!user && auth.email) {
      // First sign-in: link by email, only if not linked to another auth account yet.
      [user] = await tx
        .update(appUser)
        .set({ authUserId: auth.authUserId })
        .where(
          and(
            sql`lower(${appUser.email}) = ${normalize(auth.email)}`,
            isNull(appUser.authUserId),
            isNull(appUser.archivedAt),
          ),
        )
        .returning({ id: appUser.id, email: appUser.email, fullName: appUser.fullName });
      linked = Boolean(user);
    }
    if (!user) return null;

    const memberships = await tx
      .select({ tenantId: tenant.id, tenantName: tenant.name, role: membership.role })
      .from(membership)
      .innerJoin(tenant, eq(tenant.id, membership.tenantId))
      .where(
        and(
          eq(membership.userId, user.id),
          isNull(membership.archivedAt),
          isNull(tenant.archivedAt),
        ),
      )
      .orderBy(tenant.name);

    if (linked) {
      // app_user is shared across tenants, so the link is recorded in each tenant's trail.
      for (const m of memberships) {
        await recordAudit(tx, {
          tenantId: m.tenantId,
          actorUserId: user.id,
          action: 'app_user.auth_linked',
          entityType: 'app_user',
          entityId: user.id,
          before: { authUserId: null },
          after: { authUserId: auth.authUserId },
        });
      }
    }

    return { user, memberships };
  });
}
