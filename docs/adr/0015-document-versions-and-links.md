# ADR 0015: Document versions, related documents and clause carry-over

- Status: accepted (8 December 2026). Design reviewed and approved by Julius Soesantio.
- Spec: `docs/modules/document-repository.md` (R8.1). Design review: https://claude.ai/artifact/4nijmVTFricQdjgzzHYMkE

## Decision

- **Standalone is the default.** A document has no version history unless a person links it. Deeds, regulations and letters stay as they are; nothing in upload or edit asks about linkage unless chosen.
- **A version history is a `document_family` row plus three columns on `source_document`:** `family_id`, `version_no` and `supersedes_id`. Check constraints keep them consistent (all set or none), a unique `supersedes_id` keeps the chain linear, and same-tenant foreign keys stop cross-company links. A new file is always a new row (ADR 0006), so a version never changes an older file.
- **Status is computed, not stored.** `versionStatuses()` in `@rcms/core` derives upcoming, current, superseded and expired from effective and expiry dates on the Jakarta day, so no job is needed to keep it right. Renewal reminders (S3) count from the newest version's expiry (`renewalDate()`).
- **Typed links are a separate table, `document_relation`** (amends, supplements, relates to), with one active link per pair and type. Removing a link archives it.
- **Each version owns its clauses.** Carry-over copies the clauses a person ticks into the new version and records `clause.carried_from_clause_id`. Copies are then edited independently. Decided by Julius on 8 December 2026:
  1. All clauses start ticked.
  2. "Move its obligations to the new clause" starts ticked only when the new version is already in effect (`moveObligationsByDefault()`).
  3. A new version must have the same document type as the one it replaces.
  4. Amending documents do not carry clauses (that belongs to M2 change tracking).
- **Undo stays tidy.** Only the newest version can leave a history or be archived (archiving unlinks it first). A history left with one version is dissolved and archived.
- Every link, unlink, rename, relation change, carried clause and moved obligation writes an audit event in the same transaction.

## Consequences

- Existing documents become standalone with no backfill. Migration 0009 also adds the `deed` document type.
- Branching histories (one agreement split into two) are not modeled; use a new history with a "relates to" link.
- Comparing two versions' text is left to M3.
