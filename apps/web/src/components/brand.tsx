import { getTranslations } from 'next-intl/server';
import { BrandIcon } from './icons';

/** Product mark: the stamp tile and the name, with the tagline in the side menu. */
export async function Brand({ tagline = false }: { tagline?: boolean }) {
  const t = await getTranslations('app');
  return (
    <span className="flex items-center gap-3">
      <span
        aria-hidden="true"
        className="flex size-9.5 shrink-0 items-center justify-center rounded-lg bg-nav-accent text-nav"
      >
        <BrandIcon className="size-5.5" strokeWidth={1.9} />
      </span>
      <span>
        <span className="block font-semibold tracking-tight">{t('name')}</span>
        {tagline ? (
          <span className="block text-xs leading-snug text-nav-muted">{t('tagline')}</span>
        ) : null}
      </span>
    </span>
  );
}
