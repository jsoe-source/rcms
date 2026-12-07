import 'server-only';
import { assertCan, type Permission } from '@rcms/core';
import { redirect } from 'next/navigation';
import { getAppSession } from './session';

/**
 * For Server Actions and pages: requires a signed-in member with an active
 * tenant and the given permission. Pair with withTenant(db, session.tenantId, ...).
 */
export async function requirePermission(permission: Permission) {
  const session = await getAppSession();
  if (session.status === 'signed_out') redirect('/login');
  if (session.status === 'no_access') redirect('/no-access');
  if (session.status === 'needs_tenant') redirect('/select-tenant');
  assertCan(session.role, permission);
  return session;
}
