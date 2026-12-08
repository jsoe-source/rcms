# ADR 0010: Dashboards and the deadline list

- Status: accepted (8 December 2026, task S2.5)

## Decision

- **One rule decides which group a deadline is in.** `deadlineBucket()` in `@rcms/core` puts each outstanding deadline in exactly one group. The dashboard cards, the per-department and per-PIC tables, the deadline list views and the "Overdue" badge on the obligation page all use it, so the numbers always match the lists they link to.
  - **Overdue:** open or in progress, and the due date is before today in Asia/Jakarta.
  - **Due in the next 7 days:** due today up to 7 days from now.
  - **Due in the next 30 days:** due today up to 30 days from now, so it includes the 7-day group. People read "next 30 days" that way.
  - **Awaiting approval:** submitted by the PIC and waiting for a reviewer, whatever the due date.
  - **No due date yet:** the holiday list does not cover that year (ADR 0007).
- **A submitted deadline is no longer "overdue".** This changes the S2.4 rule in ADR 0008. Once the PIC has submitted, the next step belongs to the reviewer, so the deadline counts under "Awaiting approval" instead. Whether it was submitted late can be read from its status history. A late-submission measure can be added with reminders and escalation in S3 if it is needed.
- **Who sees what on the home page.** Admins, Compliance, auditors and viewers see the whole company. They also see their own deadlines if they are a PIC or backup on anything. Users with the PIC role see their own deadlines first, as PIC or backup, then a summary of their department. The department comes from their membership, which an admin sets under Settings → Members. The deadline list stays open to everyone with `obligation.read`, as the obligations list already is.
- **Obligations missing a PIC or date** are draft obligations without a PIC, a first due date or a business-day rule. Active obligations cannot lack these because of a database check.
- **The list is capped at 500 rows** and says so when there are more. Outstanding deadlines are bounded by the 12-month horizon. The cap matters mostly for closed ones.
- **Counting happens in TypeScript on the rows RLS returns.** This is simple and plenty fast at prototype scale. If a company outgrows it, the same rules can move into SQL, with a test that compares both.
- **Read-only.** Dashboards change nothing, so they write no audit events.
