import { PERMISSIONS, ROLES } from '@rcms/core';
import { getMessages, LOCALES } from '@rcms/ui';
import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, navFor, permissionMessageKey } from './navigation';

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
  it('has a label for every item and permission in every language', () => {
    for (const locale of LOCALES) {
      const m = getMessages(locale);
      for (const item of NAV_ITEMS) expect(m.nav[item.key]).toBeTruthy();
      for (const p of PERMISSIONS) expect(m.permissions[permissionMessageKey(p)]).toBeTruthy();
    }
  });
});
