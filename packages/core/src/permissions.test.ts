import { describe, expect, it } from 'vitest';
import {
  assertCan,
  can,
  isReadOnlyRole,
  isRole,
  mayCauseAction,
  PERMISSIONS,
  PermissionDeniedError,
  permissionsFor,
  ROLES,
  WRITE_PERMISSIONS,
} from './permissions';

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

  it('lets read-only roles cause only exports and changes to their own sign-in and inbox', () => {
    expect(ROLES.filter(isReadOnlyRole)).toEqual(['viewer', 'auditor']);
    for (const action of ['report.exported', 'evidence_pack.exported']) {
      expect(mayCauseAction('auditor', action)).toBe(true);
      expect(mayCauseAction('viewer', action)).toBe(false);
    }
    for (const role of ['viewer', 'auditor'] as const) {
      expect(mayCauseAction(role, 'notification.read')).toBe(true);
      expect(mayCauseAction(role, 'app_user.auth_linked')).toBe(true);
      for (const action of ['obligation.updated', 'evidence.added', 'membership.updated']) {
        expect(mayCauseAction(role, action)).toBe(false);
      }
    }
    expect(mayCauseAction('pic', 'evidence.added')).toBe(true);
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
