/** Pieces shared by the dashboard and the deadline list (server components). */
import {
  isOccurrenceOverdue,
  obligationCode,
  type CivilDate,
  type DeadlineCounts,
  type GroupCounts,
} from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { DeadlineRow } from '@/lib/dashboard/service';
import { RiskBadge } from '../obligations/badges';

/** Builds a /deadlines link from filter values, skipping empty ones. */
export function deadlinesHref(params: Record<string, string | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) search.set(k, v);
  const query = search.toString();
  return query ? `/deadlines?${query}` : '/deadlines';
}

const TONE = {
  danger: 'border-red-200 bg-red-50 text-red-900',
  warn: 'border-amber-200 bg-amber-50 text-amber-900',
  info: 'border-sky-200 bg-sky-50 text-sky-900',
  plain: 'border-slate-200 bg-white text-slate-900',
} as const;

export function StatCard({
  label,
  hint,
  value,
  href,
  tone,
}: {
  label: string;
  hint: string;
  value: number;
  href: string;
  tone: keyof typeof TONE;
}) {
  return (
    <Link
      href={href}
      className={`block rounded-lg border p-4 transition hover:shadow-sm ${value > 0 ? TONE[tone] : TONE.plain}`}
    >
      <p className="text-sm font-medium">{label}</p>
      <p className="mt-1 text-3xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs opacity-75">{hint}</p>
    </Link>
  );
}

/** The four headline numbers, linking to the matching list. */
export async function CountCards({
  counts,
  link,
}: {
  counts: DeadlineCounts;
  link: Record<string, string | undefined>;
}) {
  const t = await getTranslations('home');
  const cards = [
    ['overdue', 'overdue', counts.overdue, 'danger'],
    ['within7', 'within7', counts.within7, 'warn'],
    ['within30', 'within30', counts.within30, 'info'],
    ['awaitingApproval', 'awaiting_approval', counts.awaitingApproval, 'info'],
  ] as const;
  return (
    <>
      {cards.map(([key, view, value, tone]) => (
        <StatCard
          key={key}
          label={t(`cards.${key}`)}
          hint={t(`cardHints.${key}`)}
          value={value}
          tone={tone}
          href={deadlinesHref({ ...link, view })}
        />
      ))}
      {counts.undated > 0 ? (
        <StatCard
          label={t('cards.undated')}
          hint={t('cardHints.undated')}
          value={counts.undated}
          tone="warn"
          href={deadlinesHref({ ...link, view: 'undated' })}
        />
      ) : null}
    </>
  );
}

/** Counts per department or PIC; each number links to that slice of the list. */
export async function GroupTable({
  title,
  groups,
  param,
  noneLabel,
  noneValue,
  link = {},
}: {
  title: string;
  groups: GroupCounts[];
  /** The /deadlines filter a row narrows by. */
  param: 'department' | 'pic';
  noneLabel: string;
  /** Filter value for the "no group" row; null when it cannot be filtered. */
  noneValue: string | null;
  link?: Record<string, string | undefined>;
}) {
  const t = await getTranslations('home');
  const columns = [
    ['overdue', 'overdue'],
    ['within7', 'within7'],
    ['within30', 'within30'],
    ['awaitingApproval', 'awaiting_approval'],
    ['outstanding', 'outstanding'],
  ] as const;
  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <h2 className="border-b border-slate-200 px-4 py-3 font-semibold">{title}</h2>
      {groups.length === 0 ? (
        <p className="px-4 py-6 text-sm text-slate-500">{t('groupsEmpty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">{t('columns.group')}</th>
                {columns.map(([key]) => (
                  <th key={key} className="px-3 py-2 text-right font-medium">
                    {t(`columns.${key}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {groups.map((g) => {
                const value = g.key ?? noneValue;
                return (
                  <tr key={g.key ?? 'none'}>
                    <td className="px-4 py-2">{g.label ?? noneLabel}</td>
                    {columns.map(([key, view]) => (
                      <td
                        key={key}
                        className={`px-3 py-2 text-right tabular-nums ${key === 'overdue' && g.overdue > 0 ? 'font-semibold text-red-700' : ''}`}
                      >
                        {value && g[key] > 0 ? (
                          <Link
                            href={deadlinesHref({ ...link, [param]: value, view })}
                            className="underline-offset-2 hover:underline"
                          >
                            {g[key]}
                          </Link>
                        ) : (
                          g[key]
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** A table of deadlines with the obligation, PIC, department, risk and status. */
export async function DeadlineTable({ rows, today }: { rows: DeadlineRow[]; today: CivilDate }) {
  const [t, tObl, format] = await Promise.all([
    getTranslations('deadlines'),
    getTranslations('obligations'),
    getFormatter(),
  ]);
  const date = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' });
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="px-4 py-2 font-medium">{t('columns.due')}</th>
            <th className="px-4 py-2 font-medium">{t('columns.obligation')}</th>
            <th className="px-4 py-2 font-medium">{t('columns.pic')}</th>
            <th className="px-4 py-2 font-medium">{t('columns.department')}</th>
            <th className="px-4 py-2 font-medium">{t('columns.risk')}</th>
            <th className="px-4 py-2 font-medium">{t('columns.status')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.id} className="align-top hover:bg-slate-50">
              <td className="whitespace-nowrap px-4 py-2">
                {r.dueOn ? (
                  date(r.dueOn)
                ) : (
                  <span className="text-amber-800">
                    {t('pending', { year: r.nominalOn.slice(0, 4) })}
                  </span>
                )}
              </td>
              <td className="px-4 py-2">
                <span className="mr-2 font-mono text-xs text-slate-500">
                  {obligationCode(r.number)}
                </span>
                <Link
                  href={`/obligations/${r.obligationId}`}
                  className="font-medium underline-offset-2 hover:underline"
                >
                  {r.title}
                </Link>
              </td>
              <td className="px-4 py-2 text-slate-600">{r.picName ?? '—'}</td>
              <td className="px-4 py-2 text-slate-600">{r.departmentName ?? '—'}</td>
              <td className="px-4 py-2">
                <RiskBadge risk={r.riskRating} label={tObl(`risks.${r.riskRating}`)} />
              </td>
              <td className="whitespace-nowrap px-4 py-2">
                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium">
                  {tObl(`occurrences.statuses.${r.status}`)}
                </span>
                {isOccurrenceOverdue(r, today) ? (
                  <span className="ml-2 rounded bg-red-50 px-2 py-0.5 text-xs font-medium text-red-800">
                    {tObl('occurrences.overdue')}
                  </span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
