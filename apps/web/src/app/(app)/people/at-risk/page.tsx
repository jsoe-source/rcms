import { jakartaToday } from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { peopleAtRisk, RISK_WINDOWS } from '@/lib/people/roles';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

const card = 'rounded-lg border border-slate-200 bg-white p-5';

/** People at risk in licensed roles (S4.3): unlicensed, expiring soon, vacant roles. */
export default async function AtRiskPage({
  searchParams,
}: {
  searchParams: Promise<{ within?: string }>;
}) {
  const session = await requirePermission('obligation.read');
  const { within } = await searchParams;
  const days = (RISK_WINDOWS as readonly number[]).includes(Number(within)) ? Number(within) : 90;
  const today = jakartaToday(new Date());
  const [t, format, risk] = await Promise.all([
    getTranslations('people.atRisk'),
    getFormatter(),
    peopleAtRisk(getDb(), session.tenantId, today, days),
  ]);
  const date = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' });

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        icon={NAV_ICONS.people}
        back={{ href: '/people', label: t('back') }}
        title={t('title')}
        intro={t('intro')}
      />

      <section className={`mt-6 ${card}`}>
        <h2 className="font-semibold text-red-800">
          {t('unlicensed', { count: risk.unlicensed.length })}
        </h2>
        {risk.unlicensed.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">{t('none')}</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {risk.unlicensed.map((a) => (
              <li key={a.id} className="py-2">
                <Link href={`/people/${a.personId}`} className="font-medium underline">
                  {a.personName}
                </Link>{' '}
                · {a.roleName}
                <span className="block text-xs text-red-800">
                  {t('missing', { types: a.missing.join(', ') })}
                </span>
                {a.unlicensedReason ? (
                  <span className="block text-xs text-slate-500">
                    {t('reason', { reason: a.unlicensedReason })}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={`mt-6 ${card}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-amber-800">
            {t('expiring', { count: risk.expiring.length, date: date(risk.until) })}
          </h2>
          <nav className="flex gap-2 text-xs">
            {RISK_WINDOWS.map((d) => (
              <Link
                key={d}
                href={`/people/at-risk?within=${d}`}
                aria-current={d === days ? 'page' : undefined}
                className={
                  d === days
                    ? 'rounded bg-slate-900 px-2 py-1 text-white'
                    : 'rounded border border-slate-300 px-2 py-1'
                }
              >
                {t('days', { days: d })}
              </Link>
            ))}
          </nav>
        </div>
        {risk.expiring.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">{t('none')}</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {risk.expiring.map((a) => (
              <li key={a.id} className="py-2">
                <Link href={`/people/${a.personId}`} className="font-medium underline">
                  {a.personName}
                </Link>{' '}
                · {a.roleName}
                {a.expiring.map((e) => (
                  <span key={e.typeName} className="block text-xs text-amber-800">
                    {t('expiresOn', { type: e.typeName, date: date(e.expiresOn) })}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={`mt-6 ${card}`}>
        <h2 className="font-semibold">{t('vacant', { count: risk.vacant.length })}</h2>
        {risk.vacant.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">{t('none')}</p>
        ) : (
          <ul className="mt-2 list-disc pl-5 text-sm">
            {risk.vacant.map((r) => (
              <li key={r.id}>{r.name}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
