import {
  jakartaToday,
  obligationCode,
  pageOf,
  paginate,
  REPORT_KINDS,
  RISK_RATINGS,
  UPCOMING_WINDOWS,
} from '@rcms/core';
import { FolderArchive } from 'lucide-react';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Pager } from '@/components/pager';
import { requirePermission } from '@/lib/authorize';
import { NO_DEPARTMENT } from '@/lib/dashboard/service';
import { getDb } from '@/lib/db';
import { obligationFormOptions } from '@/lib/obligations/service';
import {
  getReport,
  parseReportParams,
  REPORT_EXPORT_LIMIT,
  REPORT_SCREEN_LIMIT,
} from '@/lib/reports/service';
import { searchKey } from '@/lib/search-key';
import { RiskBadge } from '../obligations/badges';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

const field = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
const PARAMS = ['report', 'window', 'department', 'pic', 'risk'] as const;

/** Overdue and upcoming reports (M8, S6.2), with CSV and PDF export. */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Partial<Record<(typeof PARAMS)[number] | 'page' | 'size', string>>>;
}) {
  const session = await requirePermission('report.export');
  const params = await searchParams;
  const p = parseReportParams(params);
  const today = jakartaToday(new Date());
  const db = getDb();
  const [t, tPack, tObl, format, report, options] = await Promise.all([
    getTranslations('reports'),
    getTranslations('evidencePack'),
    getTranslations('obligations'),
    getFormatter(),
    getReport(db, session.tenantId, p, today),
    obligationFormOptions(db, session.tenantId),
  ]);
  const pg = paginate(report.rows.length, params.page, params.size);
  const day = (d: string) =>
    format.dateTime(new Date(`${d}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
  const exportQuery = new URLSearchParams(
    Object.entries({
      report: p.kind,
      window: p.kind === 'upcoming' ? String(p.window) : undefined,
      department: p.departmentId,
      pic: p.picUserId,
      risk: p.risk,
    }).filter((e): e is [string, string] => Boolean(e[1])),
  ).toString();
  const filtered = PARAMS.some((k) => params[k]);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        icon={NAV_ICONS.reports}
        title={t('title')}
        intro={t('intro')}
        actions={
          <Link
            href="/reports/evidence-pack"
            className="flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm"
          >
            <FolderArchive aria-hidden="true" className="size-4" />
            {tPack('link')}
          </Link>
        }
      />

      <form key={searchKey(params)} className="mt-6 flex flex-wrap items-end gap-3" role="search">
        {params.size ? <input type="hidden" name="size" value={params.size} /> : null}
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.report')}
          <select name="report" defaultValue={p.kind} className={field}>
            {REPORT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.window')}
          <select name="window" defaultValue={String(p.window)} className={field}>
            {UPCOMING_WINDOWS.map((w) => (
              <option key={w} value={w}>
                {t('filters.windowDays', { days: w })}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.department')}
          <select name="department" defaultValue={p.departmentId ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {options.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
            <option value={NO_DEPARTMENT}>{t('filters.noDepartment')}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.pic')}
          <select name="pic" defaultValue={p.picUserId ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {options.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.risk')}
          <select name="risk" defaultValue={p.risk ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {RISK_RATINGS.map((r) => (
              <option key={r} value={r}>
                {tObl(`risks.${r}`)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm"
        >
          {t('filters.apply')}
        </button>
        {filtered ? (
          <Link href="/reports" className="py-2 text-sm text-slate-600 underline">
            {t('filters.clear')}
          </Link>
        ) : null}
      </form>

      <section className="mt-6 rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="text-lg font-semibold">{t(`kinds.${p.kind}`)}</h2>
        <p className="mt-1 text-sm text-slate-600">{t(`kindHints.${p.kind}`)}</p>
        <p className="mt-2 text-sm text-slate-700">
          {t('asOf', { date: day(today) })} ·{' '}
          {report.range.from
            ? t('range', { from: day(report.range.from), to: day(report.range.to) })
            : t('rangeOverdue', { date: day(today) })}{' '}
          · <strong>{t('total', { count: report.rows.length })}</strong>
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <a
            href={`/reports/export?${exportQuery}&format=csv`}
            className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm text-white"
          >
            {t('export.csv')}
          </a>
          <a
            href={`/reports/export?${exportQuery}&format=pdf`}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm"
          >
            {t('export.pdf')}
          </a>
          <p className="text-xs text-slate-500">
            {t('export.hint', { limit: REPORT_EXPORT_LIMIT })}
          </p>
        </div>
      </section>

      {report.rows.length === 0 ? (
        <p className="mt-6 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
          {t('empty')}
        </p>
      ) : (
        <>
          <h3 className="mt-6 text-base font-semibold">{t('summary')}</h3>
          <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-2 font-medium">{t('columns.department')}</th>
                  <th className="px-4 py-2 text-right font-medium">{t('columns.count')}</th>
                  <th className="px-4 py-2 text-right font-medium">{t('columns.highRisk')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.groups.map((g) => (
                  <tr key={g.departmentId ?? 'none'}>
                    <td className="px-4 py-2">{g.departmentName ?? t('noDepartment')}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{g.count}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{g.highRisk}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {report.truncated ? (
            <p className="mt-4 text-sm text-amber-800">
              {t('truncated', { limit: REPORT_SCREEN_LIMIT, exportLimit: REPORT_EXPORT_LIMIT })}
            </p>
          ) : null}
          <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-2 font-medium">{t('columns.due')}</th>
                  <th className="px-4 py-2 font-medium">{t('columns.days')}</th>
                  <th className="px-4 py-2 font-medium">{t('columns.obligation')}</th>
                  <th className="px-4 py-2 font-medium">{t('columns.department')}</th>
                  <th className="px-4 py-2 font-medium">{t('columns.pic')}</th>
                  <th className="px-4 py-2 font-medium">{t('columns.risk')}</th>
                  <th className="px-4 py-2 font-medium">{t('columns.status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageOf(report.rows, pg).map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="px-4 py-2 whitespace-nowrap">{r.dueOn ? day(r.dueOn) : '—'}</td>
                    <td
                      className={`px-4 py-2 whitespace-nowrap ${r.daysUntil !== null && r.daysUntil < 0 ? 'font-medium text-red-800' : 'text-slate-700'}`}
                    >
                      {r.daysUntil === null
                        ? '—'
                        : r.daysUntil < 0
                          ? t('daysOverdue', { days: -r.daysUntil })
                          : t('daysLeft', { days: r.daysUntil })}
                    </td>
                    <td className="px-4 py-2">
                      <Link
                        href={`/obligations/${r.obligationId}`}
                        className="text-sky-800 underline"
                      >
                        {obligationCode(r.number)}
                      </Link>{' '}
                      {r.title}
                    </td>
                    <td className="px-4 py-2">{r.departmentName ?? t('noDepartment')}</td>
                    <td className="px-4 py-2">{r.picName ?? t('noPic')}</td>
                    <td className="px-4 py-2">
                      <RiskBadge risk={r.riskRating} label={tObl(`risks.${r.riskRating}`)} />
                    </td>
                    <td className="px-4 py-2">{tObl(`occurrences.statuses.${r.status}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager pagination={pg} path="/reports" params={params} />
        </>
      )}
    </div>
  );
}
