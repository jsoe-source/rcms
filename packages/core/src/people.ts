/**
 * Licensed people (M7, S4.2, ADR 0024). Pure rules: whether a staff license
 * is valid on a Jakarta day.
 */
import type { CivilDate } from './deadlines/civil-date';

export const STAFF_LICENSE_STATUSES = ['valid', 'expired', 'no_expiry'] as const;
export type StaffLicenseStatus = (typeof STAFF_LICENSE_STATUSES)[number];

/** Valid through its expiry date; expired from the day after. */
export function staffLicenseStatus(
  expiresOn: CivilDate | null,
  today: CivilDate,
): StaffLicenseStatus {
  if (expiresOn === null) return 'no_expiry';
  return expiresOn < today ? 'expired' : 'valid';
}
