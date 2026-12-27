import {
  DEADLINE_VIEWS,
  jakartaToday,
  OCCURRENCE_STATUSES,
  pageOf,
  paginate,
  RISK_RATINGS,
} from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { searchKey } from '@/lib/search-key';
import {
  DEADLINE_LIST_LIMIT,
  listDeadlines,
  NO_DEPARTMENT,
  parseDeadlineFilters,
} from '@/lib/dashboard/service';
import { getDb } from '@/lib/db';
import { obligationFormOptions } from '@/lib/obligations/service';
import { Pager } from '@/components/pager';
import { DeadlineTable } from './parts';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

const field = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
const PARAMS = ['view', 'status', 'department', 'pic', 'risk', 'from', 'to', 'mine'] as const;

export default async function DeadlinesPage({
  searchParams,
}: {
  searchParams: Promise<Partial<Record<(typeof PARAMS)[number] | 'page' | 'size', string>>>;
}) {
  const session = await requirePermission('obligation.read');
  const params = await searchParams;
  const filters = parseDeadlineFilters(params);
  const mine = params.mine === '1';
  if (mine) filters.assigneeUserId = session.user.id;
  const filtered = PARAMS.some((p) => params[p]);
  const today = jakartaToday(new Date());
  const db = getDb();
  const [t, tObl, result, options] = await Promise.all([
    getTranslations('deadlines'),
    getTranslations('obligations'),
    listDeadlines(db, session.tenantId, filters, today),
    obligationFormOptions(db, session.tenantId),
  ]);
  const pg = paginate(result.rows.length, params.page, params.size);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader icon={NAV_ICONS.deadlines} title={t('title')} intro={t('intro')} />

      <form key={searchKey(params)} className="mt-6 flex flex-wrap items-end gap-3" role="search">
        {params.size ? <input type="hidden" name="size" value={params.size} /> : null}
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.view')}
          <select name="view" defaultValue={filters.view ?? ''} className={field}>
            {DEADLINE_VIEWS.map((v) => (
              <option key={v} value={v === 'outstanding' ? '' : v}>
                {t(`views.${v}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.status')}
          <select name="status" defaultValue={filters.status ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {OCCURRENCE_STATUSES.filter((s) => s !== 'cancelled').map((s) => (
              <option key={s} value={s}>
                {tObl(`occurrences.statuses.${s}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.department')}
          <select name="department" defaultValue={filters.departmentId ?? ''} className={field}>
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
          <select name="pic" defaultValue={filters.picUserId ?? ''} className={field}>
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
          <select name="risk" defaultValue={filters.risk ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {RISK_RATINGS.map((r) => (
              <option key={r} value={r}>
                {tObl(`risks.${r}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.from')}
          <input type="date" name="from" defaultValue={filters.from ?? ''} className={field} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.to')}
          <input type="date" name="to" defaultValue={filters.to ?? ''} className={field} />
        </label>
        <label className="flex items-center gap-2 py-2 text-sm text-slate-700">
          <input type="checkbox" name="mine" value="1" defaultChecked={mine} />
          {t('filters.mine')}
        </label>
        <button
          type="submit"
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm"
        >
          {t('filters.apply')}
        </button>
        {filtered ? (
          <Link href="/deadlines" className="py-2 text-sm text-slate-600 underline">
            {t('filters.clear')}
          </Link>
        ) : null}
      </form>

      <p className="mt-4 text-sm text-slate-600">{t('count', { count: result.rows.length })}</p>
      {result.truncated ? (
        <p className="mt-1 text-sm text-amber-800">
          {t('truncated', { limit: DEADLINE_LIST_LIMIT })}
        </p>
      ) : null}

      {result.rows.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
          {t('empty')}
        </p>
      ) : (
        <div className="mt-3 rounded-lg border border-slate-200 bg-white">
          <DeadlineTable rows={pageOf(result.rows, pg)} today={today} />
        </div>
      )}
      <Pager pagination={pg} path="/deadlines" params={params} />
    </div>
  );
}
