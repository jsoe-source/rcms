import { describe, expect, it } from 'vitest';
import { checkRoleLicenses, staffLicenseStatus } from './people';

describe('staff licenses (S4.2)', () => {
  it('is valid through its expiry date', () => {
    expect(staffLicenseStatus('2027-03-01', '2027-03-01')).toBe('valid');
    expect(staffLicenseStatus('2027-02-28', '2027-03-01')).toBe('expired');
    expect(staffLicenseStatus(null, '2027-03-01')).toBe('no_expiry');
  });
});

describe('licensed role check (S4.3)', () => {
  const today = '2027-03-01';
  it('needs a valid license of every required type', () => {
    const held = [
      { certificationTypeId: 'a', expiresOn: '2027-02-28' }, // expired
      { certificationTypeId: 'a', expiresOn: '2027-05-01' },
      { certificationTypeId: 'b', expiresOn: '2027-01-01' }, // expired
    ];
    expect(checkRoleLicenses(['a', 'b', 'c'], held, today)).toEqual({
      missing: ['b', 'c'],
      expiring: [],
    });
    expect(checkRoleLicenses([], held, today)).toEqual({ missing: [], expiring: [] });
  });

  it('flags the longest-lasting license when it expires within the window', () => {
    const held = [
      { certificationTypeId: 'a', expiresOn: '2027-04-01' },
      { certificationTypeId: 'a', expiresOn: '2027-06-01' },
      { certificationTypeId: 'b', expiresOn: null },
    ];
    expect(checkRoleLicenses(['a', 'b'], held, today, '2027-05-31').expiring).toEqual([]);
    expect(checkRoleLicenses(['a', 'b'], held, today, '2027-06-01').expiring).toEqual([
      { certificationTypeId: 'a', expiresOn: '2027-06-01' },
    ]);
  });
});
