import { formatReminderDays, RISK_RATINGS } from '@rcms/core';
import { PageHeading } from '@rcms/ui';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { getReminderPolicies } from '@/lib/reminders/service';
import { ActionForm } from '../action-form';
import { setReminderPolicyAction } from '../company-actions';
import { input, secondary } from '../styles';

export const dynamic = 'force-dynamic';

/** Company reminder schedule per risk rating (S3.1). No built-in values. */
export default async function ReminderSettingsPage() {
  const session = await requirePermission('tenant.manage');
  const [t, tObl, policies] = await Promise.all([
    getTranslations('company'),
    getTranslations('obligations'),
    getReminderPolicies(getDb(), session.tenantId),
  ]);
  return (
    <>
      <PageHeading>{t('reminders.title')}</PageHeading>
      <p className="mt-1 text-sm text-slate-600">{t('reminders.intro')}</p>
      <table className="mt-6 w-full overflow-hidden rounded-lg border border-slate-200 bg-white text-sm">
        <thead className="bg-slate-50 text-left text-slate-500">
          <tr>
            <th className="px-4 py-2 font-medium">{t('reminders.risk')}</th>
            <th className="px-4 py-2 font-medium">{t('reminders.days')}</th>
          </tr>
        </thead>
        <tbody>
          {RISK_RATINGS.map((risk) => {
            const current = policies[risk];
            return (
              <tr key={risk} className="border-t border-slate-100 align-top">
                <td className="px-4 py-3 font-medium">
                  {tObl(`risks.${risk}`)}
                  <span className="block text-xs font-normal text-slate-500">
                    {current === undefined
                      ? t('reminders.notSet')
                      : current.length
                        ? null
                        : t('reminders.none')}
                  </span>
                </td>
                <td className="px-4 py-2">
                  <ActionForm action={setReminderPolicyAction} className="flex flex-wrap gap-2">
                    <input type="hidden" name="riskRating" value={risk} />
                    <input
                      name="days"
                      maxLength={200}
                      defaultValue={current ? formatReminderDays(current) : ''}
                      aria-label={t('reminders.days')}
                      placeholder={t('reminders.placeholder')}
                      className={`${input} w-56`}
                    />
                    <button type="submit" className={secondary}>
                      {t('save')}
                    </button>
                  </ActionForm>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-slate-500">{t('reminders.hint')}</p>
    </>
  );
}
