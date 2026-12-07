/**
 * `pnpm db:migrate`: applies pending SQL migrations from ./migrations using
 * Drizzle's migrator (journal table drizzle.__drizzle_migrations).
 * Uses DATABASE_URL_DIRECT (session pooler / direct, port 5432) when set.
 */
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createDb } from './client';
import { readDbEnv } from './env';

const env = readDbEnv();
const url = env.DATABASE_URL_DIRECT ?? env.DATABASE_URL;
const { db, sql } = createDb(url);
const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

try {
  await migrate(db, { migrationsFolder });
  console.log(`Migrations applied to ${new URL(url).hostname}.`);
} finally {
  await sql.end();
}
