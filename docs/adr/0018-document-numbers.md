# ADR 0018: Per-company document numbers

- Status: accepted (9 December 2026). Asked by Julius Soesantio.
- Spec: `docs/modules/document-repository.md` (R8.4).

## Decision

- Each document gets `source_document.number`, a per-company running integer shown as `DOC-0001` (`documentCode()` in `@rcms/core`), the same scheme as obligation numbers (S2.2). Padding to four digits is display only; numbers keep growing past 9999 (`DOC-10000`), so they never run out. Julius kept the four-digit padding.
- The number is assigned in the upload transaction under a per-company advisory lock (`max + 1`), so numbers have no gaps and are never reused. A unique constraint on `(tenant_id, number)` backs this up.
- Migration 0012 numbers existing documents in upload order (`created_at`, then id), archived ones included.
- The document list search recognizes a typed reference (`parseDocumentCode()`).

## Consequences

- Other systems can store `DOC-xxxx` as a stable reference. UUIDs remain the internal key.
- Attachments do not get their own numbers; they are referred to through their document.
