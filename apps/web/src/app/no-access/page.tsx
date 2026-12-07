import { PageHeading } from '@rcms/ui';
import { getTranslations } from 'next-intl/server';
import { PublicHeader } from '@/components/public-header';

export default async function NoAccessPage() {
  const t = await getTranslations();
  return (
    <>
      <PublicHeader />
      <main className="mx-auto max-w-md px-6 py-16">
        <PageHeading>{t('noAccess.title')}</PageHeading>
        <p className="mt-3 text-slate-600">{t('noAccess.body')}</p>
        <form action="/auth/sign-out" method="post" className="mt-6">
          <button type="submit" className="rounded-md border border-slate-300 px-4 py-2">
            {t('shell.signOut')}
          </button>
        </form>
      </main>
    </>
  );
}
