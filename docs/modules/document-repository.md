# Document repository: versions and links (R8.1)

- Status: specified and built 8 December 2026 (requested by Julius Soesantio)
- Modules: shared document repository used by M1, M3, M4 and M9 (Project Context §4)
- Decisions: `docs/adr/0006` (storage), `docs/adr/0012` (issuers), `docs/adr/0015` (versions and links)

## Problem

Some documents are renewed or replaced over time. A service agreement renewed every year produces a 2024, 2025 and 2026 file, and the company needs to know which one is in force, what it replaced, and when the next renewal is due. Other documents stand on their own: a deed of establishment, a regulation or a regulator letter is complete in itself and has no "previous version".

The repository must support both without forcing either shape on the other.

## Requirement R8.1: document versions and links

**R8.1.1 Standalone is the default.** Every uploaded document is standalone unless a person links it. A standalone document needs no family, no version number and no related documents. Nothing in the upload or edit flow asks for linkage unless the person chooses it. Deeds, regulations and letters normally stay standalone.

**R8.1.2 Version history (document family).** A person can say that a document is a new version of another document (a renewal, a replacement or a restated agreement).

- The versions form one **document family** with its own title, for example "Supplier X Service Agreement". The family title defaults to the first version's title and can be renamed.
- Each version keeps its own file, fingerprint, title, reference, dates and clauses. A file is never changed (ADR 0006); a new version is always a new upload.
- Each version has a **version number** (1, 2, 3, …) and points to the version it **supersedes**. The chain is linear: a version has at most one successor, so there is never more than one "latest" version.
- A version can only be added after the latest version of the family. Linking a standalone document to another standalone document creates the family, with the older one as version 1.
- Both documents must be of the same type (a contract renews a contract) and active (not archived).
- If both have an effective date, the new version cannot take effect before the version it supersedes.

**R8.1.3 Version status is computed, never typed.** Each document has an optional **expiry date** next to its effective date. On any day (Asia/Jakarta), each document has one status:

| Status | Rule |
| --- | --- |
| Upcoming | Its effective date is after today. A renewal signed in advance is upcoming until it takes effect |
| Current | It is the newest version that is in effect today (effective date empty or not after today) and it has not expired |
| Superseded | A later version of the same family is in effect today |
| Expired | It is the version in effect today (or a standalone document) and its expiry date is before today |

A standalone document is treated as a family of one: it is current, upcoming or expired. Without dates it is simply current. The rules live in `packages/core` as plain, unit-tested code (CLAUDE.md rule 2).

**R8.1.4 Renewal date comes from the newest version.** The date that renewal reminders count from is the expiry date of the newest version in the family (normally the current one). Once a renewal is uploaded, even ahead of its effective date, reminders for the old expiry stop. A standalone document with an expiry date (for example a license) uses its own expiry date. Reminder schedules themselves are built in S3 (M5) and S4.1 (M4) on top of this date.

**R8.1.5 Related documents (typed links).** Any document, standalone or versioned, can be linked to other documents with a type:

| Type | Meaning | Shown on the other document as |
| --- | --- | --- |
| Amends | This document changes the other one (an addendum, a variation, an amending regulation) | Amended by |
| Supplements | This document is a schedule, annex, attachment or side letter to the other one | Supplemented by |
| Relates to | Any other connection worth keeping | Related to |

- Links are optional, between documents of the same company, never to itself, and at most one link of each type between the same two documents.
- Removing a link archives it; the history stays in the audit trail.
- Obligations already point to their source document and clause (S2.2); that link is not repeated here.

**R8.1.6 Undo and archive.**

- The latest version can be removed from its family (to undo a wrong link). If one version is left, the family is dissolved and that document becomes standalone again.
- Archiving the latest version removes it from the family first. A version that has a later version cannot be archived until the later ones are removed, so the chain never has holes.

**R8.1.7 Audit.** Every link, unlink, family rename and relation change writes an audit event in the same transaction: `document_family.created`, `document_family.updated`, `document_family.archived`, `source_document.version_linked`, `source_document.version_unlinked`, `document_relation.created`, `document_relation.archived`.

**R8.1.8 Permissions and tenancy.** Viewing follows `obligation.read`; linking, unlinking and renaming follow `obligation.write`, like other document changes. New tables have `tenant_id`, forced RLS and same-tenant foreign keys, so a document can never link to another company's document.

## Screens

- **Upload.** A "Version history" choice: *Standalone document* (default) or *New version of an existing document* with a picker of documents that can take a new version (standalone or latest in their family). New fields: expiry date. "Upload new version" on a document page opens the upload with the previous version chosen and its type, issuer and title filled in.
- **Document page.**
  - A status badge (current, upcoming, superseded, expired) next to the title when it tells the reader something, and the expiry date in the details.
  - *Version history*: for a versioned document, the family title (renamable) and every version with number, effective and expiry dates and status, the open one highlighted; on the latest version, "Upload new version" and "Remove from version history". For a standalone document, a one-line note that it is standalone, with "Upload new version" and "Link to an earlier version" for documents that turn out to be renewals.
  - *Related documents*: links in both directions with their type, a form to add one, and a remove button.
- **Document list.** A version and status column, an expiry column, and a "Latest versions only" filter that hides superseded versions.

## Data model

| Table / column | Notes |
| --- | --- |
| `document_family` | `tenant_id`, `title`, `created_at`, `created_by`, `archived_at`. RLS forced |
| `source_document.family_id` | Null for standalone documents |
| `source_document.version_no` | Set exactly when `family_id` is set; unique per family |
| `source_document.supersedes_id` | The previous version; same tenant; unique, so each version has at most one successor |
| `source_document.expires_on` | Optional; not before `effective_on` |
| `document_relation` | `tenant_id`, `document_id`, `related_document_id`, `kind` (amends, supplements, relates_to), `created_at`, `created_by`, `archived_at`. One active link per pair and type; never to itself. RLS forced |
| `source_document_kind` | Gains `deed` (deeds of establishment and amendment, notarial deeds) |

## Out of scope here

- Reminder schedules and notifications for expiry (S3, S4.1).
- Comparing two versions' text or clauses (M3 comparison, later phase).
- Branching histories (two parallel successors). A split is modeled as a new family with a "relates to" link.
