import 'server-only';
import { cookies } from 'next/headers';
import { isTheme, type Theme, THEME_COOKIE } from './theme';

/** The theme saved in the cookie; follows the device until one is chosen. */
export async function currentTheme(): Promise<Theme> {
  const value = (await cookies()).get(THEME_COOKIE)?.value;
  return isTheme(value) ? value : 'system';
}
