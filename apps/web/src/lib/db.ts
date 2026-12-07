import 'server-only';
import { createDb } from '@rcms/db';

type Handle = ReturnType<typeof createDb>;
const globalForDb = globalThis as unknown as { rcmsDb?: Handle };

/** One connection pool per server instance (reused across hot reloads in dev). */
export function getDb() {
  globalForDb.rcmsDb ??= createDb();
  return globalForDb.rcmsDb.db;
}
