/**
 * Shared setup for database integration tests. They need a disposable Postgres
 * in TEST_DATABASE_URL (CI provides one) and DROP the rcms schema first, so
 * never point TEST_DATABASE_URL at Supabase or any database with real data.
 * Test files run one at a time (vitest.config.ts) because each resets the schema.
 */
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { expect } from 'vitest';
import { createDb } from './client';

export const testDatabaseUrl = process.env.TEST_DATABASE_URL;

export async function createTestDb() {
  const url = testDatabaseUrl;
  if (!url) throw new Error('TEST_DATABASE_URL is not set');
  if (/supabase\.(co|com)/.test(url)) {
    throw new Error('TEST_DATABASE_URL must be a disposable local or CI database, not Supabase');
  }
  const handle = createDb(url);
  await handle.sql.unsafe(
    'drop schema if exists rcms cascade; drop schema if exists drizzle cascade;',
  );
  await migrate(handle.db, {
    migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)),
  });
  return handle;
}

/** Drizzle wraps driver errors as "Failed query"; the Postgres message is on `cause`. */
export async function expectDbError(promise: Promise<unknown>, pattern: RegExp) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, 'expected the database to reject the query').toBeInstanceOf(Error);
  const cause = (error as Error & { cause?: { message?: string; constraint_name?: string } }).cause;
  expect(`${cause?.message ?? (error as Error).message} ${cause?.constraint_name ?? ''}`).toMatch(
    pattern,
  );
}
