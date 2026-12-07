import { can } from '@rcms/core';
import { PageHeading } from '@rcms/ui';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { listDocuments } from '@/lib/documents/service';
import { formatBytes } from './format';

export const dynamic = 'force-dynamic';

export default async function DocumentsPage() {
  const session = await requirePermission('obligation.read');
  const [t, format, docs] = await Promise.all([
    getTranslations('documents'),
    getFormatter(),
    listDocuments(getDb(), session.tenantId),
  ]);

  return (
    <div className="mx-auto max-w-5xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <PageHeading>{t('title')}</PageHeading>
          <p className="mt-2 text-slate-600">{t('intro')}</p>
        </div>
        {can(session.role, 'obligation.write') ? (
          <Link
            href="/documents/new"
            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white"
          >
            {t('upload')}
          </Link>
        ) : null}
      </div>

      {docs.length === 0 ? (
        <p className="mt-10 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
          {t('empty')}
        </p>
      ) : (
        <div className="mt-8 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">{t('columns.title')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.kind')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.reference')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.issuer')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.uploaded')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('columns.size')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {docs.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50">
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
                  <td className="px-4 py-2 text-slate-600">{d.issuer ?? '—'}</td>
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
    </div>
  );
}
