'use server';

import { isLocale, LOCALE_COOKIE } from '@rcms/ui';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { safeNextPath } from '@rcms/core';

/** Saves the chosen UI language for a year and returns to the same page. */
export async function setLocale(formData: FormData) {
  const locale = formData.get('locale');
  if (isLocale(locale)) {
    (await cookies()).set(LOCALE_COOKIE, locale, {
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
    });
  }
  redirect(safeNextPath(String(formData.get('next') ?? '/')));
}
