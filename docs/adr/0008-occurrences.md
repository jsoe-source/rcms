# ADR 0008: Occurrences are stored rows, generated 12 months ahead

- Status: accepted (7 December 2026, task S2.4)

## Decision

- **Each deadline is a row in `occurrence`**, not a value computed on every page view. A deadline needs its own status, history, notes and, from S3, reminders and evidence, so it has to exist as a record. The table has `tenant_id`, forced RLS and a same-tenant foreign key to `obligation`.
- **Generation is deterministic and idempotent.** `planOccurrences` in `@rcms/core` decides what to create; the service inserts with `ON CONFLICT DO NOTHING` on `(obligation_id, schedule_version, seq)` and audits each new row as `occurrence.created`. It runs:
  - on activation, by the user who activates;
  - daily from `/api/jobs/tick` (Supabase Cron), with no human actor, to extend every active obligation to 12 months ahead;
  - after a schedule or settings change.
- **No backfill.** Activation starts at the first deadline due on or after today (Asia/Jakarta). Deadlines that passed before activation are not created as overdue work; history before the system starts is out of scope.
- **Unknown due dates stay unknown.** When a business-day rule needs a year the holiday list does not cover, the row is stored with `due_on` null and shown as "due date pending". The daily job fills it in once the list covers that year and records an `occurrence.rescheduled` event.
- **Status flow.** People move an occurrence with five actions:
  - `start` takes it from open to in progress;
  - `submit` takes it from open or in progress to submitted;
  - `approve` takes it from submitted to completed;
  - `return` takes it from submitted back to in progress, and needs a note;
  - `waive` takes it from open or in progress to not applicable, and needs a note.

  Submitting needs `obligation.submit`, and a user with the PIC role may only act on obligations where they are the PIC or backup. Approving, returning and waiving need `obligation.approve`. `cancelled` is only ever set by the system. "Overdue" is derived (outstanding and due before today), never stored, so it cannot go stale.
- **Schedule changes are versioned.** Changing the frequency, first due date or business-day rule of an active obligation raises `obligation.schedule_version`. Open occurrences of the old version are cancelled (`schedule_changed`), and the new version is generated from today. Started, submitted, completed and waived work is kept.
- **Retiring** cancels open and in-progress occurrences. Submitted ones stay so they can still be approved or returned.
- **Cuti bersama is a company setting** (`tenant.collective_leave_policy`, no default; see ADR 0007). An admin sets it on the new Settings page. Until it is set, an obligation whose business-day rule moves dates cannot be activated, but `keep` obligations can. Changing the setting recomputes the due dates of outstanding occurrences and audits each move.

## Consequences

- Approving does not yet require evidence, and it does not stop people from approving their own submission. S3.4 adds evidence upload, locking after approval, and any separation-of-duties rule.
- A schedule change can leave an in-progress occurrence of the old version next to a new one for the same period. Compliance resolves this by waiving one of them.
- The daily job walks every tenant in sequence. That is fine for the prototype, but it needs batching before many tenants exist.
- Supabase Cron must call `/api/jobs/tick` at least daily. Until it is scheduled, deadlines extend only when someone activates an obligation, edits a schedule or changes the setting.
