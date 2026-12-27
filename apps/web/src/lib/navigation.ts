import { can, type Permission, type Role } from '@rcms/core';
import type { Messages } from '@rcms/ui';

export type NavKey = keyof Messages['nav'];

export type NavGroup = keyof Messages['navGroups'];

export interface NavItem {
  key: NavKey;
  /** Heading the item sits under in the menu; none for the first and last item. */
  group?: NavGroup;
  /** null until the module's build stage ships (docs/plan.md); shown as "Soon". */
  href: string | null;
  permission: Permission;
  /** Module number from the project context (M1–M9), for orientation only. */
  module?: string;
}

/** Main navigation, in display order. Items a role cannot use are hidden. */
export const NAV_ITEMS: readonly NavItem[] = [
  { key: 'dashboard', href: '/', permission: 'obligation.read' },
  {
    key: 'obligations',
    group: 'work',
    href: '/obligations',
    permission: 'obligation.read',
    module: 'M1',
  },
  {
    key: 'deadlines',
    group: 'work',
    href: '/deadlines',
    permission: 'obligation.read',
    module: 'M1',
  },
  {
    key: 'documents',
    group: 'work',
    href: '/documents',
    permission: 'obligation.read',
    module: 'M1',
  },
  {
    key: 'licenses',
    group: 'licensing',
    href: '/licenses',
    permission: 'obligation.read',
    module: 'M4',
  },
  {
    key: 'people',
    group: 'licensing',
    href: '/people',
    permission: 'obligation.read',
    module: 'M7',
  },
  {
    key: 'events',
    group: 'oversight',
    href: '/events',
    permission: 'obligation.read',
    module: 'M9',
  },
  {
    key: 'reports',
    group: 'oversight',
    href: '/reports',
    permission: 'report.export',
    module: 'M8',
  },
  { key: 'audit', group: 'oversight', href: '/audit', permission: 'audit.read', module: 'M8' },
  { key: 'settings', href: '/settings', permission: 'tenant.manage' },
];

export function navFor(role: Role): NavItem[] {
  return NAV_ITEMS.filter((item) => can(role, item.permission));
}

/** The role's items split into runs with the same group, in display order. */
export function navSectionsFor(role: Role): { group?: NavGroup; items: NavItem[] }[] {
  const sections: { group?: NavGroup; items: NavItem[] }[] = [];
  for (const item of navFor(role)) {
    const last = sections.at(-1);
    if (last && last.group === item.group) last.items.push(item);
    else sections.push({ group: item.group, items: [item] });
  }
  return sections;
}

/** Message key for a permission label (next-intl keys cannot contain dots). */
export function permissionMessageKey(p: Permission): keyof Messages['permissions'] {
  return p.replace('.', '_') as keyof Messages['permissions'];
}
