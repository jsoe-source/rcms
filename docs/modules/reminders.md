# M5 Reminders (S3)

Decisions: `docs/adr/0019-deadline-reminders.md`, `docs/adr/0020-overdue-escalation.md`. Email (S3.3) and evidence approval (S3.4) will be added here when they are built.

## S3.1 Deadline reminders

- **Settings → Reminders** (admin): for each risk rating (low, medium, high, critical), the days before each due date to remind, for example `30, 7, 1`. `0` means on the due date itself. Up to 10 reminders, each 0 to 365 days. An empty value means no reminders for that rating. A rating that has never been set is shown as "Not set: no reminders yet". There are no built-in values.
- **Obligation form → Reminders:** *Company schedule* (the default, with the schedule for the chosen risk shown underneath), *Custom schedule* (days as above), or *No reminders*. The obligation page shows the schedule that applies and where it comes from. Changes are audited like other obligation fields.
- **Who and what:** the PIC and the backup PIC, for deadlines that are open or in progress, on active obligations. Submitted, completed, not applicable and cancelled deadlines are not reminded.
- **When:** the daily job sends each reminder on its day, exactly once per person. After missed days, only the closest reminder that has come is sent. Nothing is sent after the due date (overdue handling is escalation, S3.2).
- **Where:** a bell in the top bar shows the unread count and opens **Notifications**, which lists "Due in N days, on {date}" (or "Due today") with a link to the obligation, and has "Mark all as read". Each person sees only their own notifications.
- **Document expiry:** handled through renewal obligations (R8.2), so their reminders count from the newest version's expiry date.

Acceptance: a simulated 12-month clock fires every reminder exactly once (`apps/web/src/lib/reminders/service.test.ts`).

## S3.2 Overdue escalation

- **Settings → Reminders → Overdue escalation** (admin): "Then the department head, after N days overdue" and "Then the compliance team, after M days overdue" (each 1 to 365, empty = off). Escalation is off until at least one is set. There are no built-in values.
- **Steps:** on the first day overdue, the PIC and backup PIC; after N days, the department head; after M days, everyone with the Compliance role. Each step goes once per deadline. If a deadline is already far overdue, every step whose day has passed goes out on the next run.
- **Settings → Departments** gains a *Head* choice, limited to members of the company. An obligation without a department or head skips that step.
- **What escalates:** open and in-progress deadlines of active obligations. Submitted work awaiting approval does not.
- **Notifications** show "Overdue by N days", "Escalated to you as department head" or "Escalated to compliance", with the due date and a link to the obligation, marked with a red edge.

Acceptance: a simulated clock sends each step exactly once and skips a submitted deadline (`apps/web/src/lib/reminders/escalation.test.ts`).

## S3.3 Email notifications

- **Settings → Reminders → Email** (admin): "Send notifications by email", off by default. A warning shows when the server has no mail settings (`SMTP_URL`, `EMAIL_FROM`).
- **What is emailed:** every reminder and escalation created after email is turned on, to the person it is for. Older notifications are not emailed.
- **Email:** subject `[Reminder|Overdue|Escalation] OBL-0001 Title`; plain text in English then Indonesian with the due date and a link to the obligation (`APP_URL`).
- **Delivery record** per notification: pending, sent, failed (retried up to 3 attempts on later runs) or skipped (no mail server, or recipient no longer active). Only a short error code is kept. Every outcome is audited.
- **Notifications page** shows the email status under each row.

Acceptance: a fake mailer shows nothing queued while off, only new notifications emailed, retries stop at 3, skipped without a mail server, and companies kept apart (`apps/web/src/lib/email/deliveries.test.ts`).
