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
