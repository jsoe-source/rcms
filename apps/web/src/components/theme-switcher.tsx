'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { setTheme } from '@/lib/theme/actions';
import { THEMES, type Theme } from '@/lib/theme/theme';

const svg = {
  width: 14,
  height: 14,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;
const ICON: Record<Theme, React.ReactNode> = {
  light: (
    <svg {...svg}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  ),
  dark: (
    <svg {...svg}>
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </svg>
  ),
  system: (
    <svg {...svg}>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  ),
};

/** Light / dark / same-as-device toggle that saves the choice and stays on the same page. */
export function ThemeSwitcher({ current }: { current: Theme }) {
  const t = useTranslations();
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const next = query ? `${pathname}?${query}` : pathname;
  return (
    <form
      action={setTheme}
      className="flex items-center gap-1 text-xs"
      aria-label={t('shell.theme')}
    >
      <input type="hidden" name="next" value={next} />
      {THEMES.map((theme) => (
        <button
          key={theme}
          type="submit"
          name="theme"
          value={theme}
          title={t(`themes.${theme}`)}
          aria-label={t(`themes.${theme}`)}
          aria-pressed={theme === current}
          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 aria-pressed:bg-slate-900 aria-pressed:text-white"
        >
          <span aria-hidden="true" className="block">
            {ICON[theme]}
          </span>
        </button>
      ))}
    </form>
  );
}
