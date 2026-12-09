# M5 Reminders (S3)

Decisions: `docs/adr/0019-deadline-reminders.md`. Escalation (S3.2), email (S3.3) and evidence approval (S3.4) will be added here when they are built.

## S3.1 Deadline reminders

- **Settings → Reminders** (admin): for each risk rating (low, medium, high, critical), the days before each due date to remind, for example `30, 7, 1`. `0` means on the due date itself. Up to 10 reminders, each 0 to 365 days. An empty value means no reminders for that rating. A rating that has never been set is shown as "Not set: no reminders yet". There are no built-in values.
- **Obligation form → Reminders:** *Company schedule* (the default, with the schedule for the chosen risk shown underneath), *Custom schedule* (days as above), or *No reminders*. The obligation page shows the schedule that applies and where it comes from. Changes are audited like other obligation fields.
- **Who and what:** the PIC and the backup PIC, for deadlines that are open or in progress, on active obligations. Submitted, completed, not applicable and cancelled deadlines are not reminded.
- **When:** the daily job sends each reminder on its day, exactly once per person. After missed days, only the closest reminder that has come is sent. Nothing is sent after the due date (overdue handling is escalation, S3.2).
- **Where:** a bell in the top bar shows the unread count and opens **Notifications**, which lists "Due in N days, on {date}" (or "Due today") with a link to the obligation, and has "Mark all as read". Each person sees only their own notifications.
- **Document expiry:** handled through renewal obligations (R8.2), so their reminders count from the newest version's expiry date.

Acceptance: a simulated 12-month clock fires every reminder exactly once (`apps/web/src/lib/reminders/service.test.ts`).
