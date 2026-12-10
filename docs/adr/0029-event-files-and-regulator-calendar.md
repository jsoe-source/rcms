# ADR 0029: Event files and regulator calendar

- Status: accepted (10 December 2026). S5.3 of the plan; files asked for by Julius Soesantio the same day.
- Spec: `docs/modules/regulatory-events.md` (S5.3).

## Decision

- **A separate `event_file` table**, not documents. Regulator letters and emails are correspondence of one event, not source documents with clauses, versions or renewals. The table mirrors `evidence` (ADR 0022): storage key, file name, type, size, SHA-256, description, archived instead of deleted, same-tenant FK to the event, forced RLS.
- **Same upload path as documents** (ADR 0006): one-time signed upload URL, then the server re-reads the bytes, checks type, extension and size, fingerprints them, and records the row. A storage key already used by any table is refused.
- **Saved emails are accepted** everywhere files are: `.eml` (text) and `.msg` (OLE). Emails are a common form of regulator query. Their content is not parsed here.
- **The calendar is read-only and computed on request** from events, response deadlines and occurrences of obligations whose source document's issuer is a regulator. No new table. The month grid is a pure function in `@rcms/core`.

## Consequences

- Migration 0024 adds `event_file`.
- The `source-documents` bucket in rcms-dev limits MIME types, so the two email types must be added there once (SQL in `docs/setup-supabase-vercel.md`). Until then, email uploads fail at the storage step and other files work.
- AI summaries and draft replies (M9) can later read these files through `packages/ai` with masking; nothing in this change sends them to a model.
