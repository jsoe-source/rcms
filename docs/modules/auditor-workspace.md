# Auditor workspace (M8, S6.4)

Decisions: ADR 0045. Related: `audit-trail.md`, `reports.md`, `evidence-pack.md`.

## Who

Members with the role **Auditor**. An admin adds them under **Settings → Members**.

## What the auditor sees

The home page (`/`) is the **Audit workspace**:

- **Notice** that access is read-only and that report and evidence pack downloads are recorded.
- **Evidence packs** for the last 90 days, last quarter, this year to date and last year (Jakarta dates). Each opens the evidence pack page with the period filled in; the auditor previews it, then downloads.
- **Audit trail**: the hash chain is re-checked when the page opens, with links to the trail and to AI-related events.
- **Your recent downloads**: the auditor's own last five report and evidence pack downloads, from the audit trail.
- **Compliance position today**: the company dashboard.

The menu holds obligations, deadlines, documents, licenses, people, regulatory events, reports and the audit trail. Settings is hidden. Records open without edit, upload, approval or AI controls.

## Rules

- An auditor can change no company record. The server action refuses first; if a check were missing, `recordAudit` refuses and the transaction rolls back.
- An auditor can mark their own notifications as read, and choose their own language and theme.
- Every report and evidence pack download is an audit event with the auditor's name.

Acceptance: `apps/web/src/lib/read-only.test.ts`.

## Not yet

- Access limited to a period, a department or an end date, for example for an external auditor.
- Audit request list and findings tracker (M8 in the project context).
