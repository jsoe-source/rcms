import { PERMISSIONS, ROLES } from '@rcms/core';
import { getMessages, LOCALES } from '@rcms/ui';
import { describe, expect, it } from 'vitest';
import { NAV_ICONS } from '../components/icons';
import { NAV_ITEMS, navFor, navSectionsFor, permissionMessageKey } from './navigation';

describe('navigation', () => {
  it('shows every role the dashboard', () => {
    for (const role of ROLES) expect(navFor(role).map((i) => i.key)).toContain('dashboard');
  });
  it('hides admin and audit items from roles without the permission', () => {
    expect(navFor('pic').map((i) => i.key)).not.toContain('settings');
    expect(navFor('pic').map((i) => i.key)).not.toContain('audit');
    expect(navFor('auditor').map((i) => i.key)).toEqual(
      expect.arrayContaining(['audit', 'reports']),
    );
    expect(navFor('auditor').map((i) => i.key)).not.toContain('settings');
    expect(navFor('admin')).toHaveLength(NAV_ITEMS.length);
  });
  it('groups the menu without changing its order or showing empty groups', () => {
    for (const role of ROLES) {
      const sections = navSectionsFor(role);
      expect(sections.flatMap((s) => s.items)).toEqual(navFor(role));
      expect(sections.every((s) => s.items.length > 0)).toBe(true);
      const groups = sections.flatMap((s) => s.group ?? []);
      expect(new Set(groups).size).toBe(groups.length);
    }
  });
  it('has a different icon for every item', () => {
    const icons = NAV_ITEMS.map((item) => NAV_ICONS[item.key]);
    expect(icons.every(Boolean)).toBe(true);
    expect(new Set(icons).size).toBe(NAV_ITEMS.length);
  });
  it('has a label for every item and permission in every language', () => {
    for (const locale of LOCALES) {
      const m = getMessages(locale);
      for (const item of NAV_ITEMS) {
        expect(m.nav[item.key]).toBeTruthy();
        if (item.group) expect(m.navGroups[item.group]).toBeTruthy();
      }
      for (const p of PERMISSIONS) expect(m.permissions[permissionMessageKey(p)]).toBeTruthy();
    }
  });
});
