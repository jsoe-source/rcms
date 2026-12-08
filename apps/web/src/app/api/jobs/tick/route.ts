import { timingSafeEqual } from 'node:crypto';
import { getDb } from '@/lib/db';
import { runOccurrenceJob } from '@/lib/occurrences/service';

export const dynamic = 'force-dynamic';

function authorized(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * Called by Supabase Cron (docs/adr/0001). Each job is idempotent, so a repeated
 * or late tick does no harm. Reminder and escalation jobs join in S3; the date
 * logic itself lives in @rcms/core.
 */
export async function POST(request: Request) {
  if (!authorized(request.headers.get('authorization'))) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  const occurrences = await runOccurrenceJob(getDb());
  return Response.json({ ok: true, ran: [{ job: 'occurrences', ...occurrences }] });
}
