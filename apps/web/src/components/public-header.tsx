import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { currentTheme } from '@/lib/theme/current';
import { LanguageSwitcher } from './language-switcher';
import { ThemeSwitcher } from './theme-switcher';

/** Header for pages outside the app shell (login, company picker, no access). */
export async function PublicHeader() {
  const t = await getTranslations('app');
  return (
    <header className="flex items-center justify-between border-b border-slate-200 px-6 py-3">
      <span className="font-semibold tracking-tight">{t('name')}</span>
      <div className="flex items-center gap-3">
        <Suspense>
          <ThemeSwitcher current={await currentTheme()} />
          <LanguageSwitcher />
        </Suspense>
      </div>
    </header>
  );
}
