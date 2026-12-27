import { PageHeading } from '@rcms/ui';
import { getTranslations } from 'next-intl/server';
import { PublicHeader } from '@/components/public-header';
import { sendMagicLink } from './actions';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  const { sent, error } = await searchParams;
  const t = await getTranslations('login');
  const errorText =
    error === 'email'
      ? t('invalidEmail')
      : error === 'rate'
        ? t('rateLimited')
        : error === 'link'
          ? t('linkFailed')
          : null;

  return (
    <>
      <PublicHeader />
      <main className="mx-auto max-w-md px-6 py-16">
        <PageHeading>{t('title')}</PageHeading>
        <p className="mt-3 text-slate-600">{t('intro')}</p>
        {sent ? (
          <p role="status" className="mt-6 rounded-md bg-emerald-50 p-4 text-emerald-900">
            {t('sent')}
          </p>
        ) : null}
        {errorText ? (
          <p role="alert" className="mt-6 rounded-md bg-red-50 p-4 text-red-900">
            {errorText}
          </p>
        ) : null}
        <form action={sendMagicLink} className="mt-6 space-y-4">
          <label className="block">
            <span className="text-sm font-medium">{t('email')}</span>
            <input
              name="email"
              type="email"
              required
              autoComplete="email"
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2"
            />
          </label>
          <button
            type="submit"
            className="w-full rounded-md bg-brand hover:bg-brand-hover px-4 py-2 font-medium text-white"
          >
            {t('submit')}
          </button>
        </form>
      </main>
    </>
  );
}
