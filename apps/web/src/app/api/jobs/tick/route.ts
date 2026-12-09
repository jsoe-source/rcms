import { timingSafeEqual } from 'node:crypto';
import { getDb } from '@/lib/db';
import { runOccurrenceJob } from '@/lib/occurrences/service';
import { runReminderJob } from '@/lib/reminders/service';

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
 * or late tick does no harm. Reminders run after occurrences so new deadlines
 * are included; the reminder job also escalates and sends queued emails
 * (ADR 0020, 0021). Date logic lives in @rcms/core.
 */
export async function POST(request: Request) {
  if (!authorized(request.headers.get('authorization'))) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  const occurrences = await runOccurrenceJob(getDb());
  const reminders = await runReminderJob(getDb());
  return Response.json({
    ok: true,
    ran: [
      { job: 'occurrences', ...occurrences },
      { job: 'reminders', ...reminders },
    ],
  });
}
