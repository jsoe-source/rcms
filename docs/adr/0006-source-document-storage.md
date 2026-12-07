# ADR 0006: Source documents in private object storage, fingerprinted on the server

- Status: accepted (7 December 2026, task S2.1)

## Decision

- **Files live in a private Supabase Storage bucket, `source-documents`.** The database stores only metadata. Object keys are `tenants/{tenantId}/documents/{uuid}`, so every file sits under its tenant's prefix.
- **The browser uploads directly to storage** through a one-time signed upload URL. The server issues the URL only after `requirePermission('obligation.write')` and a check of the claimed type, extension and size. Files therefore never pass through Vercel's ~4.5 MB request body limit. The limit is 50 MB, which matches the Supabase free tier.
- **The server then reads the file back and decides.** It checks that the key belongs to the active tenant and is not already used by a document. It checks the real first bytes against the claimed type, computes the SHA-256 fingerprint, and records the row with a `source_document.uploaded` audit event in one transaction. Files that are rejected or duplicates are discarded. A file that a document points to is never discarded.
- **One active copy per file per tenant.** A unique index on `(tenant_id, sha256)` for non-archived rows means re-uploading the same bytes opens the existing document.
- **A stored file is immutable.** A trigger rejects any change to `storage_key`, `file_name`, `mime_type`, `size_bytes` or `sha256`. A new version of a document is a new row; versioning arrives with M2 change tracking.
- **Downloads** go through `/documents/{id}/file`. It checks access and the tenant, then redirects to a 60-second signed URL.
- **Storage sits behind an adapter** (`ObjectStorage`): Supabase in hosted environments, `MemoryStorage` in tests. Only server code holds `SUPABASE_SECRET_KEY`.
- **Clauses** are entered by hand for now, with reference, heading and text, in document order. S7.2 adds extraction.

## Consequences

- Each Supabase project needs the bucket. rcms-dev has it; for new projects, see `docs/setup-supabase-vercel.md`.
- Vercel needs `SUPABASE_SECRET_KEY`.
- An abandoned upload, where the browser stops before step 2, leaves an unrecorded object. A cleanup job for prefixes with no document can come with the S3 worker.
- Archived documents keep their files for the audit trail. Retention is decided with the UU PDP review.
- File contents are not scanned for malware. Add scanning before files from outside the company are accepted.
