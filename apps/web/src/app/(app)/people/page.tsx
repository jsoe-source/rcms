import { can, jakartaToday, pageOf, paginate } from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import {
  EXPIRY_WINDOWS,
  listPeople,
  parsePeopleFilters,
  peopleFormOptions,
} from '@/lib/people/service';
import { searchKey } from '@/lib/search-key';
import { Pager } from '@/components/pager';
import { createPersonAction } from './actions';
import { PeopleForm } from './people-form';
import { PersonFields } from './person-fields';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

const field = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
const PARAMS = ['q', 'entity', 'department', 'type', 'attention', 'within'] as const;

/** Licensed people: staff and their licenses (M7, S4.2). */
export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<Partial<Record<(typeof PARAMS)[number] | 'page' | 'size', string>>>;
}) {
  const session = await requirePermission('obligation.read');
  const params = await searchParams;
  const filters = parsePeopleFilters(params);
  const filtered = PARAMS.some((p) => params[p]);
  const db = getDb();
  const today = jakartaToday(new Date());
  const canWrite = can(session.role, 'obligation.write');
  const [t, format, rows, options] = await Promise.all([
    getTranslations('people'),
    getFormatter(),
    listPeople(db, session.tenantId, filters, today),
    peopleFormOptions(db, session.tenantId),
  ]);
  const pg = paginate(rows.length, params.page, params.size);
  const date = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' });

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        icon={NAV_ICONS.people}
        title={t('title')}
        intro={t('intro')}
        actions={
          <Link href="/people/at-risk" className="text-sm text-sky-800 underline">
            {t('atRisk.link')}
          </Link>
        }
      />

      {canWrite ? (
        <details className="mt-4 rounded-lg border border-slate-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-medium">{t('add')}</summary>
          <PeopleForm action={createPersonAction} className="mt-3 space-y-3">
            <PersonFields options={options} />
            <button
              type="submit"
              className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white"
            >
              {t('save')}
            </button>
          </PeopleForm>
        </details>
      ) : null}

      <form key={searchKey(params)} className="mt-6 flex flex-wrap items-end gap-3" role="search">
        {params.size ? <input type="hidden" name="size" value={params.size} /> : null}
        <label className="flex min-w-56 flex-1 flex-col gap-1 text-xs text-slate-500">
          {t('filters.words')}
          <input
            type="search"
            name="q"
            defaultValue={filters.q ?? ''}
            maxLength={200}
            placeholder={t('filters.placeholder')}
            className={field}
          />
        </label>
        {options.entities.length > 1 ? (
          <label className="flex flex-col gap-1 text-xs text-slate-500">
            {t('columns.entity')}
            <select name="entity" defaultValue={filters.entity ?? ''} className={field}>
              <option value="">{t('filters.any')}</option>
              {options.entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('columns.department')}
          <select name="department" defaultValue={filters.department ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {options.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.type')}
          <select name="type" defaultValue={filters.type ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {options.types.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.attention')}
          <select name="attention" defaultValue={filters.attention ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            <option value="expired">{t('filters.expired')}</option>
            <option value="no_renewal">{t('filters.noRenewal')}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('filters.within')}
          <select name="within" defaultValue={filters.within ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {EXPIRY_WINDOWS.map((d) => (
              <option key={d} value={d}>
                {t('filters.days', { days: d })}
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
          <Link href="/people" className="py-2 text-sm text-slate-600 underline">
            {t('filters.clear')}
          </Link>
        ) : null}
      </form>
      {filtered ? (
        <p className="mt-3 text-sm text-slate-600">{t('filters.count', { count: rows.length })}</p>
      ) : null}

      {rows.length === 0 ? (
        <p className="mt-6 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
          {filtered ? t('filters.noMatch') : t('empty')}
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">{t('columns.name')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.department')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.licenses')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.attention')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageOf(rows, pg).map((p) => {
                const expired = p.licenses.filter((l) => l.status === 'expired').length;
                const noRenewal = p.licenses.filter((l) => l.renewalGap).length;
                return (
                  <tr key={p.id} className="align-top hover:bg-slate-50">
                    <td className="px-4 py-2">
                      <Link
                        href={`/people/${p.id}`}
                        className="font-medium underline-offset-2 hover:underline"
                      >
                        {p.fullName}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {[p.position, p.employeeNo, p.legalEntityName].filter(Boolean).join(' · ')}
                      </p>
                    </td>
                    <td className="px-4 py-2 text-slate-600">{p.departmentName ?? '—'}</td>
                    <td className="px-4 py-2 text-xs text-slate-600">
                      {p.licenses.length === 0
                        ? '—'
                        : p.licenses.map((l) => (
                            <p key={l.id} className={l.status === 'expired' ? 'text-red-700' : ''}>
                              {l.typeName}
                              {l.expiresOn ? ` · ${t('until', { date: date(l.expiresOn) })}` : null}
                            </p>
                          ))}
                    </td>
                    <td className="px-4 py-2 text-xs">
                      {expired ? (
                        <p className="font-medium text-red-700">
                          {t('expiredCount', { count: expired })}
                        </p>
                      ) : null}
                      {noRenewal ? (
                        <p className="text-amber-800">
                          {t('noRenewalCount', { count: noRenewal })}
                        </p>
                      ) : null}
                      {!expired && !noRenewal ? <span className="text-slate-400">—</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pager pagination={pg} path="/people" params={params} />
    </div>
  );
}
