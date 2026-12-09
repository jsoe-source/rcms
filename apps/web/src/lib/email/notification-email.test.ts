import { describe, expect, it } from 'vitest';
import { notificationEmail } from './notification-email';

const base = {
  daysBefore: 7,
  daysOverdue: null,
  dueOn: '2027-01-31',
  obligationId: '01970000-0000-7000-8000-000000000001',
  obligationNumber: 12,
  obligationTitle: 'Monthly report (placeholder)',
  companyName: 'PT Contoh',
};

describe('notificationEmail', () => {
  it('writes a reminder in English and Indonesian with a link', () => {
    const e = notificationEmail({
      ...base,
      kind: 'deadline_reminder',
      appUrl: 'https://rcms.example.test/',
    });
    expect(e.subject).toBe('[Reminder] OBL-0012 Monthly report (placeholder)');
    expect(e.text).toContain('Due in 7 days, on 31 January 2027.');
    expect(e.text).toContain('Jatuh tempo dalam 7 hari, pada 31 Januari 2027.');
    expect(e.text).toContain('https://rcms.example.test/obligations/' + base.obligationId);
  });
  it('describes overdue and escalation steps, and leaves out the link when there is no URL', () => {
    const e = notificationEmail({ ...base, kind: 'escalation_head', daysOverdue: 1 });
    expect(e.subject.startsWith('[Escalation]')).toBe(true);
    expect(e.text).toContain('overdue by 1 day (was due 31 January 2027)');
    expect(e.text).not.toContain('http');
  });
});
