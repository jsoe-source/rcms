/**
 * Pure helpers for choosing the active tenant and safe redirects. No I/O.
 */
import type { Role } from './permissions';

export interface MembershipSummary {
  tenantId: string;
  tenantName: string;
  role: Role;
}

/**
 * Picks the tenant for this request. A requested tenant (from the cookie) is
 * honored only if the user is a member of it; it is never trusted on its own.
 * Returns null when the user must choose (several memberships, none requested).
 */
export function chooseActiveTenant(
  memberships: readonly MembershipSummary[],
  requestedTenantId: string | null | undefined,
): MembershipSummary | null {
  if (requestedTenantId) {
    const match = memberships.find((m) => m.tenantId === requestedTenantId);
    if (match) return match;
  }
  return memberships.length === 1 ? (memberships[0] ?? null) : null;
}

/** Only same-site relative paths may be redirect targets (no open redirects). */
export function safeNextPath(next: string | null | undefined, fallback = '/'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\'))
    return fallback;
  return next;
}
