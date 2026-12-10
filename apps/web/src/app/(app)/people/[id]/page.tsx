import { can, jakartaToday, obligationCode } from '@rcms/core';
import { PageHeading } from '@rcms/ui';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Fragment } from 'react';
import { notFound } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { listPersonAssignments, roleOptions } from '@/lib/people/roles';
import { getPerson, peopleFormOptions } from '@/lib/people/service';
import {
  archivePersonAction,
  archiveStaffLicenseAction,
  endRoleAssignmentAction,
  updatePersonAction,
} from '../actions';
import { PeopleForm } from '../people-form';
import { PersonFields } from '../person-fields';
import { RoleAssignForm } from './role-assign-form';
import { StaffLicenseForm } from './staff-license-form';
import { StaffRenewalForm } from './staff-renewal-form';

export const dynamic = 'force-dynamic';

const card = 'rounded-lg border border-slate-200 bg-white p-5';

/** One person: details, licenses and certificates (S4.2). */
export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('obligation.read');
  const { id } = await params;
  const db = getDb();
  const today = jakartaToday(new Date());
  const p = await getPerson(db, session.tenantId, id, today);
  if (!p) notFound();
  const canWrite = can(session.role, 'obligation.write') && !p.archivedAt;
  const [t, format, options, assignments, roles] = await Promise.all([
    getTranslations('people'),
    getFormatter(),
    peopleFormOptions(db, session.tenantId),
    listPersonAssignments(db, session.tenantId, id, today),
    roleOptions(db, session.tenantId),
  ]);
  const date = (d: string | null) =>
    d ? format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' }) : '—';
  const renewalOptions = {
    members: options.members,
    departments: options.departments,
    defaults: [],
  };
  const typeDefaults = (typeId: string) => {
    const c = options.types.find((x) => x.id === typeId);
    return c ? { leadDays: c.renewalLeadDays, businessDayRule: c.renewalBusinessDayRule } : null;
  };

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
                    <Fragment key={l.id}>
                      <tr className="align-top">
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
                      {l.expiresOn ? (
                        <tr className="border-t-0">
                          <td colSpan={4} className="pb-3 text-xs">
                            <span className="font-medium text-slate-700">
                              {t('renewal.title')}:{' '}
                            </span>
                            {l.renewal ? (
                              <>
                                {l.renewal.status === 'draft'
                                  ? t('renewal.draft')
                                  : l.renewal.picName
                                    ? t('renewal.tracked', {
                                        pic: l.renewal.picName,
                                        due: date(l.renewal.dueOn),
                                      })
                                    : t('renewal.trackedNoPic', {
                                        due: date(l.renewal.dueOn),
                                      })}{' '}
                                <Link
                                  href={`/obligations/${l.renewal.obligationId}`}
                                  className="text-sky-800 underline"
                                >
                                  {t('renewal.open', { number: obligationCode(l.renewal.number) })}
                                </Link>
                              </>
                            ) : l.renewalPlan === 'not_renewed' ? (
                              <span className="text-slate-600">
                                {t('renewal.notRequired', { reason: l.noRenewalReason ?? '' })}
                              </span>
                            ) : (
                              <span className="text-amber-800">{t('renewal.missing')}</span>
                            )}
                            {canWrite ? (
                              <details className="mt-1">
                                <summary className="cursor-pointer text-slate-600 underline">
                                  {t('renewal.change')}
                                </summary>
                                <StaffRenewalForm
                                  personId={p.id}
                                  licenseId={l.id}
                                  options={renewalOptions}
                                  fallback={typeDefaults(l.certificationTypeId)}
                                  initial={{
                                    plan: l.renewalPlan,
                                    reason: l.noRenewalReason,
                                    leadDays: l.renewalLeadDays,
                                    picUserId: l.renewal?.picUserId ?? null,
                                    backupPicUserId: l.renewal?.backupPicUserId ?? null,
                                    departmentId: l.renewal?.departmentId ?? null,
                                    riskRating: l.renewal?.riskRating ?? null,
                                    businessDayRule: l.renewal?.businessDayRule ?? null,
                                  }}
                                />
                              </details>
                            ) : null}
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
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
                  <StaffLicenseForm
                    personId={p.id}
                    types={options.types}
                    renewalOptions={renewalOptions}
                    held={p.licenses.map((l) => ({
                      id: l.id,
                      certificationTypeId: l.certificationTypeId,
                      label: [l.typeName, l.licenseNumber, l.expiresOn ? date(l.expiresOn) : null]
                        .filter(Boolean)
                        .join(' · '),
                    }))}
                  />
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
            <h2 className="font-semibold">{t('roles.title')}</h2>
            {assignments.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">{t('roles.empty')}</p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100 text-sm">
                {assignments.map((a) => (
                  <li key={a.id} className="py-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <span className="font-medium">{a.roleName}</span>
                        <span className="block text-xs text-slate-500">
                          {a.endsOn
                            ? t('roles.period', { from: date(a.startsOn), to: date(a.endsOn) })
                            : t('roles.since', { from: date(a.startsOn) })}
                        </span>
                        {a.endsOn ? null : a.missing.length ? (
                          <span className="mt-1 block text-xs font-medium text-red-800">
                            {t('roles.missing', { types: a.missing.join(', ') })}
                          </span>
                        ) : (
                          <span className="mt-1 block text-xs text-emerald-800">
                            {t('roles.licensed')}
                          </span>
                        )}
                        {a.unlicensedReason ? (
                          <span className="block text-xs text-slate-500">
                            {t('roles.assignedAnyway', { reason: a.unlicensedReason })}
                          </span>
                        ) : null}
                      </div>
                      {canWrite && !a.endsOn ? (
                        <PeopleForm
                          action={endRoleAssignmentAction}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <input type="hidden" name="assignmentId" value={a.id} />
                          <input type="hidden" name="personId" value={p.id} />
                          <input
                            name="endsOn"
                            type="date"
                            required
                            defaultValue={today}
                            aria-label={t('roles.endsOn')}
                            className="rounded-md border border-slate-300 px-2 py-1 text-xs"
                          />
                          <button type="submit" className="text-xs text-slate-600 underline">
                            {t('roles.end')}
                          </button>
                        </PeopleForm>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {canWrite ? (
              roles.length ? (
                <details className="mt-3">
                  <summary className="cursor-pointer text-sm font-medium">{t('roles.add')}</summary>
                  <RoleAssignForm personId={p.id} roles={roles} today={today} />
                </details>
              ) : (
                <p className="mt-3 text-sm text-slate-500">
                  {t('roles.noRoles')}{' '}
                  {can(session.role, 'tenant.manage') ? (
                    <Link href="/settings/licensed-roles" className="underline">
                      {t('roles.manageRoles')}
                    </Link>
                  ) : null}
                </p>
              )
            ) : null}
          </section>
        </div>

        <aside className="space-y-6">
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
