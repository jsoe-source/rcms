import { type EventStatus, responseCountdown } from '@rcms/core';
import { getTranslations } from 'next-intl/server';

/** "Due in 5 days" or "Overdue by 2 days" for an event's response deadline (S5.2). */
export async function ResponseCountdown({
  respondByOn,
  status,
  today,
}: {
  respondByOn: string | null;
  status: EventStatus;
  today: string;
}) {
  const t = await getTranslations('events.response');
  const c = responseCountdown(respondByOn, status, today);
  if (c.state === 'none' || c.state === 'closed') return null;
  const tone =
    c.state === 'overdue'
      ? 'bg-red-100 text-red-900'
      : c.days <= 3
        ? 'bg-amber-100 text-amber-900'
        : 'bg-slate-100 text-slate-700';
  return (
    <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${tone}`}>
      {c.state === 'overdue' ? t('overdue', { days: c.days }) : t('dueIn', { days: c.days })}
    </span>
  );
}
