# ADR 0022: Evidence files and maker-checker approval

- Status: accepted (10 December 2026). Maker-checker was chosen by Julius Soesantio in the project thread ("No, a different person approves").
- Spec: `docs/modules/evidence-approval.md` (S3.4). Builds on the occurrence workflow (ADR 0008).

## Context

Deadlines already move open → in progress → submitted → completed, with return and waive. Nothing tied a submission to proof, and the person who submitted could also approve. Auditors and the regulator expect proof per deadline and segregation of duties.

## Decision

- **Evidence table:** `evidence`, one row per file per deadline (`occurrence_id`), with file name, type, size, SHA-256 and an optional description. Files use the same private bucket, upload flow and content checks as source documents. Rows are archived, never deleted.
- **Who adds evidence:** anyone with `obligation.submit`. A user with the PIC role must be the obligation's PIC or backup.
- **When evidence can change:** only while the deadline is open or in progress (`canChangeEvidence` in `@rcms/core`). It is fixed while submitted (a return reopens it) and locked for good once completed or waived.
- **Submit needs evidence:** at least one active file (`MIN_EVIDENCE_TO_SUBMIT = 1`).
- **Maker-checker:** the person who moved the deadline to submitted cannot approve it (`isSelfApproval`). This holds for every role, admins included. Returning is still allowed, so the submitter can take it back.
- **Approval record:** the `occurrence.submitted` and `occurrence.approved` audit events list the evidence files (id, file name, SHA-256) as they stood, so the audit trail shows exactly what was approved.
- **Downloads:** `/evidence/{id}` checks `obligation.read` and the tenant, then redirects to a 60-second signed link.

## Consequences

- Migration 0016 adds `evidence` with tenant RLS (forced) and a same-tenant FK to `occurrence`.
- A company with a single person who both does and approves the work cannot complete deadlines. That is intended; the admin adds a second approver.
- Uploading evidence needs only submit rights, so a separate upload action exists for evidence.
