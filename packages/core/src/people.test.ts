import { describe, expect, it } from 'vitest';
import { cpdProgress, formatHours, parseHours, staffLicenseStatus } from './people';

describe('staff licenses (S4.2)', () => {
  it('is valid through its expiry date', () => {
    expect(staffLicenseStatus('2027-03-01', '2027-03-01')).toBe('valid');
    expect(staffLicenseStatus('2027-02-28', '2027-03-01')).toBe('expired');
    expect(staffLicenseStatus(null, '2027-03-01')).toBe('no_expiry');
  });
});

describe('training hours', () => {
  it('parses hours in tenths', () => {
    expect(parseHours('1.5')).toBe(15);
    expect(parseHours('2,5')).toBe(25);
    expect(parseHours(' 8 ')).toBe(80);
    expect(parseHours('')).toBe(0);
    expect(parseHours('1.25')).toBeNull();
    expect(parseHours('-1')).toBeNull();
    expect(parseHours('1001')).toBeNull();
    expect(formatHours(15)).toBe('1.5');
    expect(formatHours(80)).toBe('8');
  });

  it('counts hours toward one certification in one calendar year', () => {
    const records = [
      { completedOn: '2027-01-10', hoursTenths: 40, certificationTypeId: 'a' },
      { completedOn: '2027-06-01', hoursTenths: 25, certificationTypeId: 'a' },
      { completedOn: '2026-12-31', hoursTenths: 100, certificationTypeId: 'a' },
      { completedOn: '2027-02-01', hoursTenths: 100, certificationTypeId: 'b' },
      { completedOn: '2027-02-01', hoursTenths: 100, certificationTypeId: null },
    ];
    expect(cpdProgress(records, 'a', 10, 2027)).toEqual({
      doneTenths: 65,
      requiredTenths: 100,
      shortTenths: 35,
    });
    expect(cpdProgress(records, 'a', null, 2027).shortTenths).toBe(0);
    expect(cpdProgress(records, 'b', 5, 2027).shortTenths).toBe(0);
  });
});
