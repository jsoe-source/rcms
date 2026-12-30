import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { listDepartments, listLegalEntities, listMembers } from '@/lib/company/service';
import { getDb } from '@/lib/db';
import { ActionForm } from '../action-form';
import {
  archiveDepartmentAction,
  createDepartmentAction,
  renameDepartmentAction,
  setDepartmentHeadAction,
} from '../company-actions';
import { card, danger, input, primary, secondary } from '../styles';
import { SettingsHeading } from '../settings-heading';

export const dynamic = 'force-dynamic';

export default async function DepartmentsPage() {
  const session = await requirePermission('tenant.manage');
  const db = getDb();
  const [t, departments, entities, members] = await Promise.all([
    getTranslations('company'),
    listDepartments(db, session.tenantId),
    listLegalEntities(db, session.tenantId),
    listMembers(db, session.tenantId),
  ]);
  const active = departments.filter((d) => !d.archivedAt);
  const archived = departments.filter((d) => d.archivedAt);
  return (
    <>
      <SettingsHeading icon="departments">{t('departments.title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('departments.intro')}</p>

      <section className={`mt-6 ${card}`}>
        <h2 className="font-semibold">{t('departments.add')}</h2>
        <ActionForm
          action={createDepartmentAction}
          resetOnDone
          className="mt-3 flex flex-wrap items-center gap-2"
        >
          <input
            name="name"
            required
            maxLength={120}
            placeholder={t('departments.name')}
            aria-label={t('departments.name')}
            className={`${input} w-64`}
          />
          {entities.length > 1 ? (
            <select name="legalEntityId" required defaultValue="" className={input}>
              <option value="" disabled>
                {t('departments.entity')}
              </option>
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          ) : null}
          <button type="submit" className={primary}>
            {t('add')}
          </button>
        </ActionForm>
      </section>

      {active.length === 0 ? (
        <p className="mt-6 text-sm text-slate-500">{t('departments.empty')}</p>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">{t('departments.name')}</th>
                <th className="px-4 py-2 font-medium">{t('departments.entity')}</th>
                <th className="px-4 py-2 font-medium">{t('departments.head')}</th>
                <th className="px-4 py-2 font-medium">{t('departments.members')}</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {active.map((d) => (
                <tr key={d.id} className="border-t border-slate-100 align-top">
                  <td className="px-4 py-2">
                    <ActionForm action={renameDepartmentAction} className="flex flex-wrap gap-2">
                      <input type="hidden" name="id" value={d.id} />
                      <input
                        name="name"
                        defaultValue={d.name}
                        required
                        maxLength={120}
                        aria-label={t('departments.name')}
                        className={input}
                      />
                      <button type="submit" className={secondary}>
                        {t('save')}
                      </button>
                    </ActionForm>
                  </td>
                  <td className="px-4 py-2 text-slate-600">{d.legalEntityName}</td>
                  <td className="px-4 py-2">
                    <ActionForm action={setDepartmentHeadAction} className="flex flex-wrap gap-2">
                      <input type="hidden" name="id" value={d.id} />
                      <select
                        name="headUserId"
                        defaultValue={d.headUserId ?? ''}
                        aria-label={t('departments.head')}
                        className={input}
                      >
                        <option value="">{t('departments.noHead')}</option>
                        {members.map((m) => (
                          <option key={m.userId} value={m.userId}>
                            {m.fullName}
                          </option>
                        ))}
                      </select>
                      <button type="submit" className={secondary}>
                        {t('save')}
                      </button>
                    </ActionForm>
                  </td>
                  <td className="px-4 py-2 text-slate-600">{d.memberCount}</td>
                  <td className="px-4 py-2 text-right">
                    <ActionForm action={archiveDepartmentAction}>
                      <input type="hidden" name="id" value={d.id} />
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
      {archived.length ? (
        <p className="mt-4 text-sm text-slate-500">
          {t('archived')}: {archived.map((d) => d.name).join(', ')}
        </p>
      ) : null}
    </>
  );
}
