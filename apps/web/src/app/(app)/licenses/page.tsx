import { can, documentCode, jakartaToday, obligationCode, pageOf, paginate } from '@rcms/core';
import { Plus } from 'lucide-react';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import {
  EXPIRY_WINDOWS,
  licenseFilterOptions,
  listLicenses,
  parseLicenseFilters,
} from '@/lib/licenses/service';
import { searchKey } from '@/lib/search-key';
import { Pager } from '@/components/pager';
import { StatusBadge } from '../documents/[id]/linkage-section';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

const field = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
const PARAMS = ['q', 'entity', 'type', 'status', 'within', 'renewal'] as const;

/** Company license and permit register (M4, S4.1). */
export default async function LicensesPage({
  searchParams,
}: {
  searchParams: Promise<Partial<Record<(typeof PARAMS)[number] | 'page' | 'size', string>>>;
}) {
  const session = await requirePermission('obligation.read');
  const params = await searchParams;
  const filters = parseLicenseFilters(params);
  const filtered = PARAMS.some((p) => params[p]);
  const db = getDb();
  const today = jakartaToday(new Date());
  const [t, tDocs, format, rows, options] = await Promise.all([
    getTranslations('licenses'),
    getTranslations('documents'),
    getFormatter(),
    listLicenses(db, session.tenantId, filters, today),
    licenseFilterOptions(db, session.tenantId),
  ]);
  const pg = paginate(rows.length, params.page, params.size);
  const date = (d: string | null) =>
    d ? format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' }) : '—';

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        icon={NAV_ICONS.licenses}
        title={t('title')}
        intro={t('intro')}
        actions={
          can(session.role, 'obligation.write') ? (
            <Link
              href="/documents/new?kind=license"
              className="flex items-center gap-2 rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white"
            >
              <Plus aria-hidden="true" className="size-4" />
              {t('add')}
            </Link>
          ) : null
        }
      />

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
          {t('columns.type')}
          <select name="type" defaultValue={filters.type ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {options.types.map((lt) => (
              <option key={lt.id} value={lt.id}>
                {lt.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('columns.status')}
          <select name="status" defaultValue={filters.status ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {(['current', 'upcoming', 'expired'] as const).map((s) => (
              <option key={s} value={s}>
                {tDocs(`statuses.${s}`)}
              </option>
            ))}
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
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('columns.renewal')}
          <select name="renewal" defaultValue={filters.renewal ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {(['tracked', 'not_renewed', 'undecided'] as const).map((r) => (
              <option key={r} value={r}>
                {t(`renewal.${r}`)}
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
          <Link href="/licenses" className="py-2 text-sm text-slate-600 underline">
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
                <th className="px-4 py-2 font-medium">{t('columns.license')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.type')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.entity')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.issuer')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.expires')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.renewal')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageOf(rows, pg).map((r) => (
                <tr key={r.id} className="align-top hover:bg-slate-50">
                  <td className="px-4 py-2">
                    <Link
                      href={`/documents/${r.id}`}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {r.title}
                    </Link>
                    <p className="text-xs text-slate-500">
                      <span className="font-mono">{documentCode(r.number)}</span>
                      {r.reference ? ` · ${t('number', { number: r.reference })}` : null}
                      {r.versionNo ? ` · v${r.versionNo}` : null}
                    </p>
                    {r.licenseScope ? (
                      <p className="mt-0.5 text-xs text-slate-600">{r.licenseScope}</p>
                    ) : null}
                  </td>
                  <td className="px-4 py-2 text-slate-600">
                    {r.licenseTypeName ?? <span className="text-amber-800">{t('typeNotSet')}</span>}
                  </td>
                  <td className="px-4 py-2 text-slate-600">
                    {r.legalEntityName ?? t('allEntities')}
                  </td>
                  <td className="px-4 py-2 text-slate-600" title={r.issuerName ?? ''}>
                    {r.issuerShortName ?? r.issuerName ?? '—'}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap text-slate-600">
                    {date(r.expiresOn)}
                    {r.status !== 'current' ? (
                      <span className="ml-2">
                        <StatusBadge status={r.status} />
                      </span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2 text-xs text-slate-600">
                    {r.renewal.state === 'tracked' ? (
                      <>
                        <Link
                          href={`/obligations/${r.renewal.obligationId}`}
                          className="font-mono underline-offset-2 hover:underline"
                        >
                          {obligationCode(r.renewal.obligationNumber)}
                        </Link>
                        {' · '}
                        {r.renewal.picName ?? '—'}
                        <p>{t('renewalDue', { date: date(r.renewal.dueOn) })}</p>
                      </>
                    ) : r.renewal.state === 'not_renewed' ? (
                      <>
                        {t('renewal.not_renewed')}
                        {r.renewal.reason ? (
                          <p className="text-slate-500">{r.renewal.reason}</p>
                        ) : null}
                      </>
                    ) : r.renewal.state === 'undecided' ? (
                      <span className="font-medium text-red-700">{t('renewal.undecided')}</span>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager pagination={pg} path="/licenses" params={params} />
    </div>
  );
}
