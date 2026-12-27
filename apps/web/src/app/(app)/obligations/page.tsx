import {
  can,
  pageOf,
  paginate,
  documentCode,
  OBLIGATION_STATUSES,
  obligationCode,
  type ObligationStatus,
} from '@rcms/core';
import { Upload, Plus } from 'lucide-react';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { searchKey } from '@/lib/search-key';
import { getDb } from '@/lib/db';
import { getDocument } from '@/lib/documents/service';
import { listObligations, obligationFormOptions } from '@/lib/obligations/service';
import { Pager } from '@/components/pager';
import { RiskBadge, StatusBadge } from './badges';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

const field = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';

export default async function ObligationsPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    status?: string;
    pic?: string;
    department?: string;
    document?: string;
    page?: string;
    size?: string;
  }>;
}) {
  const session = await requirePermission('obligation.read');
  const params = await searchParams;
  const status = (OBLIGATION_STATUSES as readonly string[]).includes(params.status ?? '')
    ? (params.status as ObligationStatus)
    : undefined;
  const filtered = Boolean(
    params.q || status || params.pic || params.department || params.document,
  );
  const db = getDb();
  const [t, format, rows, options, doc] = await Promise.all([
    getTranslations('obligations'),
    getFormatter(),
    listObligations(db, session.tenantId, {
      q: params.q,
      status,
      picUserId: params.pic,
      departmentId: params.department,
      documentId: params.document,
    }),
    obligationFormOptions(db, session.tenantId),
    params.document ? getDocument(db, session.tenantId, params.document) : Promise.resolve(null),
  ]);
  const pg = paginate(rows.length, params.page, params.size);
  const date = (d: string | null) =>
    d ? format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' }) : '—';

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        icon={NAV_ICONS.obligations}
        title={t('title')}
        intro={t('intro')}
        actions={
          can(session.role, 'obligation.write') ? (
            <div className="flex gap-2">
              <Link
                href="/obligations/import"
                className="flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium"
              >
                <Upload aria-hidden="true" className="size-4" />
                {t('import.link')}
              </Link>
              <Link
                href="/obligations/new"
                className="flex items-center gap-2 rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white"
              >
                <Plus aria-hidden="true" className="size-4" />
                {t('new')}
              </Link>
            </div>
          ) : null
        }
      />

      {doc ? (
        <p className="mt-6 rounded-md bg-sky-50 p-3 text-sm text-sky-900">
          {t('filters.fromDocument')}{' '}
          <Link href={`/documents/${doc.id}`} className="font-medium underline">
            {documentCode(doc.number)} · {doc.title}
          </Link>
        </p>
      ) : null}
      <form key={searchKey(params)} className="mt-6 flex flex-wrap items-end gap-3" role="search">
        {params.size ? <input type="hidden" name="size" value={params.size} /> : null}
        {doc ? <input type="hidden" name="document" value={doc.id} /> : null}
        <input
          name="q"
          defaultValue={params.q ?? ''}
          placeholder={t('filters.search')}
          aria-label={t('filters.search')}
          className={`${field} min-w-56 flex-1`}
        />
        <select
          name="status"
          defaultValue={status ?? ''}
          aria-label={t('filters.status')}
          className={field}
        >
          <option value="">{`${t('filters.status')}: ${t('filters.any')}`}</option>
          {OBLIGATION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`statuses.${s}`)}
            </option>
          ))}
        </select>
        <select
          name="pic"
          defaultValue={params.pic ?? ''}
          aria-label={t('filters.pic')}
          className={field}
        >
          <option value="">{`${t('filters.pic')}: ${t('filters.any')}`}</option>
          {options.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        {options.departments.length ? (
          <select
            name="department"
            defaultValue={params.department ?? ''}
            aria-label={t('filters.department')}
            className={field}
          >
            <option value="">{`${t('filters.department')}: ${t('filters.any')}`}</option>
            {options.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        ) : null}
        <button
          type="submit"
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm"
        >
          {t('filters.apply')}
        </button>
        {filtered ? (
          <Link href="/obligations" className="text-sm text-slate-600 underline">
            {t('filters.clear')}
          </Link>
        ) : null}
      </form>

      {rows.length === 0 ? (
        <p className="mt-8 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
          {filtered ? t('noMatch') : t('empty')}
        </p>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">{t('columns.code')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.title')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.pic')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.department')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.frequency')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.firstDue')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.risk')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageOf(rows, pg).map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-4 py-2 font-mono text-xs text-slate-500">
                    {obligationCode(r.number)}
                  </td>
                  <td className="px-4 py-2">
                    <Link
                      href={`/obligations/${r.id}`}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {r.title}
                    </Link>
                  </td>
                  <td className="px-4 py-2 text-slate-600">{r.picName ?? '—'}</td>
                  <td className="px-4 py-2 text-slate-600">{r.departmentName ?? '—'}</td>
                  <td className="px-4 py-2 text-slate-600">{t(`frequencies.${r.frequency}`)}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-slate-600">
                    {date(r.firstDueOn)}
                  </td>
                  <td className="px-4 py-2">
                    <RiskBadge risk={r.riskRating} label={t(`risks.${r.riskRating}`)} />
                  </td>
                  <td className="px-4 py-2">
                    <StatusBadge status={r.status} label={t(`statuses.${r.status}`)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager pagination={pg} path="/obligations" params={params} />
    </div>
  );
}
