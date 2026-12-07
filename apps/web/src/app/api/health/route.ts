import { createDb } from '@rcms/db';

export const dynamic = 'force-dynamic';

/** Liveness and database reachability for Vercel and uptime checks. Returns no configuration details. */
export async function GET() {
  if (!process.env.DATABASE_URL) {
    return Response.json({ ok: true, database: 'not configured' });
  }
  const { sql } = createDb();
  try {
    await sql`select 1`;
    return Response.json({ ok: true, database: 'reachable' });
  } catch {
    return Response.json({ ok: false, database: 'unreachable' }, { status: 503 });
  } finally {
    await sql.end();
  }
}
