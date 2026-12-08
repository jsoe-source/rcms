'use server';

import { safeNextPath } from '@rcms/core';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { isTheme, THEME_COOKIE } from './theme';

/** Saves the chosen theme for a year and returns to the same page. */
export async function setTheme(formData: FormData) {
  const theme = formData.get('theme');
  if (isTheme(theme)) {
    (await cookies()).set(THEME_COOKIE, theme, {
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
    });
  }
  redirect(safeNextPath(String(formData.get('next') ?? '/')));
}
