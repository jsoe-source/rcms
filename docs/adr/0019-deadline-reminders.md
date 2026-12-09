# ADR 0019: Deadline reminders

- Status: accepted (9 December 2026). Julius Soesantio chose "company default by risk, with per-obligation override" in the project thread.
- Spec: `docs/modules/reminders.md` (S3.1).

## Context

The project context leaves reminder schedules open until discovery (the 90/60/30 days for licenses is only an example). Reminders must be exact and auditable, so they are plain code (CLAUDE.md rule 2), and nobody should get the same reminder twice.

## Decision

- **Schedule = days before each due date.** Each company sets one per risk rating (`reminder_policy`). An obligation can override it (`obligation.reminder_days`): null means the company schedule, an empty list means no reminders. There are no built-in values. Until a rating has a schedule, its obligations send nothing, and the obligation page says so.
- **Who gets reminded:** the PIC and the backup PIC.
- **Which reminder is due** is decided by `reminderDueToday()` in `@rcms/core`. It returns the closest reminder whose day has come, up to and including the due date. If the daily job misses days, only the most recent missed reminder fires, not a burst of old ones.
- **Exactly once:** each reminder is one `notification` row per person, deadline and offset, protected by a unique key (`occurrence_id, user_id, kind, days_before`). A repeated or concurrent tick inserts nothing new. Every notification created, and every one marked read, writes an audit event.
- **What gets reminded:** outstanding deadlines (open or in progress) of active obligations on their current schedule. Submitted work awaits approval and is not reminded. Contract and license expiry reminders come through the renewal obligations (ADR 0016), so they count from the newest version's expiry date (R8.1.4).
- **Delivery:** in-app notifications only (a bell with an unread count, plus a list page). Email and delivery records come in S3.3 on the same rows; escalation comes in S3.2.
- **Run by** the existing daily `/api/jobs/tick`, after the occurrence job.

## Consequences

- Migration 0013 adds `reminder_policy` and `notification` (forced RLS), `obligation.reminder_days`, and a `(tenant_id, id)` unique key on `occurrence` for the same-tenant foreign key.
- Changing a schedule affects only reminders not yet sent. What was sent stays sent.
- The daily tick runs at 00:00 Asia/Jakarta (17:00 UTC), so a reminder appears just after midnight on its day.
