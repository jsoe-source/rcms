'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getAppSession, TENANT_COOKIE } from '@/lib/session';

/** Stores the chosen tenant, but only one the signed-in user is a member of. */
export async function selectTenant(formData: FormData) {
  const tenantId = String(formData.get('tenantId') ?? '');
  const session = await getAppSession();
  if (session.status === 'signed_out') redirect('/login');
  if (session.status === 'no_access') redirect('/no-access');
  if (!session.memberships.some((m) => m.tenantId === tenantId)) redirect('/select-tenant');

  (await cookies()).set(TENANT_COOKIE, tenantId, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  redirect('/');
}
