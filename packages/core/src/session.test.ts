import { describe, expect, it } from 'vitest';
import { chooseActiveTenant, type MembershipSummary, safeNextPath } from './session';

const a: MembershipSummary = { tenantId: 'a', tenantName: 'A', role: 'admin' };
const b: MembershipSummary = { tenantId: 'b', tenantName: 'B', role: 'viewer' };

describe('chooseActiveTenant', () => {
  it('uses the only membership automatically', () => {
    expect(chooseActiveTenant([a], null)).toBe(a);
  });
  it('honors a requested tenant the user belongs to', () => {
    expect(chooseActiveTenant([a, b], 'b')).toBe(b);
  });
  it('ignores a requested tenant the user does not belong to', () => {
    expect(chooseActiveTenant([a, b], 'zzz')).toBeNull();
    expect(chooseActiveTenant([a], 'zzz')).toBe(a);
  });
  it('asks the user to choose when there are several and none requested', () => {
    expect(chooseActiveTenant([a, b], undefined)).toBeNull();
  });
  it('returns null without memberships', () => {
    expect(chooseActiveTenant([], 'a')).toBeNull();
  });
});

describe('safeNextPath', () => {
  it('allows relative paths', () => {
    expect(safeNextPath('/obligations?x=1')).toBe('/obligations?x=1');
  });
  it('rejects absolute and protocol-relative URLs', () => {
    expect(safeNextPath('https://evil.example')).toBe('/');
    expect(safeNextPath('//evil.example')).toBe('/');
    expect(safeNextPath('/\\evil.example')).toBe('/');
    expect(safeNextPath(null, '/home')).toBe('/home');
  });
});
