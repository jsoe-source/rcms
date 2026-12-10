import { describe, expect, it } from 'vitest';
import { staffLicenseStatus } from './people';

describe('staff licenses (S4.2)', () => {
  it('is valid through its expiry date', () => {
    expect(staffLicenseStatus('2027-03-01', '2027-03-01')).toBe('valid');
    expect(staffLicenseStatus('2027-02-28', '2027-03-01')).toBe('expired');
    expect(staffLicenseStatus(null, '2027-03-01')).toBe('no_expiry');
  });
});
