import { IMPORT_COLUMNS, IMPORT_MAX_ROWS, REQUIRED_COLUMNS } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { ImportForm } from './import-form';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

export default async function ImportObligationsPage() {
  await requirePermission('obligation.write');
  const t = await getTranslations('obligations.import');
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        icon={NAV_ICONS.obligations}
        back={{ href: '/obligations', label: t('back') }}
        title={t('title')}
        intro={t('intro', { max: IMPORT_MAX_ROWS })}
      />

      <details className="mt-4 max-w-3xl rounded-lg border border-slate-200 bg-white p-4 text-sm">
        <summary className="cursor-pointer font-medium">{t('columnsHeading')}</summary>
        <ul className="mt-3 space-y-1.5">
          {IMPORT_COLUMNS.map((c) => (
            <li key={c}>
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{c}</code>
              {(REQUIRED_COLUMNS as readonly string[]).includes(c) ? (
                <span className="ml-2 text-xs font-medium text-red-700">{t('required')}</span>
              ) : null}
              <span className="ml-2 text-slate-600">{t(`columns.${c}`)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-slate-600">{t('columnsNote')}</p>
      </details>

      <p className="mt-4">
        <Link
          href="/obligations/import/template"
          prefetch={false}
          className="text-sm font-medium text-slate-800 underline"
        >
          {t('downloadTemplate')}
        </Link>
      </p>

      <ImportForm />
    </div>
  );
}
