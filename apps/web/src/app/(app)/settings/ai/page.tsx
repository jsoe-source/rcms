import {
  AI_FEATURE_GROUP,
  AI_FEATURES,
  AI_PROVIDERS,
  ANTHROPIC_MODELS,
  formatUsd,
} from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getAiOverview } from '@/lib/ai/settings';
import { getDb } from '@/lib/db';
import { ActionForm } from '../action-form';
import { card, input, secondary } from '../styles';
import { saveAiSettingsAction } from './actions';
import { TestConnection } from './test-connection';
import { SettingsHeading } from '../settings-heading';

export const dynamic = 'force-dynamic';

const groups = ['reader', 'drafter'] as const;

/**
 * Company AI settings (S7.1, ADR 0032): main switch, one switch per feature,
 * provider, model and monthly cap. AI is off until an admin turns it on.
 */
export default async function AiSettingsPage() {
  const session = await requirePermission('tenant.manage');
  const [t, format, overview] = await Promise.all([
    getTranslations('company.ai'),
    getFormatter(),
    getAiOverview(getDb(), session.tenantId),
  ]);
  const { settings, spentMicroUsd, recent, configured } = overview;
  const cap = settings.monthlyCapMicroUsd;
  return (
    <>
      <SettingsHeading icon="ai">{t('title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('intro')}</p>
      <p className="mt-2 text-sm font-medium">
        {settings.enabled ? t('statusOn') : t('statusOff')}
      </p>

      <ActionForm action={saveAiSettingsAction} className={`mt-6 space-y-6 ${card}`}>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="enabled"
            defaultChecked={settings.enabled}
            className="mt-1"
          />
          <span>
            <span className="font-medium">{t('enable')}</span>
            <span className="block text-xs text-slate-500">{t('enableHint')}</span>
          </span>
        </label>

        <fieldset className="space-y-4">
          <legend className="font-semibold">{t('features.title')}</legend>
          <p className="text-xs text-slate-500">{t('features.hint')}</p>
          {groups.map((group) => (
            <div key={group}>
              <p className="text-sm font-medium">{t(`features.groups.${group}`)}</p>
              <ul className="mt-1 space-y-1">
                {AI_FEATURES.filter((f) => AI_FEATURE_GROUP[f] === group).map((feature) => (
                  <li key={feature}>
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="features"
                        value={feature}
                        defaultChecked={settings.features.includes(feature)}
                        className="mt-1"
                      />
                      <span>
                        {t(`features.names.${feature}`)}
                        <span className="block text-xs text-slate-500">
                          {t(`features.descriptions.${feature}`)}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </fieldset>

        <fieldset className="grid gap-4 sm:grid-cols-3">
          <legend className="mb-2 font-semibold sm:col-span-3">{t('engine.title')}</legend>
          <label className="text-sm">
            {t('engine.provider')}
            <select
              name="provider"
              defaultValue={settings.provider ?? ''}
              className={`${input} mt-1 block w-full`}
            >
              <option value="">{t('engine.choose')}</option>
              {AI_PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {t(`engine.providers.${p}`)}
                  {configured[p] ? '' : ` (${t('engine.noCredentials')})`}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            {t('engine.model')}
            <input
              name="model"
              list="ai-models"
              maxLength={100}
              defaultValue={settings.model ?? ''}
              placeholder={ANTHROPIC_MODELS[0]}
              className={`${input} mt-1 block w-full`}
            />
            <datalist id="ai-models">
              {ANTHROPIC_MODELS.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
          <label className="text-sm">
            {t('engine.cap')}
            <input
              name="capUsd"
              inputMode="decimal"
              maxLength={12}
              defaultValue={cap === null ? '' : (cap / 1_000_000).toFixed(2)}
              placeholder="0.00"
              className={`${input} mt-1 block w-full`}
            />
          </label>
          <p className="text-xs text-slate-500 sm:col-span-3">{t('engine.hint')}</p>
        </fieldset>

        <p className="text-xs text-amber-700">{t('dataNotice')}</p>
        <button type="submit" className={secondary}>
          {t('save')}
        </button>
      </ActionForm>

      <section className={`mt-10 ${card}`}>
        <h2 className="font-semibold">{t('usage.title')}</h2>
        <p className="mt-1 text-sm">
          {cap === null
            ? t('usage.spentNoCap', { spent: formatUsd(spentMicroUsd) })
            : t('usage.spent', { spent: formatUsd(spentMicroUsd), cap: formatUsd(cap) })}
        </p>
        <div className="mt-4">
          <TestConnection />
          <p className="mt-1 text-xs text-slate-500">{t('test.hint')}</p>
        </div>
        {recent.length ? (
          <table className="mt-6 w-full text-sm">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1 pr-3 font-medium">{t('usage.when')}</th>
                <th className="py-1 pr-3 font-medium">{t('usage.purpose')}</th>
                <th className="py-1 pr-3 font-medium">{t('usage.model')}</th>
                <th className="py-1 pr-3 font-medium">{t('usage.result')}</th>
                <th className="py-1 pr-3 text-right font-medium">{t('usage.tokens')}</th>
                <th className="py-1 text-right font-medium">{t('usage.cost')}</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((c) => (
                <tr key={c.id} className="border-t border-slate-100">
                  <td className="py-1 pr-3">
                    {format.dateTime(c.createdAt, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      timeZone: 'Asia/Jakarta',
                    })}
                  </td>
                  <td className="py-1 pr-3 font-mono text-xs">{c.purpose}</td>
                  <td className="py-1 pr-3 font-mono text-xs">{c.model}</td>
                  <td className="py-1 pr-3">
                    {t(`usage.statuses.${c.status}`)}
                    {c.errorCode ? ` (${c.errorCode})` : ''}
                  </td>
                  <td className="py-1 pr-3 text-right">
                    {format.number(c.inputTokens + c.outputTokens)}
                  </td>
                  <td className="py-1 text-right">{formatUsd(c.costMicroUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="mt-4 text-sm text-slate-500">{t('usage.none')}</p>
        )}
      </section>
    </>
  );
}
