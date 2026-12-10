'use client';

import { BUSINESS_DAY_RULES, RENEWAL_DECISION_KINDS, RISK_RATINGS } from '@rcms/core';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

const input = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';

export interface RenewalOptions {
  members: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  defaults: { documentKind: string; leadDays: number; businessDayRule: string }[];
}

export interface RenewalValues {
  plan: string | null;
  picUserId: string | null;
  backupPicUserId: string | null;
  departmentId: string | null;
  leadDays: number | null;
  businessDayRule: string | null;
  riskRating: string | null;
  reason: string | null;
}

/**
 * The renewal decision (R8.2), shared by the upload form and the document
 * page. Lead time and weekend rule come from the company default for the
 * document type until the person types their own; nothing else is guessed.
 */
export function RenewalFields({
  kind,
  options,
  initial,
  note,
  problems = [],
  fallback: fallbackOverride,
}: {
  kind: string;
  options: RenewalOptions;
  initial?: Partial<RenewalValues>;
  /** A line under the heading, such as "Prefilled from the previous version". */
  note?: string;
  problems?: string[];
  /** Lead time and rule defaults from elsewhere, such as a certification type (S4.2). */
  fallback?: { leadDays: number | null; businessDayRule: string | null } | null;
}) {
  const t = useTranslations('documents.renewal');
  const tObl = useTranslations('obligations');
  const required = (RENEWAL_DECISION_KINDS as readonly string[]).includes(kind);
  const [plan, setPlan] = useState<string>(initial?.plan ?? '');
  const [leadDays, setLeadDays] = useState<string | null>(
    initial?.leadDays === null || initial?.leadDays === undefined ? null : String(initial.leadDays),
  );
  const [rule, setRule] = useState<string | null>(initial?.businessDayRule ?? null);
  const fallback =
    fallbackOverride !== undefined
      ? fallbackOverride
      : options.defaults.find((d) => d.documentKind === kind);
  const plans = required
    ? (['renew', 'not_renewed'] as const)
    : (['', 'renew', 'not_renewed'] as const);

  return (
    <div className="@container space-y-4">
      {note ? <p className="text-xs text-slate-500">{note}</p> : null}
      {required ? <p className="text-xs text-slate-500">{t('requiredHint')}</p> : null}
      {problems.length ? (
        <ul role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-900">
          {problems.map((p) => (
            <li key={p}>{t(`problems.${p as 'pic'}`)}</li>
          ))}
        </ul>
      ) : null}
      <div className="space-y-2">
        {plans.map((p) => (
          <label key={p || 'none'} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="plan"
              value={p}
              checked={plan === p}
              onChange={() => setPlan(p)}
              className="mt-1"
            />
            <span>
              {p ? t(`plans.${p}`) : t('undecided')}
              {p ? (
                <span className="block text-xs text-slate-500">{t(`planHints.${p}`)}</span>
              ) : null}
            </span>
          </label>
        ))}
      </div>

      {plan === 'renew' ? (
        <div className="grid gap-4 @md:grid-cols-2">
          <label className="block">
            <span className="text-sm font-medium">{t('pic')}</span>
            <select name="picUserId" defaultValue={initial?.picUserId ?? ''} className={input}>
              <option value="">{t('choose')}</option>
              {options.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-sm font-medium">{t('backupPic')}</span>
            <select
              name="backupPicUserId"
              defaultValue={initial?.backupPicUserId ?? ''}
              className={input}
            >
              <option value="">{t('none')}</option>
              {options.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-sm font-medium">{t('department')}</span>
            <select
              name="departmentId"
              defaultValue={initial?.departmentId ?? ''}
              className={input}
            >
              <option value="">{t('none')}</option>
              {options.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-sm font-medium">{t('risk')}</span>
            <select name="riskRating" defaultValue={initial?.riskRating ?? ''} className={input}>
              <option value="">{t('choose')}</option>
              {RISK_RATINGS.map((r) => (
                <option key={r} value={r}>
                  {tObl(`risks.${r}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-sm font-medium">{t('leadDays')}</span>
            <input
              name="leadDays"
              type="number"
              min={0}
              max={3650}
              step={1}
              value={leadDays ?? (fallback?.leadDays != null ? String(fallback.leadDays) : '')}
              onChange={(e) => setLeadDays(e.target.value)}
              className={input}
            />
            <span className="mt-1 block text-xs text-slate-500">
              {fallback?.leadDays != null
                ? t('leadDaysDefault', { days: fallback.leadDays })
                : t('noDefault')}
            </span>
          </label>
          <label className="block">
            <span className="text-sm font-medium">{t('businessDayRule')}</span>
            <select
              name="businessDayRule"
              value={rule ?? fallback?.businessDayRule ?? ''}
              onChange={(e) => setRule(e.target.value)}
              className={input}
            >
              <option value="">{t('choose')}</option>
              {BUSINESS_DAY_RULES.map((r) => (
                <option key={r} value={r}>
                  {tObl(`businessDayRules.${r}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}

      {plan === 'not_renewed' ? (
        <label className="block">
          <span className="text-sm font-medium">{t('reason')}</span>
          <input
            name="reason"
            maxLength={500}
            defaultValue={initial?.reason ?? ''}
            className={input}
          />
        </label>
      ) : null}
    </div>
  );
}
