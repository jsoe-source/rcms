import { BUSINESS_DAY_RULES } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { renewalFormOptions } from '@/lib/documents/renewal';
import { DOCUMENT_KINDS } from '@/lib/documents/service';
import { ActionForm } from '../action-form';
import { setRenewalDefaultAction } from '../company-actions';
import { input, secondary } from '../styles';
import { SettingsHeading } from '../settings-heading';

export const dynamic = 'force-dynamic';

/** Company defaults for renewal lead time per document type (R8.2). No built-in values. */
export default async function RenewalDefaultsPage() {
  const session = await requirePermission('tenant.manage');
  const [t, tDocs, tObl, { defaults }] = await Promise.all([
    getTranslations('company'),
    getTranslations('documents'),
    getTranslations('obligations'),
    renewalFormOptions(getDb(), session.tenantId),
  ]);
  return (
    <>
      <SettingsHeading icon="renewals">{t('renewals.title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('renewals.intro')}</p>
      <div className="mt-6 overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th className="px-4 py-2 font-medium">{t('renewals.kind')}</th>
              <th className="px-4 py-2 font-medium">
                {t('renewals.leadDays')} · {t('renewals.businessDayRule')}
              </th>
            </tr>
          </thead>
          <tbody>
            {DOCUMENT_KINDS.map((kind) => {
              const current = defaults.find((d) => d.documentKind === kind);
              return (
                <tr key={kind} className="border-t border-slate-100 align-top">
                  <td className="px-4 py-3 font-medium">
                    {tDocs(`kinds.${kind}`)}
                    {current ? null : (
                      <span className="block text-xs font-normal text-slate-500">
                        {t('renewals.notSet')}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    <ActionForm action={setRenewalDefaultAction} className="flex flex-wrap gap-2">
                      <input type="hidden" name="documentKind" value={kind} />
                      <input
                        name="leadDays"
                        type="number"
                        required
                        min={0}
                        max={3650}
                        step={1}
                        defaultValue={current?.leadDays ?? ''}
                        aria-label={t('renewals.leadDays')}
                        placeholder={t('renewals.leadDays')}
                        className={`${input} w-40`}
                      />
                      <select
                        name="businessDayRule"
                        required
                        defaultValue={current?.businessDayRule ?? ''}
                        aria-label={t('renewals.businessDayRule')}
                        className={input}
                      >
                        <option value="" disabled>
                          {t('renewals.businessDayRule')}
                        </option>
                        {BUSINESS_DAY_RULES.map((r) => (
                          <option key={r} value={r}>
                            {tObl(`businessDayRules.${r}`)}
                          </option>
                        ))}
                      </select>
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
