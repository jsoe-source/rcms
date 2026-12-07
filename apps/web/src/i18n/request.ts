import { getMessages, LOCALE_COOKIE, resolveLocale } from '@rcms/ui';
import { cookies, headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';

/**
 * next-intl without locale-prefixed URLs: the language comes from the
 * NEXT_LOCALE cookie (set by the language switcher), then Accept-Language.
 */
export default getRequestConfig(async () => {
  const locale = resolveLocale(
    (await cookies()).get(LOCALE_COOKIE)?.value,
    (await headers()).get('accept-language'),
  );
  return { locale, messages: getMessages(locale), timeZone: 'Asia/Jakarta' };
});
