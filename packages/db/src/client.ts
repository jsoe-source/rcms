import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { isTransactionPooler, readDbEnv } from './env';

/**
 * Creates a Drizzle client. Tenant-scoped access (`withTenant`) and the
 * non-superuser app role arrive in S1.1; until then this is for tooling only.
 */
export function createDb(url: string = readDbEnv().DATABASE_URL) {
  const sql = postgres(url, {
    // Supabase's transaction pooler cannot keep prepared statements between transactions.
    prepare: !isTransactionPooler(url),
    max: 5,
    // Migrations emit "already exists, skipping" notices; they are not errors.
    onnotice: () => {},
  });
  return { db: drizzle(sql), sql };
}
