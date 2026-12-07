import en from '../messages/en.json';
import id from '../messages/id.json';
import type { Locale } from './locale';

/** UI strings (CLAUDE.md: never hard-coded). Served to pages through next-intl. */
export type Messages = typeof en;

const catalogs: Record<Locale, Messages> = { en, id };

export function getMessages(locale: Locale): Messages {
  return catalogs[locale];
}
