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

export interface HeldLicense {
  certificationTypeId: string;
  expiresOn: CivilDate | null;
}

export interface RoleLicenseCheck {
  /** Required types the person holds no valid license of today. */
  missing: string[];
  /** Required types whose best valid license expires on or before `until`. */
  expiring: { certificationTypeId: string; expiresOn: CivilDate }[];
}

/**
 * Checks a role holder's licenses against the role's required certification
 * types (S4.3). Every listed type is required. For each type the license that
 * lasts longest counts: one without expiry beats any dated one.
 */
export function checkRoleLicenses(
  requiredTypeIds: readonly string[],
  licenses: readonly HeldLicense[],
  today: CivilDate,
  until: CivilDate | null = null,
): RoleLicenseCheck {
  const missing: string[] = [];
  const expiring: RoleLicenseCheck['expiring'] = [];
  for (const typeId of requiredTypeIds) {
    const valid = licenses.filter(
      (l) =>
        l.certificationTypeId === typeId && staffLicenseStatus(l.expiresOn, today) !== 'expired',
    );
    if (valid.length === 0) {
      missing.push(typeId);
      continue;
    }
    if (valid.some((l) => l.expiresOn === null)) continue;
    const best = valid.map((l) => l.expiresOn!).sort()[valid.length - 1]!;
    if (until !== null && best <= until)
      expiring.push({ certificationTypeId: typeId, expiresOn: best });
  }
  return { missing, expiring };
}
