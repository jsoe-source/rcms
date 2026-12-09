import { describe, expect, it } from 'vitest';
import {
  renewalDecisionRequired,
  renewalDueOn,
  renewalProblems,
  type RenewalChoice,
} from './renewal';

const none: RenewalChoice = {
  plan: null,
  picUserId: null,
  leadDays: null,
  businessDayRule: null,
  riskRating: null,
  reason: null,
};
const renew: RenewalChoice = {
  plan: 'renew',
  picUserId: 'u1',
  leadDays: 90,
  businessDayRule: 'previous_business_day',
  riskRating: 'high',
  reason: null,
};

describe('renewalDecisionRequired', () => {
  it('applies to contracts and licenses with an expiry date only', () => {
    expect(renewalDecisionRequired('contract', '2026-12-31')).toBe(true);
    expect(renewalDecisionRequired('license', '2026-12-31')).toBe(true);
    expect(renewalDecisionRequired('contract', null)).toBe(false);
    expect(renewalDecisionRequired('deed', '2026-12-31')).toBe(false);
    expect(renewalDecisionRequired('regulation', '2026-12-31')).toBe(false);
  });
});

describe('renewalDueOn', () => {
  it('counts calendar days back from the expiry date', () => {
    expect(renewalDueOn('2026-12-31', 90)).toBe('2026-10-02');
    expect(renewalDueOn('2027-03-01', 1)).toBe('2027-02-28');
    expect(renewalDueOn('2026-12-31', 0)).toBe('2026-12-31');
  });
});

describe('renewalProblems', () => {
  const contract = { kind: 'contract', expiresOn: '2026-12-31' };

  it('requires a decision for a contract with an expiry date, not for a deed', () => {
    expect(renewalProblems(contract, none)).toEqual(['decision']);
    expect(renewalProblems({ kind: 'deed', expiresOn: '2026-12-31' }, none)).toEqual([]);
    expect(renewalProblems({ kind: 'contract', expiresOn: null }, none)).toEqual([]);
  });

  it('accepts "renewal not required" only with a reason', () => {
    expect(renewalProblems(contract, { ...none, plan: 'not_renewed' })).toEqual(['reason']);
    expect(renewalProblems(contract, { ...none, plan: 'not_renewed', reason: '  ' })).toEqual([
      'reason',
    ]);
    expect(
      renewalProblems(contract, { ...none, plan: 'not_renewed', reason: 'One-off agreement' }),
    ).toEqual([]);
  });

  it('needs a PIC, lead time, weekend rule and risk to track a renewal', () => {
    expect(renewalProblems(contract, renew)).toEqual([]);
    expect(
      renewalProblems({ kind: 'contract', expiresOn: null }, { ...none, plan: 'renew' }),
    ).toEqual(['no_expiry', 'pic', 'lead_days', 'business_day_rule', 'risk']);
    expect(renewalProblems(contract, { ...renew, leadDays: -1 })).toEqual(['lead_days']);
    expect(renewalProblems(contract, { ...renew, leadDays: 3651 })).toEqual(['lead_days']);
    expect(renewalProblems(contract, { ...renew, leadDays: 1.5 })).toEqual(['lead_days']);
  });
});
