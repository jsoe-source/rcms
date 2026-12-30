import { EVENT_KINDS, MAX_RESPONSE_DAYS } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { listResponseDefaults } from '@/lib/events/response';
import { ActionForm } from '../action-form';
import { setEventResponseDefaultAction } from '../company-actions';
import { input, secondary } from '../styles';
import { SettingsHeading } from '../settings-heading';

export const dynamic = 'force-dynamic';

/**
 * Default response days per event type (S5.2). They only prefill the response
 * date of a new event; the regulator's letter always wins. No built-in values.
 */
export default async function EventResponseDefaultsPage() {
  const session = await requirePermission('tenant.manage');
  const [t, tEvents, defaults] = await Promise.all([
    getTranslations('company'),
    getTranslations('events'),
    listResponseDefaults(getDb(), session.tenantId),
  ]);
  return (
    <>
      <SettingsHeading icon="eventResponses">{t('eventResponses.title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('eventResponses.intro')}</p>
      <div className="mt-6 overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th className="px-4 py-2 font-medium">{t('eventResponses.kind')}</th>
              <th className="px-4 py-2 font-medium">{t('eventResponses.days')}</th>
            </tr>
          </thead>
          <tbody>
            {EVENT_KINDS.map((kind) => {
              const days = defaults[kind];
              return (
                <tr key={kind} className="border-t border-slate-100 align-top">
                  <td className="px-4 py-3 font-medium">
                    {tEvents(`kinds.${kind}`)}
                    {days === undefined ? (
                      <span className="block text-xs font-normal text-slate-500">
                        {t('eventResponses.notSet')}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2">
                    <ActionForm
                      action={setEventResponseDefaultAction}
                      className="flex flex-wrap gap-2"
                    >
                      <input type="hidden" name="kind" value={kind} />
                      <input
                        name="days"
                        type="number"
                        required
                        min={0}
                        max={MAX_RESPONSE_DAYS}
                        step={1}
                        defaultValue={days ?? ''}
                        aria-label={t('eventResponses.days')}
                        placeholder={t('eventResponses.days')}
                        className={`${input} w-40`}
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
    </>
  );
}
