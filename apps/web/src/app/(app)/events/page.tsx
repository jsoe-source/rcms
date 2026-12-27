import {
  can,
  EVENT_KINDS,
  EVENT_STATUSES,
  eventCode,
  jakartaToday,
  pageOf,
  paginate,
} from '@rcms/core';
import { Plus } from 'lucide-react';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { eventFormOptions, listEvents, parseEventFilters } from '@/lib/events/service';
import { searchKey } from '@/lib/search-key';
import { Pager } from '@/components/pager';
import { ResponseCountdown } from './countdown';
import { EventStatusBadge } from './status-badge';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

const field = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
const PARAMS = [
  'q',
  'kind',
  'status',
  'response',
  'issuer',
  'entity',
  'pic',
  'from',
  'to',
] as const;

/** The regulator interaction log (M9, S5.1). */
export default async function EventsPage({
  searchParams,
}: {
  searchParams: Promise<Partial<Record<(typeof PARAMS)[number] | 'page' | 'size', string>>>;
}) {
  const session = await requirePermission('obligation.read');
  const params = await searchParams;
  const filters = parseEventFilters(params);
  const filtered = PARAMS.some((p) => params[p]);
  const db = getDb();
  const today = jakartaToday(new Date());
  const [t, format, rows, options] = await Promise.all([
    getTranslations('events'),
    getFormatter(),
    listEvents(db, session.tenantId, filters, today),
    eventFormOptions(db, session.tenantId),
  ]);
  const pg = paginate(rows.length, params.page, params.size);
  const date = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' });
  const label = (text: string, control: React.ReactNode) => (
    <label className="flex flex-col gap-1 text-xs text-slate-500">
      {text}
      {control}
    </label>
  );

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        icon={NAV_ICONS.events}
        title={t('title')}
        intro={t('intro')}
        actions={
          <div className="flex items-center gap-3">
            <Link href="/events/calendar" className="text-sm text-sky-800 underline">
              {t('calendar.title')}
            </Link>
            {can(session.role, 'obligation.write') ? (
              <Link
                href="/events/new"
                className="flex items-center gap-2 rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white"
              >
                <Plus aria-hidden="true" className="size-4" />
                {t('new')}
              </Link>
            ) : null}
          </div>
        }
      />

      <form
        key={searchKey(params)}
        className="mt-6 flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-4"
      >
        {params.size ? <input type="hidden" name="size" value={params.size} /> : null}
        {label(
          t('filters.words'),
          <input
            name="q"
            defaultValue={filters.q ?? ''}
            placeholder={t('filters.placeholder')}
            className={`${field} w-64`}
          />,
        )}
        {label(
          t('fields.kind'),
          <select name="kind" defaultValue={filters.kind ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {EVENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k}`)}
              </option>
            ))}
          </select>,
        )}
        {label(
          t('fields.status'),
          <select name="status" defaultValue={filters.status ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            <option value="not_closed">{t('filters.notClosed')}</option>
            {EVENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`statuses.${s}`)}
              </option>
            ))}
          </select>,
        )}
        {label(
          t('filters.response'),
          <select name="response" defaultValue={filters.response ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            <option value="set">{t('filters.responseSet')}</option>
            <option value="overdue">{t('filters.responseOverdue')}</option>
          </select>,
        )}
        {label(
          t('fields.regulator'),
          <select name="issuer" defaultValue={filters.issuer ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {options.issuers.map((i) => (
              <option key={i.id} value={i.id}>
                {i.shortName ?? i.name}
              </option>
            ))}
          </select>,
        )}
        {options.entities.length > 1
          ? label(
              t('fields.legalEntity'),
              <select name="entity" defaultValue={filters.entity ?? ''} className={field}>
                <option value="">{t('filters.any')}</option>
                {options.entities.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>,
            )
          : null}
        {label(
          t('fields.pic'),
          <select name="pic" defaultValue={filters.pic ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {options.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>,
        )}
        {label(
          t('filters.from'),
          <input name="from" type="date" defaultValue={filters.from ?? ''} className={field} />,
        )}
        {label(
          t('filters.to'),
          <input name="to" type="date" defaultValue={filters.to ?? ''} className={field} />,
        )}
        <button
          type="submit"
          className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm text-white"
        >
          {t('filters.apply')}
        </button>
        {filtered ? (
          <Link href="/events" className="text-sm text-slate-600 underline">
            {t('filters.clear')}
          </Link>
        ) : null}
      </form>

      <p className="mt-4 text-sm text-slate-500">{t('count', { count: rows.length })}</p>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">{filtered ? t('noMatch') : t('empty')}</p>
      ) : (
        <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">{t('columns.event')}</th>
                <th className="px-4 py-2 font-medium">{t('fields.kind')}</th>
                <th className="px-4 py-2 font-medium">{t('fields.regulator')}</th>
                <th className="px-4 py-2 font-medium">{t('fields.occurredOn')}</th>
                <th className="px-4 py-2 font-medium">{t('fields.pic')}</th>
                <th className="px-4 py-2 font-medium">{t('response.column')}</th>
                <th className="px-4 py-2 font-medium">{t('fields.status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageOf(rows, pg).map((e) => (
                <tr key={e.id} className="align-top">
                  <td className="px-4 py-2">
                    <span className="font-mono text-xs text-slate-500">{eventCode(e.number)}</span>
                    <Link href={`/events/${e.id}`} className="block font-medium underline">
                      {e.title}
                    </Link>
                    {e.referenceNo ? (
                      <span className="block text-xs text-slate-500">{e.referenceNo}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2 text-slate-600">{t(`kinds.${e.kind}`)}</td>
                  <td className="px-4 py-2 text-slate-600">{e.issuerShortName ?? e.issuerName}</td>
                  <td className="px-4 py-2 text-slate-600">{date(e.occurredOn)}</td>
                  <td className="px-4 py-2 text-slate-600">{e.picName ?? '—'}</td>
                  <td className="px-4 py-2 text-slate-600">
                    {e.respondByOn && e.status !== 'closed' ? (
                      <>
                        <span className="block">{date(e.respondByOn)}</span>
                        <ResponseCountdown
                          respondByOn={e.respondByOn}
                          status={e.status}
                          today={today}
                        />
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-4 py-2">
                    <EventStatusBadge status={e.status} label={t(`statuses.${e.status}`)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager pagination={pg} path="/events" params={params} />
    </div>
  );
}
