/**
 * @rcms/db: database access. Schema, migrations, RLS policies and seed
 * scripts arrive from S1.1. Hosting decision: docs/adr/0001.
 */
export { createDb } from './client';
export { isTransactionPooler, readDbEnv, type DbEnv } from './env';
