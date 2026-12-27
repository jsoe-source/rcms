import {
  eventCode,
  jakartaToday,
  monthGrid,
  obligationCode,
  parseMonth,
  shiftMonth,
} from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { z } from 'zod';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { calendarEntries, type CalendarEntry } from '@/lib/events/calendar';
import { eventFormOptions } from '@/lib/events/service';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

const field = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
const tone: Record<CalendarEntry['type'], string> = {
  event: 'bg-slate-100 text-slate-800',
  response: 'bg-amber-100 text-amber-900',
  deadline: 'bg-sky-100 text-sky-900',
};

/** The regulator calendar (M9, S5.3): one month of regulator-facing dates. */
export default async function RegulatorCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; issuer?: string }>;
}) {
  const session = await requirePermission('obligation.read');
  const params = await searchParams;
  const today = jakartaToday(new Date());
  const month = parseMonth(params.month) ?? today.slice(0, 7);
  const issuerId = z.uuid().safeParse(params.issuer).success ? params.issuer : undefined;
  const weeks = monthGrid(month);
  const db = getDb();
  const [t, format, entries, options] = await Promise.all([
    getTranslations('events'),
    getFormatter(),
    calendarEntries(db, session.tenantId, weeks[0]![0]!, weeks.at(-1)![6]!, issuerId),
    eventFormOptions(db, session.tenantId),
  ]);
  const byDate = new Map<string, CalendarEntry[]>();
  for (const e of entries) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
  const monthLabel = format.dateTime(new Date(`${month}-15T12:00:00Z`), {
    month: 'long',
    year: 'numeric',
  });
  const weekday = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { weekday: 'short' });
  const link = (m: string) => `/events/calendar?month=${m}${issuerId ? `&issuer=${issuerId}` : ''}`;
  const entry = (e: CalendarEntry) => {
    const href = e.type === 'deadline' ? `/obligations/${e.id}` : `/events/${e.id}`;
    const code = e.type === 'deadline' ? obligationCode(e.number) : eventCode(e.number);
    const what =
      e.type === 'event'
        ? t(`kinds.${e.kind}`)
        : e.type === 'response'
          ? t('calendar.responseDue')
          : t('calendar.deadline');
    return (
      <li key={`${e.type}-${e.id}`}>
        <Link
          href={href}
          title={`${code} · ${e.title}`}
          className={`block truncate rounded px-1.5 py-0.5 text-xs ${tone[e.type]}`}
        >
          {e.regulator} · {what}: {e.title}
        </Link>
      </li>
    );
  };

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        icon={NAV_ICONS.events}
        back={{ href: '/events', label: t('back') }}
        title={t('calendar.title')}
        intro={t('calendar.intro')}
      />

      <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href={link(shiftMonth(month, -1))}
            className="rounded-md border px-3 py-1.5 text-sm"
          >
            ← {t('calendar.previous')}
          </Link>
          <h2 className="text-lg font-semibold">{monthLabel}</h2>
          <Link href={link(shiftMonth(month, 1))} className="rounded-md border px-3 py-1.5 text-sm">
            {t('calendar.next')} →
          </Link>
          {month !== today.slice(0, 7) ? (
            <Link href={link(today.slice(0, 7))} className="text-sm underline">
              {t('calendar.today')}
            </Link>
          ) : null}
        </div>
        <form className="flex items-end gap-2">
          <input type="hidden" name="month" value={month} />
          <label className="flex flex-col gap-1 text-xs text-slate-500">
            {t('fields.regulator')}
            <select name="issuer" defaultValue={issuerId ?? ''} className={field}>
              <option value="">{t('calendar.allRegulators')}</option>
              {options.issuers.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.shortName ?? i.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm text-white"
          >
            {t('filters.apply')}
          </button>
        </form>
      </div>

      <div className="mt-3 flex flex-wrap gap-3 text-xs">
        {(['event', 'response', 'deadline'] as const).map((k) => (
          <span key={k} className={`rounded px-1.5 py-0.5 ${tone[k]}`}>
            {t(`calendar.legend.${k}`)}
          </span>
        ))}
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[56rem] table-fixed border-collapse text-sm">
          <thead>
            <tr>
              {weeks[0]!.map((d) => (
                <th key={d} className="px-2 py-1 text-left text-xs font-medium text-slate-500">
                  {weekday(d)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0]}>
                {week.map((d) => {
                  const items = byDate.get(d) ?? [];
                  const outside = !d.startsWith(month);
                  return (
                    <td
                      key={d}
                      className={`h-28 border border-slate-200 p-1 align-top ${
                        outside ? 'bg-slate-50 text-slate-400' : 'bg-white'
                      }`}
                    >
                      <span
                        className={`text-xs ${d === today ? 'rounded bg-slate-900 px-1 text-white' : ''}`}
                      >
                        {Number(d.slice(8))}
                      </span>
                      {items.length ? (
                        <ul className="mt-1 space-y-0.5">{items.map(entry)}</ul>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {entries.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">{t('calendar.empty')}</p>
      ) : null}
    </div>
  );
}
