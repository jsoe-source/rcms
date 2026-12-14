# Audit trail (M8, S6.1)

Decisions: `docs/adr/0004-audit-trail.md` (how events are written and chained), `docs/adr/0031-audit-trail-viewer.md` (this viewer).

## Screen

**Audit trail** (`/audit`, main navigation, `audit.read`: admin, compliance and auditor):

- **Chain status** at the top. Each time the page opens, every hash of the company's chain is checked again.
  - *Intact*: shows how many events were checked, how long it took, and the latest hash.
  - *Broken*: shows the first event where the chain breaks and why (missing event, wrong link, or changed content), and how many events before it are intact.
- **Filters:** who acted (a person, or *System* for scheduled jobs), record type, action, and a date range in Jakarta days. The page size is kept when filters change.
- **List**, newest first, 25 per page by default (10 to 100). Each row shows:
  - the event number, the time in WIB, and who acted;
  - the action and the record type;
  - *Open* (when the record has a page) and *History* (that record's events only);
  - *Show change*: the before and after values as recorded, with the event's hash.

## Rules

- Read-only. The page offers no way to change or delete an event, and the database refuses it (append-only triggers, ADR 0004).
- Tenant isolation: RLS limits the list, the filter choices and the chain check to the user's company.
- Personal data is never shown beyond what was recorded: the regulator contact and notes were written as `(set)`, and file contents never.
- People who have left the company still show by name.

Acceptance: `apps/web/src/lib/audit/viewer.test.ts`, `packages/audit/src/*.test.ts`.
