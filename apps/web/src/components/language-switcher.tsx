'use client';

import { LOCALES } from '@rcms/ui';
import { usePathname, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { setLocale } from '@/i18n/actions';

/** Two-button EN / ID toggle that saves the choice and stays on the same page. */
export function LanguageSwitcher() {
  const locale = useLocale();
  const t = useTranslations();
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const next = query ? `${pathname}?${query}` : pathname;

  return (
    <form
      action={setLocale}
      className="flex items-center gap-1 text-xs"
      aria-label={t('shell.language')}
    >
      <input type="hidden" name="next" value={next} />
      {LOCALES.map((l) => (
        <button
          key={l}
          type="submit"
          name="locale"
          value={l}
          lang={l}
          title={t(`languages.${l}`)}
          aria-pressed={l === locale}
          className="rounded px-2 py-1 font-medium uppercase text-slate-500 hover:bg-slate-100 aria-pressed:bg-slate-900 aria-pressed:text-white"
        >
          {l}
        </button>
      ))}
    </form>
  );
}
