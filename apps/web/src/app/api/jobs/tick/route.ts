import { timingSafeEqual } from 'node:crypto';

export const dynamic = 'force-dynamic';

function authorized(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * Called by Supabase Cron (docs/adr/0001). Reminder and escalation jobs are
 * registered here from S3; the logic itself lives in @rcms/core.
 */
export async function POST(request: Request) {
  if (!authorized(request.headers.get('authorization'))) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  return Response.json({ ok: true, ran: [] });
}
