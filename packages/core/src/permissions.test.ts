import { describe, expect, it } from 'vitest';
import {
  assertCan,
  can,
  isRole,
  PERMISSIONS,
  PermissionDeniedError,
  permissionsFor,
  ROLES,
} from './permissions';

const WRITE_PERMISSIONS = [
  'tenant.manage',
  'members.manage',
  'obligation.write',
  'obligation.submit',
  'obligation.approve',
  'ai.review',
] as const;

describe('permissions', () => {
  it('gives admin every permission', () => {
    for (const p of PERMISSIONS) expect(can('admin', p)).toBe(true);
  });

  it('keeps auditors and viewers read-only', () => {
    for (const p of WRITE_PERMISSIONS) {
      expect(can('auditor', p)).toBe(false);
      expect(can('viewer', p)).toBe(false);
    }
    expect(can('auditor', 'audit.read')).toBe(true);
    expect(can('viewer', 'audit.read')).toBe(false);
  });

  it('lets a PIC submit but not approve their own work', () => {
    expect(can('pic', 'obligation.submit')).toBe(true);
    expect(can('pic', 'obligation.approve')).toBe(false);
    expect(can('pic', 'obligation.write')).toBe(false);
  });

  it('reserves member and tenant management for admins', () => {
    for (const role of ROLES.filter((r) => r !== 'admin')) {
      expect(can(role, 'members.manage')).toBe(false);
      expect(can(role, 'tenant.manage')).toBe(false);
    }
  });

  it('lets compliance approve and review AI suggestions', () => {
    expect(can('compliance', 'obligation.approve')).toBe(true);
    expect(can('compliance', 'ai.review')).toBe(true);
  });

  it('assertCan throws a typed error', () => {
    expect(() => assertCan('viewer', 'obligation.write')).toThrow(PermissionDeniedError);
    expect(() => assertCan('compliance', 'obligation.write')).not.toThrow();
  });

  it('only lists known permissions and validates roles', () => {
    for (const role of ROLES) {
      for (const p of permissionsFor(role)) expect(PERMISSIONS).toContain(p);
    }
    expect(isRole('auditor')).toBe(true);
    expect(isRole('superuser')).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });
});
