# Document repository: versions, links, renewals and attachments (R8.1–R8.4)

- Status: specified 8 December 2026, design reviewed and approved by Julius Soesantio the same day
- Design review doc: https://claude.ai/artifact/4nijmVTFricQdjgzzHYMkE
- Modules: shared document repository used by M1, M3, M4 and M9 (Project Context §4)
- Decisions: `docs/adr/0006` (storage), `docs/adr/0012` (issuers), `docs/adr/0015` (versions and links)

## Problem

Some documents are renewed or replaced over time. A service agreement renewed every year produces a 2024, 2025 and 2026 file, and the company needs to know which one is in force, what it replaced, and when the next renewal is due. Other documents stand on their own: a deed of establishment, a regulation or a regulator letter is complete in itself and has no "previous version".

The repository must support both without forcing either shape on the other.

## Requirement R8.1: document versions and links

**R8.1.1 Standalone is the default.** Every uploaded document is standalone unless a person links it. A standalone document needs no family, no version number and no related documents. Nothing in the upload or edit flow asks for linkage unless the person chooses it. Deeds, regulations and letters normally stay standalone. The first version of a document that will be renewed later is also uploaded this way; its version history starts when the next version is uploaded or linked. The upload form calls this option *New document* so it does not suggest the document can never have versions.

**R8.1.2 Version history (document family).** A person can say that a document is a new version of another document (a renewal, a replacement or a restated agreement).

- The versions form one **document family** with its own title, for example "Supplier X Service Agreement". The family title defaults to the first version's title and can be renamed.
- Each version keeps its own file, fingerprint, title, reference, dates and clauses. A file is never changed (ADR 0006); a new version is always a new upload.
- Each version has a **version number** (1, 2, 3, …) and points to the version it **supersedes**. The chain is linear: a version has at most one successor, so there is never more than one "latest" version.
- A version can only be added after the latest version of the family. Linking a standalone document to another standalone document creates the family, with the older one as version 1.
- Both documents must be of the same type (a contract renews a contract; decided 8 December 2026) and active (not archived).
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

**R8.1.6 Each version owns its clauses; carry-over is the user's choice.**

- Clauses belong to one document. A new version starts with no clauses, and the clauses of older versions never change.
- After a document is linked as a new version, and any time later from its page, the user can **bring clauses forward** from an earlier version of the same family (default: the version it supersedes).
- The screen lists the source version's active clauses in order, **all ticked by default** (decided 8 December 2026). Clauses already carried into this version are not offered again.
- Each ticked clause is copied with the same reference, heading and text, after the new version's existing clauses, and records the clause it came from (`carried_from_clause_id`). The copy is then edited like any clause. The clause list shows "Carried from vN, <reference>" and "Changed since carried" once its text differs from the source.
- For a ticked clause with active obligations, the screen offers **"Move its obligations to the new clause"**. It is ticked by default when the new version is already in effect (current or expired) and unticked when it takes effect later (upcoming). Moving re-points those obligations' source document and clause, audited as `obligation.updated` by that user; deadlines and history stay.
- A superseded version whose clauses still carry active obligations shows a warning with the count.
- Carry-over is only offered within a version history. Standalone documents and "amends" links do not carry clauses (decided 8 December 2026; amendments fit M2 change tracking).

**R8.1.7 Undo and archive.**

- The latest version can be removed from its family (to undo a wrong link). If one version is left, the family is dissolved and that document becomes standalone again.
- Archiving the latest version removes it from the family first. A version that has a later version cannot be archived until the later ones are removed, so the chain never has holes.

**R8.1.8 Audit.** Every link, unlink, family rename and relation change writes an audit event in the same transaction: `document_family.created`, `document_family.updated`, `document_family.archived`, `source_document.version_linked`, `source_document.version_unlinked`, `document_relation.created`, `document_relation.archived`, `clause.carried_forward` (one per copied clause) and `obligation.updated` for moved obligations.

**R8.1.9 Permissions and tenancy.** Viewing follows `obligation.read`; linking, unlinking and renaming follow `obligation.write`, like other document changes. New tables have `tenant_id`, forced RLS and same-tenant foreign keys, so a document can never link to another company's document.

## Requirement R8.2: renewal obligations

Asked by Julius on 9 December 2026: a document with an expiry date (an agreement, a license) must not be forgotten. Renewal is tracked as an obligation so it gets a PIC, a deadline, the dashboards and (from S3) reminders and escalation.

**R8.2.1 Renewal decision.** A document with an expiry date has a renewal section with three choices: *Track renewal*, *Renewal not required* (with a short reason, for example a one-off agreement that simply ends) or, for other document types, *Not decided yet*. Contracts and licenses with an expiry date must choose *Track renewal* or *Renewal not required*; the upload is refused until they do (the uploaded file is discarded, as for other refusals).

**R8.2.2 Renewal obligation.** *Track renewal* asks for the renewal PIC (named by the uploader; never guessed), optional backup PIC and department, risk rating, lead time in days (0 to 3,650) and the weekend and public holiday rule. Saving creates one one-off obligation (origin `document_renewal`, linked to the document, title "Renew: {document title}") due on the expiry date minus the lead time. It is activated straight away when complete; otherwise it stays a draft and the document page says so (for example when the company has not chosen its cuti bersama treatment). A document has at most one live renewal obligation.

**R8.2.3 Defaults.** An admin can set, per document type, a default lead time and weekend rule in Settings → Renewals. They only prefill the form and can be changed per document. There is no built-in default (we do not invent an SLA).

**R8.2.4 Keeping it in step.**

- Changing the expiry date moves the due date; removing it retires the obligation.
- Changing the decision to *Renewal not required* (or *Not decided yet*) retires the obligation; changing back creates a new one.
- Uploading the next version (R8.1) completes the previous version's open renewal deadline with the new version as evidence and retires its obligation. The new version gets its own renewal decision; the form is prefilled from the previous version's PIC, backup, department, lead time, rule and risk.
- Archiving the document retires its renewal obligation.

**R8.2.5 Gaps on the dashboard.** The company dashboard lists expiring documents nobody owns the renewal of: newest versions of contracts and licenses with an expiry date and no decision (for example an expiry date added later by editing), and tracked renewals with no live obligation.

**R8.2.6 Audit and permissions.** Saving the decision writes `source_document.renewal_updated`; the obligation writes its usual `obligation.*` and `occurrence.*` events (retirements carry a reason such as `renewed`, `renewal_not_required`, `expiry_removed` or `document_archived`); defaults write `renewal_default.set`. Saving a decision follows `obligation.write`; defaults follow `tenant.manage`. `renewal_default` has `tenant_id` and forced RLS.

## Requirement R8.3: attachments

Asked by Julius on 9 December 2026: a deed always comes with its AHU legalization from the Ministry of Law, and other documents have attachments too, such as a regulation's report template. Decided the same day: one attachments feature for every document type, with the AHU as an attachment of the deed (not a separate document).

**R8.3.1 Attachment or related document.** An attachment belongs to one document and shares its life (a lampiran, a schedule or annex, a report template, a deed's AHU approval or notification receipt). A document with its own lifecycle (an amendment, a supplementary agreement) stays a related document (R8.1.5).

**R8.3.2 Attachment types.** An admin keeps the company's attachment types in Settings → Attachment types. Each type can be marked as expected for some document types, for example "Legalization (AHU)" for deeds. A one-click starter set adds Lampiran / annex, Report template and Legalization (AHU) expected for deeds. Archiving a type keeps existing attachments; it can no longer be chosen and is no longer expected.

**R8.3.3 Attachments.** Each attachment has a file, a type, and an optional title, reference number and date. Attachments are uploaded with the document in one step (the upload form starts with one row per expected type) or added later on the document page. All files go through the same checks as documents (type, extension, size, magic bytes); if any attachment is refused, nothing is saved and every uploaded file is discarded. Attachments are archived, never deleted. A new version of a document has its own attachments.

**R8.3.4 Missing expected attachments.** A document without an active attachment of each type expected for its document type shows a notice on its page. The company dashboard lists the newest versions of such documents, one row per missing type.

**R8.3.5 Obligations.** An obligation can point to an attachment of its source document, for example "submit using the template in Lampiran II". Choosing an attachment implies its document; an attachment of another document is refused (also by a foreign key). The obligation page links to the file.

**R8.3.6 Audit and permissions.** `document_attachment.added`, `document_attachment.archived`, `attachment_type.created`, `attachment_type.updated` and `attachment_type.archived` are audited in the same transaction. Viewing and downloading follow `obligation.read`, adding and archiving attachments `obligation.write`, and attachment types `tenant.manage`. Both new tables have `tenant_id`, forced RLS and same-tenant foreign keys.

## Requirement R8.4: document numbers

Asked by Julius on 9 December 2026, so people can refer to a document from other systems: every document gets a per-company running number shown as `DOC-0001`, like obligations (`OBL-0001`). The number is an integer; the four digits are display padding only, so `DOC-9999` is followed by `DOC-10000`.

- Assigned at upload in the same transaction, one writer at a time per company (no gaps, never reused, archived documents keep theirs). A new version is a new document and gets its own number.
- Existing documents were numbered in upload order by migration 0012.
- Shown on the document list and page and next to the source document on an obligation. Searching the document list for `DOC-0012`, `doc 12` or `DOC12` finds that document.

## Screens

- **Upload.** After saving a new version whose previous version has clauses, the user lands on the carry-over screen. A "Version history" choice: *New document* (default; includes the first version of a document that will be renewed) or *New version of an existing document* with a picker of documents that can take a new version (standalone or latest in their family). New fields: expiry date. "Upload new version" on a document page opens the upload with the previous version chosen and its type, issuer and title filled in.
- **Document page** (layout agreed with Julius 2026-12-09). Top to bottom:
  - *Header*: document number, status badge (when it tells the reader something), "Version N of M", title, a one-line summary (type · issuer · effective · expires), and the actions: Download, "Upload new version" (latest or standalone only), and a "⋯" menu holding Archive.
  - *Needs attention*: one box gathering everything that needs someone (missing expected attachments, a missing or draft renewal, obligations still on superseded versions), each with the link that fixes it. Hidden when there is nothing.
  - *Section tabs* that stay at the top while scrolling: Document · Versions & related (count) · Clauses (count).
  - Main column:
    - *Document*: the key facts; "Edit details" opens the edit form under them; then the document's *Attachments* (list with download and archive, missing expected types as highlighted rows, "Add attachment").
    - *Versions & related documents*: one section. Version history first (family title, renamable, every version with number, dates and status, the open one highlighted; on the latest version "Bring clauses" and "Remove from version history"; for a standalone document a one-line note and "Link to an earlier version"). Then related documents in both directions, with add and remove.
    - *Clauses* (count), with search, actions and the add form, as before.
  - Side column: *Renewal* card (newest version only) and *File* card (file name, size, upload time, fingerprint folded away).
- **Bring clauses forward** (new screen, `/documents/{id}/carry`): source version picker, the clause list with checkboxes (all ticked), the obligation count and "Move its obligations" per clause, Select all / Select none, and "Bring N clauses into vM".
- **Renewal (R8.2).** On upload, a renewal section appears once an expiry date is entered. On the document page (newest version only), a *Renewal* card in the side column shows who renews it and when, links to the obligation, warns when it is still a draft, and lets the decision be changed.
- **Settings → Renewals.** Lead time and weekend rule per document type.
- **Home dashboard.** "Expiring documents with no renewal owner".
- **Attachments (R8.3).** An *Attachments* section on the upload form, and inside the *Document* section of the document page. Settings → Attachment types. Home dashboard: "Documents missing expected attachments". The obligation form gains an *Attachment* choice for the chosen document.
- **Document list.** A version and status column, an expiry column, and a "Latest versions only" filter that hides superseded versions.

## Data model

| Table / column | Notes |
| --- | --- |
| `document_family` | `tenant_id`, `title`, `created_at`, `created_by`, `archived_at`. RLS forced |
| `source_document.number` | Per-company running number (DOC-0001), unique per tenant. R8.4 |
| `source_document.family_id` | Null for standalone documents |
| `source_document.version_no` | Set exactly when `family_id` is set; unique per family |
| `source_document.supersedes_id` | The previous version; same tenant; unique, so each version has at most one successor |
| `source_document.expires_on` | Optional; not before `effective_on` |
| `document_relation` | `tenant_id`, `document_id`, `related_document_id`, `kind` (amends, supplements, relates_to), `created_at`, `created_by`, `archived_at`. One active link per pair and type; never to itself. RLS forced |
| `clause.carried_from_clause_id` | The clause it was copied from; same tenant; at most one active copy of a source clause per document |
| `source_document.renewal_plan` | `renew`, `not_renewed` or null (not decided). R8.2 |
| `source_document.renewal_lead_days`, `no_renewal_reason` | Lead days only when tracked (0 to 3,650); a reason is required for `not_renewed` |
| `obligation.renewal_document_id` | The document this obligation renews; at most one live (not retired, not archived) per document; same tenant. Origin `document_renewal` |
| `renewal_default` | `tenant_id`, `document_kind` (unique per tenant), `lead_days`, `business_day_rule`. RLS forced |
| `attachment_type` | `tenant_id`, `name` (unique per tenant while active, ignoring case), `expected_for` (document types), `archived_at`. RLS forced. R8.3 |
| `document_attachment` | `tenant_id`, `document_id`, `attachment_type_id`, optional `title`, `reference`, `issued_on`, file columns as on `source_document` (`storage_key` unique), `archived_at`. RLS forced |
| `obligation.source_attachment_id` | Optional; must be an attachment of `source_document_id` (composite foreign key) |
| `source_document_kind` | Gains `deed` (deeds of establishment and amendment, notarial deeds) |

## Out of scope here

- Reminder schedules and notifications (S3, S4.1); renewal obligations get them like any other obligation.
- Comparing two versions' text or clauses (M3 comparison, later phase).
- Branching histories (two parallel successors). A split is modeled as a new family with a "relates to" link.
