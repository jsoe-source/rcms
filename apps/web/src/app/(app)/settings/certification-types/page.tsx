import { BUSINESS_DAY_RULES } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { listCertificationTypes, listIssuers } from '@/lib/company/service';
import { getDb } from '@/lib/db';
import { ActionForm } from '../action-form';
import {
  archiveCertificationTypeAction,
  createCertificationTypeAction,
  updateCertificationTypeAction,
} from '../company-actions';
import { card, danger, input, primary, secondary } from '../styles';
import { SettingsHeading } from '../settings-heading';

export const dynamic = 'force-dynamic';

/** Kinds of staff license and certificate (S4.2). No built-in list. */
export default async function CertificationTypesPage() {
  const session = await requirePermission('tenant.manage');
  const [t, tObl, types, issuers] = await Promise.all([
    getTranslations('company'),
    getTranslations('obligations'),
    listCertificationTypes(getDb(), session.tenantId),
    listIssuers(getDb(), session.tenantId),
  ]);
  const active = types.filter((c) => !c.archivedAt);
  const archived = types.filter((c) => c.archivedAt);
  const activeIssuers = issuers.filter((i) => !i.archivedAt);
  const fields = (c?: (typeof active)[number]) => (
    <>
      <input
        name="name"
        required
        maxLength={200}
        defaultValue={c?.name ?? ''}
        placeholder={t('certificationTypes.name')}
        aria-label={t('certificationTypes.name')}
        className={`${input} w-64`}
      />
      <select
        name="issuerId"
        defaultValue={c?.issuerId ?? ''}
        aria-label={t('certificationTypes.issuer')}
        className={input}
      >
        <option value="">{t('certificationTypes.noIssuer')}</option>
        {activeIssuers.map((i) => (
          <option key={i.id} value={i.id}>
            {i.shortName ?? i.name}
          </option>
        ))}
        {c?.issuerId && !activeIssuers.some((i) => i.id === c.issuerId) ? (
          <option value={c.issuerId}>{c.issuerName}</option>
        ) : null}
      </select>
      <input
        name="renewalLeadDays"
        type="number"
        min={0}
        max={3650}
        step={1}
        defaultValue={c?.renewalLeadDays ?? ''}
        placeholder={t('certificationTypes.leadDays')}
        aria-label={t('certificationTypes.leadDays')}
        className={`${input} w-48`}
      />
      <select
        name="renewalBusinessDayRule"
        defaultValue={c?.renewalBusinessDayRule ?? ''}
        aria-label={t('certificationTypes.businessDayRule')}
        className={input}
      >
        <option value="">{t('certificationTypes.noRule')}</option>
        {BUSINESS_DAY_RULES.map((r) => (
          <option key={r} value={r}>
            {tObl(`businessDayRules.${r}`)}
          </option>
        ))}
      </select>
    </>
  );
  return (
    <>
      <SettingsHeading icon="certificationTypes">{t('certificationTypes.title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('certificationTypes.intro')}</p>

      <section className={`mt-6 ${card}`}>
        <h2 className="font-semibold">{t('certificationTypes.add')}</h2>
        <ActionForm
          action={createCertificationTypeAction}
          resetOnDone
          className="mt-3 flex flex-wrap items-center gap-2"
        >
          {fields()}
          <button type="submit" className={primary}>
            {t('add')}
          </button>
        </ActionForm>
        <p className="mt-2 text-xs text-slate-500">{t('certificationTypes.renewalHint')}</p>
      </section>

      {active.length === 0 ? (
        <p className="mt-6 text-sm text-slate-500">{t('certificationTypes.empty')}</p>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">{t('certificationTypes.name')}</th>
                <th className="px-4 py-2 font-medium">{t('certificationTypes.holders')}</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {active.map((c) => (
                <tr key={c.id} className="border-t border-slate-100 align-top">
                  <td className="px-4 py-2">
                    <ActionForm
                      action={updateCertificationTypeAction}
                      className="flex flex-wrap gap-2"
                    >
                      <input type="hidden" name="id" value={c.id} />
                      {fields(c)}
                      <button type="submit" className={secondary}>
                        {t('save')}
                      </button>
                    </ActionForm>
                  </td>
                  <td className="px-4 py-2 text-slate-600">
                    {c.licenseCount > 0 ? (
                      <Link href={`/people?type=${c.id}`} className="underline">
                        {c.licenseCount}
                      </Link>
                    ) : (
                      0
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <ActionForm action={archiveCertificationTypeAction}>
                      <input type="hidden" name="id" value={c.id} />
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
      <p className="mt-3 text-xs text-slate-500">{t('certificationTypes.archiveHint')}</p>
      {archived.length ? (
        <p className="mt-4 text-sm text-slate-500">
          {t('archived')}: {archived.map((c) => c.name).join(', ')}
        </p>
      ) : null}
    </>
  );
}
