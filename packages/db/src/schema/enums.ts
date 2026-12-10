import { rcms } from './rcms';

/** What happens when a due date falls on a weekend or public holiday (S2.3). */
export const businessDayRuleEnum = rcms.enum('business_day_rule', [
  'keep',
  'previous_business_day',
  'next_business_day',
]);
