/**
 * Licensed people (M7, S4.2, ADR 0024). Pure rules: whether a staff license
 * is valid on a Jakarta day, and training hours against a yearly CPD target.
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

/** Hours are kept in tenths so sums are exact: "1.5" → 15. Null when not a valid amount. */
export function parseHours(raw: string): number | null {
  const s = raw.trim().replace(',', '.');
  if (s === '') return 0;
  if (!/^\d{1,4}(\.\d)?$/.test(s)) return null;
  const tenths = Math.round(Number(s) * 10);
  return tenths <= 10000 ? tenths : null;
}

export function formatHours(tenths: number): string {
  return tenths % 10 === 0 ? String(tenths / 10) : (tenths / 10).toFixed(1);
}

export interface CpdProgress {
  /** Hours (in tenths) logged in the year toward this certification. */
  doneTenths: number;
  /** The yearly target in tenths, or null when the company set none. */
  requiredTenths: number | null;
  /** Hours still missing (0 when met or no target). */
  shortTenths: number;
}

/**
 * Training hours in one calendar year toward one certification type. The
 * calendar year is an assumption to confirm per regulator (ADR 0024).
 */
export function cpdProgress(
  records: readonly {
    completedOn: CivilDate;
    hoursTenths: number;
    certificationTypeId: string | null;
  }[],
  certificationTypeId: string,
  cpdHoursPerYear: number | null,
  year: number,
): CpdProgress {
  const prefix = `${year}-`;
  const doneTenths = records
    .filter(
      (r) => r.certificationTypeId === certificationTypeId && r.completedOn.startsWith(prefix),
    )
    .reduce((sum, r) => sum + r.hoursTenths, 0);
  const requiredTenths = cpdHoursPerYear === null ? null : cpdHoursPerYear * 10;
  return {
    doneTenths,
    requiredTenths,
    shortTenths: requiredTenths === null ? 0 : Math.max(0, requiredTenths - doneTenths),
  };
}
