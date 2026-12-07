/**
 * `pnpm db:check`: confirms the configured database is reachable and that
 * pgvector is available. Prints no credentials.
 */
import { createDb } from './client';
import { readDbEnv } from './env';

const { DATABASE_URL } = readDbEnv();
const { sql } = createDb(DATABASE_URL);

try {
  const [server] = await sql<
    { version: string }[]
  >`select current_setting('server_version') as version`;
  const [vector] = await sql<{ available: boolean; installed: boolean }[]>`
    select
      exists (select 1 from pg_available_extensions where name = 'vector') as available,
      exists (select 1 from pg_extension where extname = 'vector') as installed`;
  console.log(`Connected to ${new URL(DATABASE_URL).hostname} (Postgres ${server?.version}).`);
  console.log(
    `pgvector: ${vector?.installed ? 'installed' : vector?.available ? 'available, not yet enabled' : 'NOT available'}`,
  );
} finally {
  await sql.end();
}
