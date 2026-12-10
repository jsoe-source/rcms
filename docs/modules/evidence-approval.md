# Evidence and approval (M1, S3.4)

Decisions: `docs/adr/0022-evidence-and-maker-checker.md`.

## Screens

- **Obligation page → Deadlines:** each deadline has an *Evidence* panel under its row with the files (name, description, who added it, when) and a download link.
  - While the deadline is open or in progress, the PIC, backup PIC, or a user with submit rights can add a file (with an optional short description) and remove files. The obligation's "Expected evidence" text is shown as a hint.
  - While submitted, the panel says the evidence is fixed while under review. A return reopens it.
  - Once approved or marked not applicable, the panel shows "locked".
- **Submit** is refused until at least one evidence file is attached.
- **Approve** is not offered to the person who submitted the deadline, and the server refuses it. A note says another approver must approve.

## Rules

- Accepted files and size limit: the same as source documents (PDF, Word, Excel, PNG, JPEG, text).
- Every add, remove, submit and approval is audited. The submit and approve events list the evidence files with their SHA-256.
- Files are never deleted. Removing a file archives it, and archived files still download from the audit trail link.

Acceptance: `apps/web/src/lib/occurrences/evidence.test.ts` (evidence needed to submit, PIC assignment, fixed under review, return reopens, maker-checker, locked after approval, approval record, tenant isolation, audit chain).
