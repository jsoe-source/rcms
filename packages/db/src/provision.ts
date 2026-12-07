/**
 * `pnpm db:provision`: creates a tenant with one legal entity and an admin user.
 * For setting up demo or design-partner tenants; run against rcms-dev only.
 *
 *   pnpm db:provision --tenant "PT Contoh Multifinance" --slug contoh \
 *     --sector multifinance --entity "PT Contoh Multifinance" \
 *     --admin-email you@example.com --admin-name "Your Name"
 */
import { parseArgs } from 'node:util';
import { and, eq, sql } from 'drizzle-orm';
import { createDb } from './client';
import { readDbEnv } from './env';
import { appUser, legalEntity, membership, sectorEnum, tenant } from './schema';
import { withSystem } from './tenant';

const { values } = parseArgs({
  options: {
    tenant: { type: 'string' },
    slug: { type: 'string' },
    sector: { type: 'string', default: 'multifinance' },
    entity: { type: 'string' },
    'admin-email': { type: 'string' },
    'admin-name': { type: 'string' },
  },
});

const missing = ['tenant', 'slug', 'entity', 'admin-email', 'admin-name'].filter(
  (k) => !values[k as keyof typeof values],
);
if (missing.length) {
  console.error(`Missing --${missing.join(', --')}`);
  process.exit(1);
}
const sector = values.sector as (typeof sectorEnum.enumValues)[number];
if (!sectorEnum.enumValues.includes(sector)) {
  console.error(`--sector must be one of ${sectorEnum.enumValues.join(', ')}`);
  process.exit(1);
}

const env = readDbEnv();
const { db, sql: client } = createDb(env.DATABASE_URL_DIRECT ?? env.DATABASE_URL);
const email = values['admin-email']!.trim().toLowerCase();

try {
  // withSystem: provisioning creates a tenant, which no tenant may do for itself.
  const result = await withSystem(db, async (tx) => {
    const [existingTenant] = await tx.select().from(tenant).where(eq(tenant.slug, values.slug!));
    const t =
      existingTenant ??
      (
        await tx.insert(tenant).values({ name: values.tenant!, slug: values.slug! }).returning()
      )[0]!;

    const [existingEntity] = await tx
      .select()
      .from(legalEntity)
      .where(and(eq(legalEntity.tenantId, t.id), eq(legalEntity.name, values.entity!)));
    if (!existingEntity) {
      await tx
        .insert(legalEntity)
        .values({ tenantId: t.id, name: values.entity!, sector, regulators: ['OJK'] });
    }

    const [existingUser] = await tx
      .select()
      .from(appUser)
      .where(sql`lower(${appUser.email}) = ${email}`);
    const u =
      existingUser ??
      (await tx.insert(appUser).values({ email, fullName: values['admin-name']! }).returning())[0]!;

    await tx
      .insert(membership)
      .values({ tenantId: t.id, userId: u.id, role: 'admin' })
      .onConflictDoNothing({ target: [membership.tenantId, membership.userId] });
    // TODO(S1.3): audit events for provisioning.
    return { tenant: t.slug };
  });
  console.log(`Tenant "${result.tenant}" ready; admin can now request a sign-in link.`);
} finally {
  await client.end();
}
