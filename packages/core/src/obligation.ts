/**
 * Obligation rules (M1). Deterministic, no I/O (CLAUDE.md rule 2). The deadline
 * engine that turns a frequency into due dates lives in ./deadlines.
 */
import type { CollectiveLeavePolicy } from './deadlines/holidays';

export const OBLIGATION_STATUSES = ['draft', 'active', 'retired'] as const;
export type ObligationStatus = (typeof OBLIGATION_STATUSES)[number];

export const FREQUENCIES = ['once', 'monthly', 'quarterly', 'semiannual', 'annual'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

/**
 * What happens when a due date falls on a weekend or Indonesian public holiday.
 * Always chosen explicitly per obligation; never guessed (CLAUDE.md conventions).
 */
export const BUSINESS_DAY_RULES = ['keep', 'previous_business_day', 'next_business_day'] as const;
export type BusinessDayRule = (typeof BUSINESS_DAY_RULES)[number];

export const RISK_RATINGS = ['low', 'medium', 'high', 'critical'] as const;
export type RiskRating = (typeof RISK_RATINGS)[number];

export const OBLIGATION_ORIGINS = [
  'manual',
  'import',
  'ai_confirmed',
  'document_renewal',
  'staff_license_renewal',
  'regulatory_event',
] as const;
export type ObligationOrigin = (typeof OBLIGATION_ORIGINS)[number];

const TRANSITIONS: Record<ObligationStatus, readonly ObligationStatus[]> = {
  draft: ['active', 'retired'],
  active: ['retired'],
  retired: [],
};

export function canTransition(from: ObligationStatus, to: ObligationStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Retired obligations are kept as history and can no longer be edited. */
export function isEditable(status: ObligationStatus): boolean {
  return status !== 'retired';
}

export type ActivationProblem =
  'pic' | 'first_due' | 'business_day_rule' | 'collective_leave_policy';

/**
 * What an obligation still needs before it can become active (and generate
 * deadlines). Pass the company settings to also check that a business-day rule
 * can be applied: that needs the company's cuti bersama choice (ADR 0007).
 */
export function activationProblems(
  o: {
    picUserId: string | null;
    firstDueOn: string | null;
    businessDayRule: BusinessDayRule | null;
  },
  company?: { collectiveLeavePolicy: CollectiveLeavePolicy | null },
): ActivationProblem[] {
  const problems: ActivationProblem[] = [];
  if (!o.picUserId) problems.push('pic');
  if (!o.firstDueOn) problems.push('first_due');
  if (!o.businessDayRule) problems.push('business_day_rule');
  if (
    company &&
    o.businessDayRule &&
    o.businessDayRule !== 'keep' &&
    !company.collectiveLeavePolicy
  ) {
    problems.push('collective_leave_policy');
  }
  return problems;
}

/** Display code for an obligation's per-company number, e.g. OBL-0007. */
export function obligationCode(number: number): string {
  return `OBL-${String(number).padStart(4, '0')}`;
}

/** A document's per-company reference, such as DOC-0001 (DOC-10000 after DOC-9999). */
export function documentCode(number: number): string {
  return `DOC-${String(number).padStart(4, '0')}`;
}

/** The number in a typed document reference: "DOC-0012", "doc 12" or "DOC12" give 12. */
export function parseDocumentCode(text: string): number | null {
  const m = /^doc[-\s]?0*(\d{1,9})$/i.exec(text.trim());
  return m ? Number(m[1]) : null;
}
