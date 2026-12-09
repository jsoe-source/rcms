# ADR 0017: Document attachments

- Status: accepted (9 December 2026). Chosen by Julius Soesantio from two options: attachments for all document types with the AHU as one attachment type, or attachments plus the AHU as a separate linked document.
- Spec: `docs/modules/document-repository.md` (R8.3).

## Context

Deeds come with an AHU legalization, regulations with lampiran such as report templates, and contracts with schedules. These files belong to one document and share its life. Modeling each as its own document with a link (R8.1.5) would make users choose a type, title and link for every file, and would let the pair drift apart.

## Decision

- **One attachments feature for every document type**: a `document_attachment` table (file, type, optional title, reference number and date) on `source_document`. A file with its own lifecycle stays a separate document with a related-document link.
- **Attachment types are company data** (`attachment_type`, kept in Settings) instead of an enum, so companies can name their own (Lampiran, Report template, Legalization (AHU), …). A one-click starter set helps new companies; nothing is seeded silently.
- **"Expected for" lives on the type** as an array of document types. A document missing an expected type is flagged on its page and on the dashboard. This generalizes the deed-only "legalization missing" check that was first proposed.
- **Uploaded together, saved together.** The upload form sends the document and its attachments to storage, then one server call checks every file and saves them in one transaction. If any is refused, nothing is saved and every file is discarded. Storage keys are unique across documents and attachments.
- **Obligations can point to an attachment** (`obligation.source_attachment_id`), enforced to belong to the obligation's source document by a composite foreign key, in the same way as clauses.

## Consequences

- Migration 0011 adds both tables (forced RLS, same-tenant foreign keys) and the obligation column. No backfill: until an admin sets up attachment types, nothing is expected or flagged.
- Clauses still come only from the main document. Splitting a lampiran into clauses can come with M3 extraction.
- Attachments are not carried to a new version; each version has its own.
