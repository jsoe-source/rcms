/**
 * Text of a notification email (S3.3). Plain text, English then Indonesian,
 * since the recipient's language choice lives in their browser.
 */
import { obligationCode } from '@rcms/core';

export interface NotificationEmailInput {
  kind: 'deadline_reminder' | 'overdue' | 'escalation_head' | 'escalation_compliance';
  daysBefore: number;
  daysOverdue: number | null;
  dueOn: string;
  obligationId: string;
  obligationNumber: number;
  obligationTitle: string;
  companyName: string;
  /** Base URL of the app, e.g. https://rcms.example.com; no link when absent. */
  appUrl?: string;
}

const date = (d: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${d}T12:00:00Z`),
  );

const plural = (n: number, one: string, other: string) => `${n} ${n === 1 ? one : other}`;

function lines(i: NotificationEmailInput) {
  const en = date(i.dueOn, 'en-GB');
  const id = date(i.dueOn, 'id-ID');
  const late = i.daysOverdue ?? 0;
  switch (i.kind) {
    case 'deadline_reminder':
      return i.daysBefore === 0
        ? { en: `Due today, ${en}.`, id: `Jatuh tempo hari ini, ${id}.`, tag: 'Reminder' }
        : {
            en: `Due in ${plural(i.daysBefore, 'day', 'days')}, on ${en}.`,
            id: `Jatuh tempo dalam ${i.daysBefore} hari, pada ${id}.`,
            tag: 'Reminder',
          };
    case 'overdue':
      return {
        en: `Overdue by ${plural(late, 'day', 'days')} (was due ${en}).`,
        id: `Terlambat ${late} hari (jatuh tempo ${id}).`,
        tag: 'Overdue',
      };
    case 'escalation_head':
      return {
        en: `Escalated to you as department head: overdue by ${plural(late, 'day', 'days')} (was due ${en}).`,
        id: `Dieskalasi kepada Anda sebagai kepala departemen: terlambat ${late} hari (jatuh tempo ${id}).`,
        tag: 'Escalation',
      };
    case 'escalation_compliance':
      return {
        en: `Escalated to compliance: overdue by ${plural(late, 'day', 'days')} (was due ${en}).`,
        id: `Dieskalasi ke tim kepatuhan: terlambat ${late} hari (jatuh tempo ${id}).`,
        tag: 'Escalation',
      };
  }
}

export function notificationEmail(i: NotificationEmailInput): { subject: string; text: string } {
  const code = obligationCode(i.obligationNumber);
  const l = lines(i);
  const link = i.appUrl ? `${i.appUrl.replace(/\/+$/, '')}/obligations/${i.obligationId}` : null;
  const subject = `[${l.tag}] ${code} ${i.obligationTitle}`.slice(0, 200);
  const text = [
    `${code} · ${i.obligationTitle}`,
    '',
    l.en,
    l.id,
    '',
    ...(link ? [link, ''] : []),
    `${i.companyName} · RCMS`,
  ].join('\n');
  return { subject, text };
}
