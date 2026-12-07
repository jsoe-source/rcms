import { permissionsFor } from '@rcms/core';
import { PageHeading } from '@rcms/ui';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { permissionMessageKey } from '@/lib/navigation';
import { getAppSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const session = await getAppSession();
  if (session.status !== 'ok') redirect('/login');
  const t = await getTranslations();

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeading>{t('home.title')}</PageHeading>
      <p className="mt-2 text-slate-600">{t('home.welcome', { name: session.user.fullName })}</p>

      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-medium text-slate-500">{t('home.company')}</h2>
          <p className="mt-1 text-lg font-semibold">{session.tenantName}</p>
          <p className="mt-3 text-sm text-slate-600">
            {t('home.role')}: <span className="font-medium">{t(`roles.${session.role}`)}</span>
          </p>
        </section>
        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-medium text-slate-500">{t('home.permissions')}</h2>
          <ul className="mt-2 space-y-1 text-sm text-slate-700">
            {permissionsFor(session.role).map((p) => (
              <li key={p}>{t(`permissions.${permissionMessageKey(p)}`)}</li>
            ))}
          </ul>
        </section>
      </div>
      <p className="mt-8 text-sm text-slate-500">{t('home.comingSoon')}</p>
    </div>
  );
}
