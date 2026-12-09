/**
 * Renewal obligations for documents with an expiry date (R8.2,
 * docs/modules/document-repository.md). Pure rules, no I/O.
 */
import { addDays, type CivilDate } from './deadlines/civil-date';
import type { BusinessDayRule, RiskRating } from './obligation';

export const RENEWAL_PLANS = ['renew', 'not_renewed'] as const;
export type RenewalPlan = (typeof RENEWAL_PLANS)[number];

/** Document types that must have a renewal decision once they have an expiry date. */
export const RENEWAL_DECISION_KINDS = ['contract', 'license'] as const;

export const MAX_RENEWAL_LEAD_DAYS = 3650;

/** Contracts and licenses with an expiry date must say whether they are renewed. */
export function renewalDecisionRequired(kind: string, expiresOn: CivilDate | null): boolean {
  return expiresOn !== null && (RENEWAL_DECISION_KINDS as readonly string[]).includes(kind);
}

/** The renewal deadline: `leadDays` calendar days before the expiry date. */
export function renewalDueOn(expiresOn: CivilDate, leadDays: number): CivilDate {
  return addDays(expiresOn, -leadDays);
}

export type RenewalProblem =
  | 'decision' // a contract or license with an expiry date needs a renewal decision
  | 'no_expiry' // renewal tracking needs an expiry date
  | 'pic' // a renewal needs a responsible person
  | 'lead_days' // 0 to 3650 days before expiry
  | 'business_day_rule' // what happens on weekends and holidays is always chosen
  | 'risk' // the renewal obligation needs a risk rating
  | 'reason'; // "renewal not required" needs a reason

export interface RenewalChoice {
  plan: RenewalPlan | null;
  picUserId: string | null;
  leadDays: number | null;
  businessDayRule: BusinessDayRule | null;
  riskRating: RiskRating | null;
  reason: string | null;
}

/** What is missing from a renewal decision for this document (empty when complete). */
export function renewalProblems(
  doc: { kind: string; expiresOn: CivilDate | null },
  choice: RenewalChoice,
): RenewalProblem[] {
  if (choice.plan === null) {
    return renewalDecisionRequired(doc.kind, doc.expiresOn) ? ['decision'] : [];
  }
  if (choice.plan === 'not_renewed') return choice.reason?.trim() ? [] : ['reason'];
  const problems: RenewalProblem[] = [];
  if (!doc.expiresOn) problems.push('no_expiry');
  if (!choice.picUserId) problems.push('pic');
  if (
    choice.leadDays === null ||
    !Number.isInteger(choice.leadDays) ||
    choice.leadDays < 0 ||
    choice.leadDays > MAX_RENEWAL_LEAD_DAYS
  ) {
    problems.push('lead_days');
  }
  if (!choice.businessDayRule) problems.push('business_day_rule');
  if (!choice.riskRating) problems.push('risk');
  return problems;
}
