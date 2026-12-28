import { EVIDENCE_PACK_MAX_DAYS, obligationCode } from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { NO_DEPARTMENT } from '@/lib/dashboard/service';
import { getDb } from '@/lib/db';
import { getPackContents, packLimitLabel, parsePackParams } from '@/lib/evidence-pack/service';
import { obligationFormOptions } from '@/lib/obligations/service';
import { searchKey } from '@/lib/search-key';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

const field = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
/** Deadlines listed on screen; the pack itself holds all of them. */
const SAMPLE = 20;

/** Evidence pack (S6.3): pick a period, see what the pack holds, download the ZIP. */
export default async function EvidencePackPage({
  searchParams,
}: {
  searchParams: Promise<Partial<Record<'from' | 'to' | 'department', string>>>;
}) {
  const session = await requirePermission('report.export');
  const params = await searchParams;
  const p = parsePackParams(params);
  const db = getDb();
  const [t, tObl, format, options] = await Promise.all([
    getTranslations('evidencePack'),
    getTranslations('obligations'),
    getFormatter(),
    obligationFormOptions(db, session.tenantId),
  ]);
  const contents = p.period.ok
    ? await getPackContents(db, session.tenantId, {
        from: p.period.from,
        to: p.period.to,
        departmentId: p.departmentId,
      })
    : null;
  const day = (d: string) =>
    format.dateTime(new Date(`${d}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
  const size = (bytes: number) =>
    bytes < 1048576
      ? `${Math.ceil(bytes / 1024)} KB`
      : `${format.number(bytes / 1048576, { maximumFractionDigits: 1 })} MB`;
  const query = new URLSearchParams(
    Object.entries({
      from: p.period.from,
      to: p.period.to,
      department: p.departmentId,
    }).filter((e): e is [string, string] => Boolean(e[1])),
  ).toString();

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        icon={NAV_ICONS.reports}
        back={{ href: '/reports', label: t('backToReports') }}
        title={t('title')}
        intro={t('intro')}
      />

      <form key={searchKey(params)} className="mt-6 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.from')}
          <input type="date" name="from" defaultValue={p.period.from} className={field} required />
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.to')}
          <input type="date" name="to" defaultValue={p.period.to} className={field} required />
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
        <button
          type="submit"
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm"
        >
          {t('filters.apply')}
        </button>
        <Link href="/reports/evidence-pack" className="py-2 text-sm text-slate-600 underline">
          {t('filters.clear')}
        </Link>
      </form>

      {!p.period.ok ? (
        <p role="alert" className="mt-6 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          {t(`periodProblems.${p.period.problem}`, { days: EVIDENCE_PACK_MAX_DAYS })}
        </p>
      ) : contents ? (
        <section className="mt-6 rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="text-lg font-semibold">{t('preview.title')}</h2>
          <p className="mt-1 text-sm text-slate-600">
            {t('preview.range', { from: day(p.period.from), to: day(p.period.to) })}
          </p>
          {contents.totals.deadlines === 0 ? (
            <p className="mt-4 text-sm text-slate-500">{t('preview.empty')}</p>
          ) : (
            <>
              <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-800">
                <li>{t('preview.deadlines', { count: contents.totals.deadlines })}</li>
                <li>
                  {t('preview.files', {
                    count: contents.totals.files,
                    size: size(contents.totals.bytes),
                  })}
                </li>
                <li>{t('preview.letters', { count: contents.totals.letters })}</li>
                <li>{t('preview.ai', { count: contents.aiDecisions.length })}</li>
              </ul>
              {contents.problem ? (
                <p role="alert" className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                  {t(`sizeProblems.${contents.problem}`, {
                    limit: packLimitLabel(contents.problem),
                  })}
                </p>
              ) : (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <a
                    href={`/reports/evidence-pack/download?${query}`}
                    className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm text-white"
                  >
                    {t('download')}
                  </a>
                  <p className="max-w-2xl text-xs text-slate-500">{t('downloadHint')}</p>
                </div>
              )}

              <h3 className="mt-6 text-base font-semibold">{t('preview.sample')}</h3>
              <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2 font-medium">{t('columns.due')}</th>
                      <th className="px-4 py-2 font-medium">{t('columns.obligation')}</th>
                      <th className="px-4 py-2 font-medium">{t('columns.status')}</th>
                      <th className="px-4 py-2 text-right font-medium">{t('columns.files')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {contents.deadlines.slice(0, SAMPLE).map((d) => (
                      <tr key={d.id}>
                        <td className="px-4 py-2 whitespace-nowrap">
                          {d.dueOn ? day(d.dueOn) : `${t('pdf.undated')} (${day(d.nominalOn)})`}
                        </td>
                        <td className="px-4 py-2">
                          <Link href={`/deadlines/${d.id}/pack`} className="text-sky-800 underline">
                            {obligationCode(d.obligationNumber)}
                          </Link>{' '}
                          {d.title}
                        </td>
                        <td className="px-4 py-2">{tObl(`occurrences.statuses.${d.status}`)}</td>
                        <td className="px-4 py-2 text-right tabular-nums">
                          {contents.files.filter((f) => f.occurrenceId === d.id).length}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {contents.deadlines.length > SAMPLE ? (
                <p className="mt-2 text-sm text-slate-500">
                  {t('preview.more', { count: contents.deadlines.length - SAMPLE })}
                </p>
              ) : null}
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
