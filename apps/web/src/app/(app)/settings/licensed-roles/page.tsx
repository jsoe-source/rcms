import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { listCertificationTypes, listLegalEntities } from '@/lib/company/service';
import { getDb } from '@/lib/db';
import { listLicensedRoles } from '@/lib/people/roles';
import { ActionForm } from '../action-form';
import {
  archiveLicensedRoleAction,
  createLicensedRoleAction,
  updateLicensedRoleAction,
} from '../company-actions';
import { card, danger, input, primary, secondary } from '../styles';
import { SettingsHeading } from '../settings-heading';

export const dynamic = 'force-dynamic';

/** Roles only a licensed person may hold, and the certifications they need (S4.3). */
export default async function LicensedRolesPage() {
  const session = await requirePermission('tenant.manage');
  const db = getDb();
  const [t, roles, types, entities] = await Promise.all([
    getTranslations('company.licensedRoles'),
    listLicensedRoles(db, session.tenantId),
    listCertificationTypes(db, session.tenantId),
    listLegalEntities(db, session.tenantId),
  ]);
  const activeTypes = types.filter((c) => !c.archivedAt);
  const activeEntities = entities;
  const fields = (r?: (typeof roles)[number]) => (
    <>
      <div className="flex flex-wrap gap-2">
        <input
          name="name"
          required
          maxLength={200}
          defaultValue={r?.name ?? ''}
          placeholder={t('name')}
          aria-label={t('name')}
          className={`${input} w-64`}
        />
        <select
          name="legalEntityId"
          defaultValue={r?.legalEntityId ?? ''}
          aria-label={t('entity')}
          className={input}
        >
          <option value="">{t('allEntities')}</option>
          {activeEntities.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </div>
      <fieldset className="mt-2 basis-full">
        <legend className="text-xs text-slate-500">{t('required')}</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          {activeTypes.map((c) => (
            <label key={c.id} className="flex items-center gap-1 text-sm">
              <input
                type="checkbox"
                name="requiredTypeIds"
                value={c.id}
                defaultChecked={r?.required.some((q) => q.id === c.id) ?? false}
              />
              {c.name}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
  return (
    <>
      <SettingsHeading icon="licensedRoles">{t('title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('intro')}</p>

      {activeTypes.length === 0 ? (
        <p className="mt-6 text-sm text-slate-500">
          {t('noTypes')}{' '}
          <Link href="/settings/certification-types" className="underline">
            {t('manageTypes')}
          </Link>
        </p>
      ) : (
        <section className={`mt-6 ${card}`}>
          <h2 className="font-semibold">{t('add')}</h2>
          <ActionForm action={createLicensedRoleAction} resetOnDone className="mt-3">
            {fields()}
            <button type="submit" className={`${primary} mt-3`}>
              {t('addButton')}
            </button>
          </ActionForm>
          <p className="mt-2 text-xs text-slate-500">{t('allRequiredHint')}</p>
        </section>
      )}

      {roles.length === 0 ? (
        <p className="mt-6 text-sm text-slate-500">{t('empty')}</p>
      ) : (
        <ul className="mt-6 space-y-3">
          {roles.map((r) => (
            <li key={r.id} className={card}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{r.name}</p>
                  <p className="text-xs text-slate-500">
                    {r.legalEntityName ?? t('allEntities')} ·{' '}
                    {r.required.length
                      ? r.required.map((q) => q.name).join(', ')
                      : t('noRequirements')}
                  </p>
                  <p className="text-xs text-slate-500">{t('holders', { count: r.holderCount })}</p>
                </div>
                <ActionForm action={archiveLicensedRoleAction}>
                  <input type="hidden" name="id" value={r.id} />
                  <button type="submit" className={danger}>
                    {t('archive')}
                  </button>
                </ActionForm>
              </div>
              <details className="mt-2">
                <summary className="cursor-pointer text-sm text-slate-600 underline">
                  {t('edit')}
                </summary>
                <ActionForm action={updateLicensedRoleAction} className="mt-2">
                  <input type="hidden" name="id" value={r.id} />
                  {fields(r)}
                  <button type="submit" className={`${secondary} mt-3`}>
                    {t('save')}
                  </button>
                </ActionForm>
              </details>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-slate-500">{t('archiveHint')}</p>
    </>
  );
}
