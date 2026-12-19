import { can, type Permission, type Role } from '@rcms/core';
import type { Messages } from '@rcms/ui';

export type NavKey = keyof Messages['nav'];

export interface NavItem {
  key: NavKey;
  /** null until the module's build stage ships (docs/plan.md); shown as "Soon". */
  href: string | null;
  permission: Permission;
  /** Module number from the project context (M1–M9), for orientation only. */
  module?: string;
}

/** Main navigation, in display order. Items a role cannot use are hidden. */
export const NAV_ITEMS: readonly NavItem[] = [
  { key: 'dashboard', href: '/', permission: 'obligation.read' },
  { key: 'obligations', href: '/obligations', permission: 'obligation.read', module: 'M1' },
  { key: 'deadlines', href: '/deadlines', permission: 'obligation.read', module: 'M1' },
  { key: 'documents', href: '/documents', permission: 'obligation.read', module: 'M1' },
  { key: 'licenses', href: '/licenses', permission: 'obligation.read', module: 'M4' },
  { key: 'people', href: '/people', permission: 'obligation.read', module: 'M7' },
  { key: 'events', href: '/events', permission: 'obligation.read', module: 'M9' },
  { key: 'reports', href: '/reports', permission: 'report.export', module: 'M8' },
  { key: 'audit', href: '/audit', permission: 'audit.read', module: 'M8' },
  { key: 'settings', href: '/settings', permission: 'tenant.manage' },
];

export function navFor(role: Role): NavItem[] {
  return NAV_ITEMS.filter((item) => can(role, item.permission));
}

/** Message key for a permission label (next-intl keys cannot contain dots). */
export function permissionMessageKey(p: Permission): keyof Messages['permissions'] {
  return p.replace('.', '_') as keyof Messages['permissions'];
}
