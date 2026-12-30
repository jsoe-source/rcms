import { formatReminderDays, RISK_RATINGS } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import {
  getEmailNotifications,
  getEscalationPolicy,
  getReminderPolicies,
} from '@/lib/reminders/service';
import { ActionForm } from '../action-form';
import {
  setEmailNotificationsAction,
  setEscalationPolicyAction,
  setReminderPolicyAction,
} from '../company-actions';
import { card, input, secondary } from '../styles';
import { SettingsHeading } from '../settings-heading';

export const dynamic = 'force-dynamic';

/** Company reminder schedule per risk rating (S3.1). No built-in values. */
export default async function ReminderSettingsPage() {
  const session = await requirePermission('tenant.manage');
  const [t, tObl, policies, escalation, emailOn] = await Promise.all([
    getTranslations('company'),
    getTranslations('obligations'),
    getReminderPolicies(getDb(), session.tenantId),
    getEscalationPolicy(getDb(), session.tenantId),
    getEmailNotifications(getDb(), session.tenantId),
  ]);
  const smtpReady = Boolean(process.env.SMTP_URL && process.env.EMAIL_FROM);
  return (
    <>
      <SettingsHeading icon="reminders">{t('reminders.title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('reminders.intro')}</p>
      <div className="mt-6 overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-sm">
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
      </div>
      <p className="mt-3 text-xs text-slate-500">{t('reminders.hint')}</p>

      <section className={`mt-10 ${card}`}>
        <h2 className="font-semibold">{t('escalation.title')}</h2>
        <p className="mt-1 text-sm text-slate-600">{t('escalation.intro')}</p>
        <ActionForm action={setEscalationPolicyAction} className="mt-4 space-y-3 text-sm">
          <p>{t('escalation.overdueStep')}</p>
          <label className="flex flex-wrap items-center gap-2">
            {t('escalation.headStep')}
            <input
              name="headAfterDays"
              type="number"
              min={1}
              max={365}
              step={1}
              defaultValue={escalation.headAfterDays ?? ''}
              aria-label={t('escalation.headDays')}
              className={`${input} w-24`}
            />
            {t('escalation.daysOverdue')}
          </label>
          <label className="flex flex-wrap items-center gap-2">
            {t('escalation.complianceStep')}
            <input
              name="complianceAfterDays"
              type="number"
              min={1}
              max={365}
              step={1}
              defaultValue={escalation.complianceAfterDays ?? ''}
              aria-label={t('escalation.complianceDays')}
              className={`${input} w-24`}
            />
            {t('escalation.daysOverdue')}
          </label>
          <p className="text-xs text-slate-500">{t('escalation.hint')}</p>
          <button type="submit" className={secondary}>
            {t('save')}
          </button>
        </ActionForm>
      </section>

      <section className={`mt-10 ${card}`}>
        <h2 className="font-semibold">{t('email.title')}</h2>
        <p className="mt-1 text-sm text-slate-600">{t('email.intro')}</p>
        <ActionForm action={setEmailNotificationsAction} className="mt-4 space-y-3 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" name="emailNotifications" defaultChecked={emailOn} />
            {t('email.enable')}
          </label>
          {smtpReady ? null : <p className="text-xs text-amber-700">{t('email.notConfigured')}</p>}
          <p className="text-xs text-slate-500">{t('email.hint')}</p>
          <button type="submit" className={secondary}>
            {t('save')}
          </button>
        </ActionForm>
      </section>
    </>
  );
}
