import { INDONESIA_HOLIDAYS } from '@rcms/core';
import { PageHeading } from '@rcms/ui';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { getCompanySettings } from '@/lib/occurrences/service';
import { CollectiveLeaveForm } from './collective-leave-form';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const session = await requirePermission('tenant.manage');
  const [t, settings] = await Promise.all([
    getTranslations('settings'),
    getCompanySettings(getDb(), session.tenantId),
  ]);
  const years = INDONESIA_HOLIDAYS.years.map((y) => y.year).join(', ');
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeading>{t('title')}</PageHeading>
      <section className="mt-6 rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-semibold">{t('collectiveLeave')}</h2>
        <p className="mt-1 text-sm text-slate-600">{t('intro')}</p>
        <CollectiveLeaveForm current={settings.collectiveLeavePolicy} />
        <p className="mt-4 text-xs text-slate-500">
          {t('source', { years })}{' '}
          {INDONESIA_HOLIDAYS.years.map((y, i) => (
            <span key={y.year}>
              {i ? ' · ' : ''}
              <a href={y.url} className="underline" target="_blank" rel="noreferrer">
                {y.year}
              </a>
            </span>
          ))}
        </p>
      </section>
    </div>
  );
}
