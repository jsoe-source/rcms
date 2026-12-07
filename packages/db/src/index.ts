/**
 * @rcms/db: database access. Hosting decision: docs/adr/0001.
 * Tenant isolation design: docs/adr/0002.
 */
export { createDb } from './client';
export { isTransactionPooler, readDbEnv, type DbEnv } from './env';
export { isProvisionedEmail, resolveIdentity, type Identity, type MemberRole } from './identity';
export * as schema from './schema';
export { withSystem, withTenant, type Db, type Tx } from './tenant';
