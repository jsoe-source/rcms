import { can, formatHours, jakartaToday } from '@rcms/core';
import { PageHeading } from '@rcms/ui';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { getPerson, peopleFormOptions } from '@/lib/people/service';
import {
  addTrainingAction,
  archivePersonAction,
  archiveStaffLicenseAction,
  archiveTrainingAction,
  updatePersonAction,
} from '../actions';
import { PeopleForm } from '../people-form';
import { PersonFields } from '../person-fields';
import { StaffLicenseForm } from './staff-license-form';

export const dynamic = 'force-dynamic';

const input = 'mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm';
const card = 'rounded-lg border border-slate-200 bg-white p-5';

/** One person: details, licenses and certificates, training and this year's CPD (S4.2). */
export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('obligation.read');
  const { id } = await params;
  const db = getDb();
  const today = jakartaToday(new Date());
  const p = await getPerson(db, session.tenantId, id, today);
  if (!p) notFound();
  const canWrite = can(session.role, 'obligation.write') && !p.archivedAt;
  const [t, format, options] = await Promise.all([
    getTranslations('people'),
    getFormatter(),
    peopleFormOptions(db, session.tenantId),
  ]);
  const date = (d: string | null) =>
    d ? format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' }) : '—';

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/people" className="text-sm text-slate-600 underline">
        {t('back')}
      </Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <PageHeading>{p.fullName}</PageHeading>
          <p className="mt-1 text-sm text-slate-600">
            {[p.position, p.employeeNo, p.departmentName, p.legalEntityName]
              .filter(Boolean)
              .join(' · ') || '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {p.userName ? t('linkedUser', { name: p.userName }) : t('noLogin')}
          </p>
          {p.archivedAt ? (
            <p className="mt-2 inline-block rounded bg-slate-100 px-2 py-0.5 text-xs">
              {t('archived')}
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-6">
          <section className={card}>
            <h2 className="font-semibold">{t('licenses.title')}</h2>
            {p.licenses.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">{t('licenses.empty')}</p>
            ) : (
              <table className="mt-3 w-full text-sm">
                <thead className="text-left text-slate-500">
                  <tr>
                    <th className="py-1 font-medium">{t('licenses.type')}</th>
                    <th className="py-1 font-medium">{t('licenses.number')}</th>
                    <th className="py-1 font-medium">{t('licenses.expiresOn')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {p.licenses.map((l) => (
                    <tr key={l.id} className="align-top">
                      <td className="py-2">
                        <span className="font-medium">{l.typeName}</span>
                        {l.issuerName ? (
                          <span className="block text-xs text-slate-500">
                            {l.issuerShortName ?? l.issuerName}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2 text-slate-600">
                        {l.licenseNumber ?? '—'}
                        {l.fileName ? (
                          <a
                            href={`/staff-licenses/${l.id}`}
                            className="block text-xs text-sky-800 underline"
                          >
                            {l.fileName}
                          </a>
                        ) : null}
                      </td>
                      <td className="py-2">
                        {l.status === 'no_expiry' ? (
                          <span className="text-slate-500">{t('licenses.noExpiry')}</span>
                        ) : (
                          <>
                            {date(l.expiresOn)}
                            {l.status === 'expired' ? (
                              <span className="ml-2 rounded bg-red-50 px-2 py-0.5 text-xs font-medium text-red-800">
                                {t('licenses.expired')}
                              </span>
                            ) : null}
                          </>
                        )}
                      </td>
                      <td className="py-2 text-right">
                        {canWrite ? (
                          <form action={archiveStaffLicenseAction}>
                            <input type="hidden" name="licenseId" value={l.id} />
                            <input type="hidden" name="personId" value={p.id} />
                            <button type="submit" className="text-xs text-slate-500 underline">
                              {t('remove')}
                            </button>
                          </form>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {canWrite ? (
              options.types.length ? (
                <details className="mt-3">
                  <summary className="cursor-pointer text-sm font-medium">
                    {t('licenses.add')}
                  </summary>
                  <StaffLicenseForm personId={p.id} types={options.types} />
                </details>
              ) : (
                <p className="mt-3 text-sm text-slate-500">
                  {t('licenses.noTypes')}{' '}
                  {can(session.role, 'tenant.manage') ? (
                    <Link href="/settings/certification-types" className="underline">
                      {t('licenses.manageTypes')}
                    </Link>
                  ) : null}
                </p>
              )
            ) : null}
          </section>

          <section className={card}>
            <h2 className="font-semibold">{t('training.title')}</h2>
            {p.training.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">{t('training.empty')}</p>
            ) : (
              <table className="mt-3 w-full text-sm">
                <thead className="text-left text-slate-500">
                  <tr>
                    <th className="py-1 font-medium">{t('training.course')}</th>
                    <th className="py-1 font-medium">{t('training.completedOn')}</th>
                    <th className="py-1 text-right font-medium">{t('training.hours')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {p.training.map((r) => (
                    <tr key={r.id} className="align-top">
                      <td className="py-2">
                        <span className="font-medium">{r.title}</span>
                        <span className="block text-xs text-slate-500">
                          {[r.provider, r.typeName].filter(Boolean).join(' · ')}
                        </span>
                      </td>
                      <td className="py-2 text-slate-600">{date(r.completedOn)}</td>
                      <td className="py-2 text-right text-slate-600">
                        {formatHours(r.hoursTenths)}
                      </td>
                      <td className="py-2 text-right">
                        {canWrite ? (
                          <form action={archiveTrainingAction}>
                            <input type="hidden" name="trainingId" value={r.id} />
                            <input type="hidden" name="personId" value={p.id} />
                            <button type="submit" className="text-xs text-slate-500 underline">
                              {t('remove')}
                            </button>
                          </form>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {canWrite ? (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-medium">
                  {t('training.add')}
                </summary>
                <PeopleForm
                  action={addTrainingAction}
                  resetOnDone
                  className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2"
                >
                  <input type="hidden" name="personId" value={p.id} />
                  <label className="block text-sm sm:col-span-2">
                    <span className="font-medium">{t('training.course')}</span>
                    <input name="title" required maxLength={300} className={input} />
                  </label>
                  <label className="block text-sm">
                    <span className="font-medium">{t('training.provider')}</span>
                    <input name="provider" maxLength={200} className={input} />
                  </label>
                  <label className="block text-sm">
                    <span className="font-medium">{t('training.completedOn')}</span>
                    <input name="completedOn" type="date" required className={input} />
                  </label>
                  <label className="block text-sm">
                    <span className="font-medium">{t('training.hours')}</span>
                    <input name="hours" inputMode="decimal" placeholder="1.5" className={input} />
                  </label>
                  <label className="block text-sm">
                    <span className="font-medium">{t('training.countsToward')}</span>
                    <select name="certificationTypeId" defaultValue="" className={input}>
                      <option value="">{t('training.none')}</option>
                      {options.types.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white"
                    >
                      {t('training.add')}
                    </button>
                  </div>
                </PeopleForm>
              </details>
            ) : null}
          </section>
        </div>

        <aside className="space-y-6">
          <section className={card}>
            <h2 className="font-semibold">{t('cpd.title', { year: p.year })}</h2>
            {p.cpd.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">{t('cpd.none')}</p>
            ) : (
              <ul className="mt-2 space-y-2 text-sm">
                {p.cpd.map((c) => (
                  <li key={c.certificationTypeId}>
                    <span className="font-medium">{c.typeName}</span>
                    <span className="block text-xs text-slate-600">
                      {c.requiredTenths === null
                        ? t('cpd.noTarget', { done: formatHours(c.doneTenths) })
                        : t('cpd.progress', {
                            done: formatHours(c.doneTenths),
                            required: formatHours(c.requiredTenths),
                          })}
                    </span>
                    {c.shortTenths > 0 ? (
                      <span className="text-xs text-amber-800">
                        {t('cpd.short', { hours: formatHours(c.shortTenths) })}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-slate-500">{t('cpd.hint')}</p>
          </section>

          {canWrite ? (
            <section className={card}>
              <details>
                <summary className="cursor-pointer font-semibold">{t('edit')}</summary>
                <PeopleForm action={updatePersonAction} className="mt-3 space-y-3">
                  <input type="hidden" name="id" value={p.id} />
                  <PersonFields options={options} values={p} />
                  <button
                    type="submit"
                    className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white"
                  >
                    {t('save')}
                  </button>
                </PeopleForm>
              </details>
              <form action={archivePersonAction} className="mt-4 border-t border-slate-100 pt-4">
                <input type="hidden" name="id" value={p.id} />
                <button
                  type="submit"
                  className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm text-red-700 hover:bg-red-50"
                >
                  {t('archive')}
                </button>
                <p className="mt-1 text-xs text-slate-500">{t('archiveHint')}</p>
              </form>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
