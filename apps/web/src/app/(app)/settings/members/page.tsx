import { ROLES } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { listDepartments, listMembers } from '@/lib/company/service';
import { getDb } from '@/lib/db';
import { ActionForm } from '../action-form';
import { inviteMemberAction, removeMemberAction, updateMemberAction } from '../company-actions';
import { card, danger, input, primary, secondary } from '../styles';
import { SettingsHeading } from '../settings-heading';

export const dynamic = 'force-dynamic';

export default async function MembersPage() {
  const session = await requirePermission('members.manage');
  const db = getDb();
  const [t, tr, members, departments] = await Promise.all([
    getTranslations('company'),
    getTranslations('roles'),
    listMembers(db, session.tenantId),
    listDepartments(db, session.tenantId),
  ]);
  const activeDepartments = departments.filter((d) => !d.archivedAt);
  const roleSelect = (value?: string) => (
    <select
      name="role"
      defaultValue={value ?? ''}
      required
      aria-label={t('members.role')}
      className={input}
    >
      <option value="" disabled>
        {t('members.role')}
      </option>
      {ROLES.map((r) => (
        <option key={r} value={r}>
          {tr(r)}
        </option>
      ))}
    </select>
  );
  const departmentSelect = (value?: string | null) => (
    <select
      name="departmentId"
      defaultValue={value ?? ''}
      aria-label={t('members.department')}
      className={input}
    >
      <option value="">{t('members.noDepartment')}</option>
      {activeDepartments.map((d) => (
        <option key={d.id} value={d.id}>
          {d.name}
        </option>
      ))}
    </select>
  );
  return (
    <>
      <SettingsHeading icon="members">{t('members.title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('members.intro')}</p>

      <section className={`mt-6 ${card}`}>
        <h2 className="font-semibold">{t('members.invite')}</h2>
        <ActionForm
          action={inviteMemberAction}
          resetOnDone
          className="mt-3 flex flex-wrap items-center gap-2"
        >
          <input
            name="fullName"
            required
            maxLength={200}
            placeholder={t('members.name')}
            aria-label={t('members.name')}
            className={`${input} w-48`}
          />
          <input
            name="email"
            type="email"
            required
            maxLength={320}
            placeholder={t('members.email')}
            aria-label={t('members.email')}
            className={`${input} w-56`}
          />
          {roleSelect()}
          {departmentSelect()}
          <button type="submit" className={primary}>
            {t('members.inviteButton')}
          </button>
        </ActionForm>
        <p className="mt-2 text-xs text-slate-500">{t('members.inviteHint')}</p>
      </section>

      {/* On phones each member stacks as a card, so Remove access stays on screen. */}
      <div className="mt-6 overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-sm max-sm:block">
          <thead className="bg-slate-50 text-left text-slate-500 max-sm:hidden">
            <tr>
              <th className="px-4 py-2 font-medium">{t('members.name')}</th>
              <th className="px-4 py-2 font-medium">
                {t('members.role')} · {t('members.department')}
              </th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody className="max-sm:block">
            {members.map((m) => (
              <tr
                key={m.id}
                className="border-t border-slate-100 align-top max-sm:block max-sm:py-2"
              >
                <td className="px-4 py-2 max-sm:block max-sm:py-1">
                  <p className="font-medium">
                    {m.fullName}
                    {m.userId === session.user.id ? (
                      <span className="ml-1 text-xs text-slate-500">({t('members.you')})</span>
                    ) : null}
                  </p>
                  <p className="text-xs text-slate-500">{m.email}</p>
                  <p className="text-xs text-slate-500">
                    {m.signedIn ? t('members.signedIn') : t('members.notSignedIn')}
                  </p>
                </td>
                <td className="px-4 py-2 max-sm:block max-sm:py-1">
                  <ActionForm action={updateMemberAction} className="flex flex-wrap gap-2">
                    <input type="hidden" name="id" value={m.id} />
                    {roleSelect(m.role)}
                    {departmentSelect(m.departmentId)}
                    <button type="submit" className={secondary}>
                      {t('save')}
                    </button>
                  </ActionForm>
                </td>
                <td className="px-4 py-2 text-right max-sm:block max-sm:py-1 max-sm:text-left">
                  <ActionForm action={removeMemberAction}>
                    <input type="hidden" name="id" value={m.id} />
                    <button type="submit" className={danger}>
                      {t('members.remove')}
                    </button>
                  </ActionForm>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
