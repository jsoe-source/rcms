import en from '../messages/en.json';
import id from '../messages/id.json';

/** UI strings (CLAUDE.md: never hard-coded). next-intl replaces this helper in S1.4. */
export type Messages = typeof en;
export type Locale = 'en' | 'id';

const catalogs: Record<Locale, Messages> = { en, id };

export function getMessages(locale: Locale = 'en'): Messages {
  return catalogs[locale];
}
