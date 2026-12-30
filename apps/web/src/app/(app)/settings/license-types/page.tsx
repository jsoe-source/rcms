import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { listLicenseTypes } from '@/lib/company/service';
import { getDb } from '@/lib/db';
import { ActionForm } from '../action-form';
import {
  archiveLicenseTypeAction,
  createLicenseTypeAction,
  renameLicenseTypeAction,
} from '../company-actions';
import { card, danger, input, primary, secondary } from '../styles';
import { SettingsHeading } from '../settings-heading';

export const dynamic = 'force-dynamic';

/** The company's license types (S4.1). No built-in list. */
export default async function LicenseTypesPage() {
  const session = await requirePermission('tenant.manage');
  const [t, types] = await Promise.all([
    getTranslations('company'),
    listLicenseTypes(getDb(), session.tenantId),
  ]);
  const active = types.filter((i) => !i.archivedAt);
  const archived = types.filter((i) => i.archivedAt);
  return (
    <>
      <SettingsHeading icon="licenseTypes">{t('licenseTypes.title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('licenseTypes.intro')}</p>

      <section className={`mt-6 ${card}`}>
        <h2 className="font-semibold">{t('licenseTypes.add')}</h2>
        <ActionForm
          action={createLicenseTypeAction}
          resetOnDone
          className="mt-3 flex flex-wrap items-center gap-2"
        >
          <input
            name="name"
            required
            maxLength={200}
            placeholder={t('licenseTypes.name')}
            aria-label={t('licenseTypes.name')}
            className={`${input} w-80`}
          />
          <button type="submit" className={primary}>
            {t('add')}
          </button>
        </ActionForm>
      </section>

      {active.length === 0 ? (
        <p className="mt-6 text-sm text-slate-500">{t('licenseTypes.empty')}</p>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">{t('licenseTypes.name')}</th>
                <th className="px-4 py-2 font-medium">{t('licenseTypes.licenses')}</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {active.map((lt) => (
                <tr key={lt.id} className="border-t border-slate-100 align-top">
                  <td className="px-4 py-2">
                    <ActionForm action={renameLicenseTypeAction} className="flex flex-wrap gap-2">
                      <input type="hidden" name="id" value={lt.id} />
                      <input
                        name="name"
                        defaultValue={lt.name}
                        required
                        maxLength={200}
                        aria-label={t('licenseTypes.name')}
                        className={`${input} w-72`}
                      />
                      <button type="submit" className={secondary}>
                        {t('save')}
                      </button>
                    </ActionForm>
                  </td>
                  <td className="px-4 py-2 text-slate-600">
                    {lt.licenseCount > 0 ? (
                      <Link href={`/licenses?type=${lt.id}`} className="underline">
                        {lt.licenseCount}
                      </Link>
                    ) : (
                      0
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <ActionForm action={archiveLicenseTypeAction}>
                      <input type="hidden" name="id" value={lt.id} />
                      <button type="submit" className={danger}>
                        {t('archive')}
                      </button>
                    </ActionForm>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">{t('licenseTypes.archiveHint')}</p>
      {archived.length ? (
        <p className="mt-4 text-sm text-slate-500">
          {t('archived')}: {archived.map((i) => i.name).join(', ')}
        </p>
      ) : null}
    </>
  );
}
