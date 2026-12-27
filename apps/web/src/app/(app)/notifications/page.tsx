import { obligationCode, pageOf, paginate } from '@rcms/core';
import { CheckCheck } from 'lucide-react';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Pager } from '@/components/pager';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { listNotifications } from '@/lib/reminders/service';
import { markAllReadAction } from './actions';
import { NotificationsIcon } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

/** The signed-in person's in-app notifications (S3.1). */
export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; size?: string }>;
}) {
  const params = await searchParams;
  const session = await requirePermission('obligation.read');
  const [t, format, rows] = await Promise.all([
    getTranslations('notifications'),
    getFormatter(),
    listNotifications(getDb(), { tenantId: session.tenantId, userId: session.user.id }, 1000),
  ]);
  const date = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'long' });
  const unread = rows.filter((r) => !r.readAt).length;
  const pg = paginate(rows.length, params.page, params.size);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        icon={NotificationsIcon}
        title={t('title')}
        intro={t('intro')}
        actions={
          unread > 0 ? (
            <form action={markAllReadAction}>
              <button
                type="submit"
                className="flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50"
              >
                <CheckCheck aria-hidden="true" className="size-4" />
                {t('markAllRead')}
              </button>
            </form>
          ) : null
        }
      />
      {rows.length === 0 ? (
        <p className="mt-8 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
          {t('empty')}
        </p>
      ) : (
        <ul className="mt-6 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
          {pageOf(rows, pg).map((n) => (
            <li
              key={n.id}
              className={`flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-sm ${
                n.kind === 'deadline_reminder' ? '' : 'border-l-4 border-red-400'
              } ${n.readAt ? '' : 'bg-sky-50'}`}
            >
              <div>
                <p>
                  {n.kind === 'deadline_reminder'
                    ? n.daysBefore === 0
                      ? t('dueToday', { date: date(n.dueOn) })
                      : t('dueIn', { days: n.daysBefore, date: date(n.dueOn) })
                    : t(`kinds.${n.kind}`, { days: n.daysOverdue ?? 0, date: date(n.dueOn) })}
                </p>
                <Link
                  href={`/obligations/${n.obligationId}`}
                  className="font-medium underline-offset-2 hover:underline"
                >
                  <span className="font-mono text-xs text-slate-500">
                    {obligationCode(n.obligationNumber)}
                  </span>{' '}
                  {n.obligationTitle}
                </Link>
              </div>
              <span className="text-right text-xs text-slate-500">
                {format.dateTime(n.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}
                {n.emailStatus ? (
                  <span className={`block ${n.emailStatus === 'failed' ? 'text-red-600' : ''}`}>
                    {t(`email.${n.emailStatus}`)}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Pager pagination={pg} path="/notifications" params={params} />
    </div>
  );
}
