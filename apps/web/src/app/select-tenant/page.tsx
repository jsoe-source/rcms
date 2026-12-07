import { PageHeading } from '@rcms/ui';
import { getTranslations } from 'next-intl/server';
import { PublicHeader } from '@/components/public-header';
import { redirect } from 'next/navigation';
import { getAppSession } from '@/lib/session';
import { selectTenant } from './actions';

export const dynamic = 'force-dynamic';

export default async function SelectTenantPage() {
  const session = await getAppSession();
  if (session.status === 'signed_out') redirect('/login');
  if (session.status === 'no_access') redirect('/no-access');
  const t = await getTranslations();
  const current = session.status === 'ok' ? session.tenantId : null;

  return (
    <>
      <PublicHeader />
      <main className="mx-auto max-w-md px-6 py-16">
        <PageHeading>{t('selectTenant.title')}</PageHeading>
        <p className="mt-3 text-slate-600">{t('selectTenant.intro')}</p>
        <ul className="mt-6 space-y-3">
          {session.memberships.map((membership) => (
            <li key={membership.tenantId}>
              <form action={selectTenant}>
                <input type="hidden" name="tenantId" value={membership.tenantId} />
                <button
                  type="submit"
                  aria-current={membership.tenantId === current}
                  className="w-full rounded-md border border-slate-300 px-4 py-3 text-left hover:bg-slate-50 aria-[current=true]:border-slate-900"
                >
                  <span className="font-medium">{membership.tenantName}</span>
                  <span className="ml-2 text-sm text-slate-500">
                    {t(`roles.${membership.role}`)}
                  </span>
                </button>
              </form>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
