import { Suspense } from 'react';
import { currentTheme } from '@/lib/theme/current';
import { Brand } from './brand';
import { LanguageSwitcher } from './language-switcher';
import { ThemeSwitcher } from './theme-switcher';

/** Header for pages outside the app shell (login, company picker, no access). */
export async function PublicHeader() {
  return (
    <header className="flex items-center justify-between border-b border-slate-200 px-6 py-3">
      <Brand />
      <div className="flex items-center gap-3">
        <Suspense>
          <ThemeSwitcher current={await currentTheme()} />
          <LanguageSwitcher />
        </Suspense>
      </div>
    </header>
  );
}
