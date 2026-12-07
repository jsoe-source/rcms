import 'server-only';
import { chooseActiveTenant, isRole, type MembershipSummary, type Role } from '@rcms/core';
import { resolveIdentity } from './identity';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { getDb } from './db';
import { createSupabaseServerClient } from './supabase/server';

export const TENANT_COOKIE = 'rcms_tenant';

export type AppSession =
  | { status: 'signed_out' }
  | { status: 'no_access'; email: string | null }
  | {
      status: 'needs_tenant';
      user: { id: string; email: string; fullName: string };
      memberships: MembershipSummary[];
    }
  | {
      status: 'ok';
      user: { id: string; email: string; fullName: string };
      memberships: MembershipSummary[];
      tenantId: string;
      tenantName: string;
      role: Role;
    };

/**
 * Who is signed in, which tenant they are acting in, and their role there.
 * The tenant cookie is only a preference: it is honored only for a tenant the
 * user is a member of. Cached per request.
 */
export const getAppSession = cache(async (): Promise<AppSession> => {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) return { status: 'signed_out' };

  const email = typeof claims.email === 'string' ? claims.email : null;
  const identity = await resolveIdentity(getDb(), { authUserId: claims.sub, email });
  if (!identity || identity.memberships.length === 0) return { status: 'no_access', email };

  const memberships = identity.memberships.filter((m): m is MembershipSummary => isRole(m.role));
  const requested = (await cookies()).get(TENANT_COOKIE)?.value;
  const active = chooseActiveTenant(memberships, requested);
  if (!active) return { status: 'needs_tenant', user: identity.user, memberships };

  return {
    status: 'ok',
    user: identity.user,
    memberships,
    tenantId: active.tenantId,
    tenantName: active.tenantName,
    role: active.role,
  };
});
