import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { listAllLegalEntities, SECTORS } from '@/lib/company/service';
import { getDb } from '@/lib/db';
import { ActionForm } from '../action-form';
import {
  archiveLegalEntityAction,
  createLegalEntityAction,
  updateLegalEntityAction,
} from '../company-actions';
import { card, danger, input, primary, secondary } from '../styles';
import { SettingsHeading } from '../settings-heading';

export const dynamic = 'force-dynamic';

export default async function EntitiesPage() {
  const session = await requirePermission('tenant.manage');
  const [t, entities] = await Promise.all([
    getTranslations('company'),
    listAllLegalEntities(getDb(), session.tenantId),
  ]);
  const active = entities.filter((e) => !e.archivedAt);
  const archived = entities.filter((e) => e.archivedAt);
  const sectorSelect = (value?: string) => (
    <select name="sector" defaultValue={value ?? ''} required className={input}>
      <option value="" disabled>
        {t('entities.sector')}
      </option>
      {SECTORS.map((s) => (
        <option key={s} value={s}>
          {t(`sectors.${s}`)}
        </option>
      ))}
    </select>
  );
  return (
    <>
      <SettingsHeading icon="entities">{t('entities.title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('entities.intro')}</p>

      <section className={`mt-6 ${card}`}>
        <h2 className="font-semibold">{t('entities.add')}</h2>
        <ActionForm
          action={createLegalEntityAction}
          resetOnDone
          className="mt-3 flex flex-wrap items-center gap-2"
        >
          <input
            name="name"
            required
            maxLength={200}
            placeholder={t('entities.name')}
            aria-label={t('entities.name')}
            className={`${input} w-64`}
          />
          {sectorSelect()}
          <input
            name="regulators"
            maxLength={300}
            placeholder={t('entities.regulatorsHint')}
            aria-label={t('entities.regulators')}
            className={`${input} w-56`}
          />
          <button type="submit" className={primary}>
            {t('add')}
          </button>
        </ActionForm>
      </section>

      <ul className="mt-6 space-y-3">
        {active.map((e) => (
          <li key={e.id} className={card}>
            <ActionForm
              action={updateLegalEntityAction}
              className="flex flex-wrap items-center gap-2"
            >
              <input type="hidden" name="id" value={e.id} />
              <input
                name="name"
                defaultValue={e.name}
                required
                maxLength={200}
                aria-label={t('entities.name')}
                className={`${input} w-64 font-medium`}
              />
              {sectorSelect(e.sector)}
              <input
                name="regulators"
                defaultValue={e.regulators.join(', ')}
                maxLength={300}
                aria-label={t('entities.regulators')}
                className={`${input} w-56`}
              />
              <button type="submit" className={secondary}>
                {t('save')}
              </button>
            </ActionForm>
            <ActionForm action={archiveLegalEntityAction} className="mt-2">
              <input type="hidden" name="id" value={e.id} />
              <button type="submit" className={danger}>
                {t('archive')}
              </button>
            </ActionForm>
          </li>
        ))}
      </ul>
      {archived.length ? (
        <p className="mt-6 text-sm text-slate-500">
          {t('archived')}: {archived.map((e) => e.name).join(', ')}
        </p>
      ) : null}
    </>
  );
}
