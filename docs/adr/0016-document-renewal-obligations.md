# ADR 0016: Document renewals as obligations

- Status: accepted (9 December 2026). Proposed in the project thread and approved by Julius Soesantio ("yes do it"), with his addition that renewal can be marked as not required.
- Spec: `docs/modules/document-repository.md` (R8.2).

## Context

A reminder attached to the document alone tends to be ignored: it has no owner and no place in the deadline workflow. Julius asked for an automatically created obligation with the responsible person set up front.

## Decision

- **A renewal is an ordinary one-off obligation** (`frequency = once`, origin `document_renewal`) linked to its document through `obligation.renewal_document_id`. It reuses the deadline engine, occurrences, dashboards and, from S3, reminders and escalation, with no parallel mechanism.
- **Created by a person's save, never by a job.** The upload or the renewal form creates, updates or retires the obligation in the same transaction as the document change, with audit events. The PIC is always named by a person (prefilled from the previous version on renewals); nothing is guessed.
- **Due date = expiry date minus lead days** (`renewalDueOn()` in `@rcms/core`), then the obligation's own weekend and holiday rule. Lead time comes from an admin default per document type (`renewal_default`), overridable per document. No built-in default, because an SLA would be invented.
- **Contracts and licenses with an expiry date must decide**: track renewal, or *Renewal not required* with a reason. Other types may leave it undecided.
- **At most one live renewal obligation per document**, enforced by a partial unique index on `renewal_document_id` where the obligation is not retired or archived. (An index predicate on the new enum value could not be used in the same migration, which is one reason for the dedicated column.)
- **Lifecycle follows the document**: an expiry change moves the due date; removing the expiry, choosing *not required* or archiving retires it; uploading the next version completes the open deadline (note `renewed_by_new_version`, audit evidence = the new version) and retires the obligation.

## Consequences

- Migration 0010 adds `renewal_plan`, `renewal_lead_days` and `no_renewal_reason` to `source_document`, `renewal_document_id` to `obligation`, the `document_renewal` origin and the `renewal_default` table (forced RLS).
- Existing documents are not backfilled: expiring contracts and licenses without a decision appear in the dashboard's "Expiring documents with no renewal owner" list.
- A renewal obligation can still be edited on the obligation page like any other; a later save of the document's renewal form overwrites the PIC, department, risk, rule and due date.
