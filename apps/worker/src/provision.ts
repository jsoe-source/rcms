/**
 * `pnpm db:provision`: creates a tenant with one legal entity and an admin user.
 * For setting up demo or design-partner tenants; run against rcms-dev only.
 *
 *   pnpm db:provision --tenant "PT Contoh Multifinance" --slug contoh \
 *     --sector multifinance --entity "PT Contoh Multifinance" \
 *     --admin-email you@example.com --admin-name "Your Name"
 */
import { parseArgs } from 'node:util';
import { createDb, readDbEnv, schema, withSystem } from '@rcms/db';
import {
  ensureLegalEntity,
  ensureMembership,
  ensureTenant,
  ensureUser,
  type Sector,
} from './setup/tenancy';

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
const sectors = schema.sectorEnum.enumValues;
const sector = values.sector as Sector;
if (!sectors.includes(sector)) {
  console.error(`--sector must be one of ${sectors.join(', ')}`);
  process.exit(1);
}

const env = readDbEnv();
const { db, sql: client } = createDb(env.DATABASE_URL_DIRECT ?? env.DATABASE_URL);

try {
  // withSystem: provisioning creates a tenant, which no tenant may do for itself.
  const slug = await withSystem(db, async (tx) => {
    const t = await ensureTenant(tx, { name: values.tenant!, slug: values.slug! });
    await ensureLegalEntity(tx, t.id, { name: values.entity!, sector, regulators: ['OJK'] });
    const u = await ensureUser(tx, t.id, {
      email: values['admin-email']!,
      fullName: values['admin-name']!,
    });
    await ensureMembership(tx, t.id, { userId: u.id, role: 'admin' });
    return t.slug;
  });
  console.log(`Tenant "${slug}" ready; admin can now request a sign-in link.`);
} finally {
  await client.end();
}
