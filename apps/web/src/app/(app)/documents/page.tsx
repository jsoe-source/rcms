import { can, documentCode, pageOf, paginate } from '@rcms/core';
import { Upload } from 'lucide-react';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { searchKey } from '@/lib/search-key';
import { getDb } from '@/lib/db';
import {
  DOCUMENT_KINDS,
  listActiveIssuers,
  listDocuments,
  parseDocumentFilters,
} from '@/lib/documents/service';
import { ISSUER_KINDS } from '@/lib/company/service';
import { Pager } from '@/components/pager';
import { formatBytes } from './format';
import { StatusBadge } from './[id]/linkage-section';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

const field = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
const PARAMS = ['q', 'kind', 'issuer', 'issuerKind', 'from', 'to', 'latest'] as const;

export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<Partial<Record<(typeof PARAMS)[number] | 'page' | 'size', string>>>;
}) {
  const session = await requirePermission('obligation.read');
  const params = await searchParams;
  const filters = parseDocumentFilters(params);
  const filtered = PARAMS.some((p) => params[p]);
  const db = getDb();
  const [t, format, docs, issuers] = await Promise.all([
    getTranslations('documents'),
    getFormatter(),
    listDocuments(db, session.tenantId, filters),
    listActiveIssuers(db, session.tenantId),
  ]);
  const pg = paginate(docs.length, params.page, params.size);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        icon={NAV_ICONS.documents}
        title={t('title')}
        intro={t('intro')}
        actions={
          can(session.role, 'obligation.write') ? (
            <Link
              href="/documents/new"
              className="flex items-center gap-2 rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white"
            >
              <Upload aria-hidden="true" className="size-4" />
              {t('upload')}
            </Link>
          ) : null
        }
      />

      <form key={searchKey(params)} className="mt-6 flex flex-wrap items-end gap-3" role="search">
        {params.size ? <input type="hidden" name="size" value={params.size} /> : null}
        <label className="flex min-w-64 flex-1 flex-col gap-1 text-xs text-slate-500">
          {t('search.words')}
          <input
            type="search"
            name="q"
            defaultValue={filters.q ?? ''}
            maxLength={200}
            placeholder={t('search.placeholder')}
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('columns.kind')}
          <select name="kind" defaultValue={filters.kind ?? ''} className={field}>
            <option value="">{t('search.any')}</option>
            {DOCUMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('columns.issuer')}
          <select name="issuer" defaultValue={filters.issuerId ?? ''} className={field}>
            <option value="">{t('search.any')}</option>
            {issuers.map((i) => (
              <option key={i.id} value={i.id}>
                {i.shortName ? `${i.name} (${i.shortName})` : i.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('search.issuerKind')}
          <select name="issuerKind" defaultValue={filters.issuerKind ?? ''} className={field}>
            <option value="">{t('search.any')}</option>
            {ISSUER_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`issuerKinds.${k}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('search.uploadedFrom')}
          <input
            type="date"
            name="from"
            defaultValue={filters.uploadedFrom ?? ''}
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('search.uploadedTo')}
          <input type="date" name="to" defaultValue={filters.uploadedTo ?? ''} className={field} />
        </label>
        <label className="flex items-center gap-2 py-2 text-sm text-slate-600">
          <input
            type="checkbox"
            name="latest"
            value="1"
            defaultChecked={filters.latestOnly ?? false}
          />
          {t('search.latestOnly')}
        </label>
        <button
          type="submit"
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm"
        >
          {t('search.apply')}
        </button>
        {filtered ? (
          <Link href="/documents" className="py-2 text-sm text-slate-600 underline">
            {t('search.clear')}
          </Link>
        ) : null}
      </form>
      {filtered ? (
        <p className="mt-3 text-sm text-slate-600">{t('search.count', { count: docs.length })}</p>
      ) : null}

      {docs.length === 0 ? (
        <p className="mt-6 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
          {filtered ? t('search.noMatch') : t('empty')}
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">{t('columns.number')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.title')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.kind')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.reference')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.issuer')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.version')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.expires')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.uploaded')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('columns.size')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageOf(docs, pg).map((d) => (
                <tr key={d.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2 font-mono text-xs whitespace-nowrap text-slate-500">
                    {documentCode(d.number)}
                  </td>
                  <td className="px-4 py-2">
                    <Link
                      href={`/documents/${d.id}`}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {d.title}
                    </Link>
                  </td>
                  <td className="px-4 py-2 text-slate-600">{t(`kinds.${d.kind}`)}</td>
                  <td className="px-4 py-2 text-slate-600">{d.reference ?? '—'}</td>
                  <td className="px-4 py-2 text-slate-600">
                    {d.issuerId ? (
                      <Link
                        href={`/documents?issuer=${d.issuerId}`}
                        className="underline-offset-2 hover:underline"
                        title={d.issuerName ?? ''}
                      >
                        {d.issuerShortName ?? d.issuerName}
                      </Link>
                    ) : (
                      (d.legacyIssuer ?? '—')
                    )}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap text-slate-600">
                    {d.versionNo ? <span className="mr-2">v{d.versionNo}</span> : null}
                    {d.versionNo || d.status !== 'current' ? (
                      <StatusBadge status={d.status} />
                    ) : null}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap text-slate-600">
                    {d.expiresOn
                      ? format.dateTime(new Date(`${d.expiresOn}T12:00:00Z`), {
                          dateStyle: 'medium',
                        })
                      : '—'}
                  </td>
                  <td className="px-4 py-2 text-slate-600">
                    {format.dateTime(d.createdAt, { dateStyle: 'medium' })}
                  </td>
                  <td className="px-4 py-2 text-right text-slate-600">
                    {formatBytes(d.sizeBytes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager pagination={pg} path="/documents" params={params} />
    </div>
  );
}
