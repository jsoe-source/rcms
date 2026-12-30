import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { ISSUER_KINDS, listIssuers } from '@/lib/company/service';
import { getDb } from '@/lib/db';
import { ActionForm } from '../action-form';
import { archiveIssuerAction, createIssuerAction, updateIssuerAction } from '../company-actions';
import { card, danger, input, primary, secondary } from '../styles';
import { SettingsHeading } from '../settings-heading';

export const dynamic = 'force-dynamic';

export default async function IssuersPage() {
  const session = await requirePermission('tenant.manage');
  const [t, tDocs, issuers] = await Promise.all([
    getTranslations('company'),
    getTranslations('documents'),
    listIssuers(getDb(), session.tenantId),
  ]);
  const active = issuers.filter((i) => !i.archivedAt);
  const archived = issuers.filter((i) => i.archivedAt);
  const kindSelect = (defaultValue: string) => (
    <select
      name="kind"
      required
      defaultValue={defaultValue}
      aria-label={t('issuers.kind')}
      className={input}
    >
      <option value="" disabled>
        {t('issuers.kind')}
      </option>
      {ISSUER_KINDS.map((k) => (
        <option key={k} value={k}>
          {tDocs(`issuerKinds.${k}`)}
        </option>
      ))}
    </select>
  );

  return (
    <>
      <SettingsHeading icon="issuers">{t('issuers.title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('issuers.intro')}</p>

      <section className={`mt-6 ${card}`}>
        <h2 className="font-semibold">{t('issuers.add')}</h2>
        <ActionForm
          action={createIssuerAction}
          resetOnDone
          className="mt-3 flex flex-wrap items-center gap-2"
        >
          <input
            name="name"
            required
            maxLength={200}
            placeholder={t('issuers.name')}
            aria-label={t('issuers.name')}
            className={`${input} w-72`}
          />
          <input
            name="shortName"
            maxLength={40}
            placeholder={t('issuers.shortName')}
            aria-label={t('issuers.shortName')}
            className={`${input} w-32`}
          />
          {kindSelect('')}
          <button type="submit" className={primary}>
            {t('add')}
          </button>
        </ActionForm>
      </section>

      {active.length === 0 ? (
        <p className="mt-6 text-sm text-slate-500">{t('issuers.empty')}</p>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">{t('issuers.name')}</th>
                <th className="px-4 py-2 font-medium">{t('issuers.documents')}</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {active.map((i) => (
                <tr key={i.id} className="border-t border-slate-100 align-top">
                  <td className="px-4 py-2">
                    <ActionForm action={updateIssuerAction} className="flex flex-wrap gap-2">
                      <input type="hidden" name="id" value={i.id} />
                      <input
                        name="name"
                        defaultValue={i.name}
                        required
                        maxLength={200}
                        aria-label={t('issuers.name')}
                        className={`${input} w-64`}
                      />
                      <input
                        name="shortName"
                        defaultValue={i.shortName ?? ''}
                        maxLength={40}
                        placeholder={t('issuers.shortName')}
                        aria-label={t('issuers.shortName')}
                        className={`${input} w-28`}
                      />
                      {kindSelect(i.kind)}
                      <button type="submit" className={secondary}>
                        {t('save')}
                      </button>
                    </ActionForm>
                  </td>
                  <td className="px-4 py-2 text-slate-600">
                    {i.documentCount > 0 ? (
                      <Link href={`/documents?issuer=${i.id}`} className="underline">
                        {i.documentCount}
                      </Link>
                    ) : (
                      0
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <ActionForm action={archiveIssuerAction}>
                      <input type="hidden" name="id" value={i.id} />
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
      <p className="mt-3 text-xs text-slate-500">{t('issuers.archiveHint')}</p>
      {archived.length ? (
        <p className="mt-4 text-sm text-slate-500">
          {t('archived')}: {archived.map((i) => i.name).join(', ')}
        </p>
      ) : null}
    </>
  );
}
