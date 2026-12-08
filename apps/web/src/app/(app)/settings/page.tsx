import { INDONESIA_HOLIDAYS } from '@rcms/core';
import { PageHeading } from '@rcms/ui';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getCompanyProfile } from '@/lib/company/service';
import { getDb } from '@/lib/db';
import { getCompanySettings } from '@/lib/occurrences/service';
import { ActionForm } from './action-form';
import { CollectiveLeaveForm } from './collective-leave-form';
import { renameCompanyAction } from './company-actions';

export const dynamic = 'force-dynamic';

const input = 'rounded-md border border-slate-300 px-3 py-2 text-sm';
const button = 'rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white';

export default async function SettingsPage() {
  const session = await requirePermission('tenant.manage');
  const db = getDb();
  const [t, tc, settings, profile] = await Promise.all([
    getTranslations('settings'),
    getTranslations('company'),
    getCompanySettings(db, session.tenantId),
    getCompanyProfile(db, session.tenantId),
  ]);
  const years = INDONESIA_HOLIDAYS.years.map((y) => y.year).join(', ');
  return (
    <>
      <PageHeading>{t('title')}</PageHeading>
      <section className="mt-6 rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-semibold">{tc('profile.title')}</h2>
        <ActionForm action={renameCompanyAction} className="mt-3 flex flex-wrap items-end gap-3">
          <label className="flex flex-col text-sm">
            <span className="text-slate-600">{tc('profile.name')}</span>
            <input
              name="name"
              defaultValue={profile?.name ?? ''}
              required
              maxLength={200}
              className={`${input} w-80`}
            />
          </label>
          <button type="submit" className={button}>
            {tc('save')}
          </button>
        </ActionForm>
        <p className="mt-2 text-xs text-slate-500">
          {tc('profile.region', { region: profile?.dataRegion ?? '—' })}
        </p>
      </section>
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
    </>
  );
}
