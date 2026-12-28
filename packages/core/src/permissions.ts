/**
 * Role-based permissions (deterministic, CLAUDE.md rule 2). Server actions call
 * `can()` / `assertCan()` before doing anything; RLS separately keeps every
 * query inside the active tenant.
 */
export const ROLES = ['admin', 'compliance', 'pic', 'viewer', 'auditor'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'tenant.manage', // tenant settings, legal entities, departments
  'members.manage', // invite users, change roles
  'obligation.read',
  'obligation.write', // create and edit obligations, assign PICs
  'obligation.submit', // submit an occurrence with evidence (PIC work)
  'obligation.approve', // approve or return submitted evidence
  'ai.review', // accept, edit or reject AI suggestions
  'audit.read', // audit trail and evidence packs
  'report.export',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Permissions that let someone change company records or take part in the work. */
export const WRITE_PERMISSIONS = [
  'tenant.manage',
  'members.manage',
  'obligation.write',
  'obligation.submit',
  'obligation.approve',
  'ai.review',
] as const satisfies readonly Permission[];

const MATRIX: Record<Role, readonly Permission[]> = {
  admin: PERMISSIONS,
  compliance: [
    'obligation.read',
    'obligation.write',
    'obligation.submit',
    'obligation.approve',
    'ai.review',
    'audit.read',
    'report.export',
  ],
  pic: ['obligation.read', 'obligation.submit'],
  viewer: ['obligation.read'],
  // Auditors read everything needed for an audit and change nothing.
  auditor: ['obligation.read', 'audit.read', 'report.export'],
};

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function can(role: Role, permission: Permission): boolean {
  return MATRIX[role].includes(permission);
}

export function permissionsFor(role: Role): readonly Permission[] {
  return MATRIX[role];
}

/** True for roles that can look but change nothing (viewer, auditor). */
export function isReadOnlyRole(role: Role): boolean {
  return !WRITE_PERMISSIONS.some((p) => can(role, p));
}

/**
 * Audit actions a read-only role may cause: linking their own sign-in and
 * reading their own notifications. Neither touches a company record.
 */
const READ_ONLY_ACTIONS: readonly string[] = ['app_user.auth_linked', 'notification.read'];
/** Downloads change nothing, but each one is recorded (S6.2, S6.3). */
export const EXPORT_ACTIONS = ['report.exported', 'evidence_pack.exported'] as const;

/**
 * Whether someone with this role may cause an audited action. Every write is
 * audited in its own transaction, so refusing the audit event undoes the write
 * (S6.4, ADR 0045). Roles that can write are limited by `can()` alone.
 */
export function mayCauseAction(role: Role, action: string): boolean {
  if (!isReadOnlyRole(role)) return true;
  if (READ_ONLY_ACTIONS.includes(action)) return true;
  return can(role, 'report.export') && (EXPORT_ACTIONS as readonly string[]).includes(action);
}

export class ReadOnlyRoleError extends Error {
  constructor(
    readonly role: Role,
    readonly action: string,
  ) {
    super(`Role "${role}" is read-only and may not cause ${action}`);
    this.name = 'ReadOnlyRoleError';
  }
}

export class PermissionDeniedError extends Error {
  constructor(
    readonly role: Role,
    readonly permission: Permission,
  ) {
    super(`Role "${role}" may not ${permission}`);
    this.name = 'PermissionDeniedError';
  }
}

export function assertCan(role: Role, permission: Permission): void {
  if (!can(role, permission)) throw new PermissionDeniedError(role, permission);
}
