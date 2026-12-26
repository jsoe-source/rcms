# ADR 0043: Evidence pack as a streamed ZIP with a PDF index

- Status: accepted (26 December 2026). S6.3 of the plan.
- Decided by: Julius Soesantio said "ok do next" for S6.3 on 26 December 2026.
- Builds on: ADR 0022 (evidence and approval), ADR 0034 (AI obligation highlighting), ADR 0038 (final letters only), ADR 0039 (submission packs), ADR 0042 (PDF table renderer).
- Spec: `docs/modules/evidence-pack.md`.

## Decision

- **One page, `/reports/evidence-pack`, for `report.export`** (admin, compliance, auditor). The person picks a due-date period (at most 366 days, default the last 90) and optionally a department, sees what the pack holds, and downloads one ZIP.
- **A deadline belongs to the period by its due date**, or its nominal date when it has none. Cancelled deadlines are left out; open, overdue and waived ones stay in, with their status, so a gap is visible rather than hidden.
- **ZIP contents.** `index.pdf` (deadlines with approval history, source clauses, AI suggestions decided by a person, final letters, evidence files), `manifest.csv` (every file with path, SHA-256, size, who added it and when), `evidence/<OBL-0001_due-date>/<file>` and `letters/<letter number>.pdf`.
- **Only what a person decided.** AI suggestions that are still pending are left out. Letters are included only once marked final (ADR 0038); drafts never appear. Archived evidence files are left out; the files listed at submission and approval stay in the audit trail.
- **Files are checked before they ship.** Each evidence file is read from storage and its SHA-256 compared with the hash recorded at upload. A file that is missing or changed is not put in the ZIP and is listed as "missing or changed" in the index and manifest, and counted in the audit record.
- **Streamed, not stored.** The ZIP is streamed from the route. Vercel's 4.5 MB limit applies only to buffered responses, so ADR 0039's concern does not apply, and no Storage bucket change (file types, 50 MB file limit) is needed. The pack has its own limits so one run stays inside the 300-second function duration: at most 1,000 deadlines and 250 MB of evidence. Over a limit, the page asks for a shorter period or one department.
- **Every download is audited** as `evidence_pack.exported` (period, department filter, counts, bytes, missing files) before the stream starts. File contents and names are not copied into the audit event.
- **Deterministic.** Gathering, naming and checks are plain code (`@rcms/core` evidence-pack rules, `apps/web/src/lib/evidence-pack`). No model is called (CLAUDE.md rule 2).

## Consequences

- The PDF renderer gains `renderTablesPdf` (several headed tables); `renderReportPdf` now calls it.
- `jszip` is now a dependency of `apps/web`.
- Source documents themselves are not copied into the pack; the index quotes the clause (up to 1,200 characters) and names the document. Adding the documents is a later option if auditors ask.
- A pack bigger than the limits needs a background job that writes the ZIP to Storage. Not built until a real company hits the limits.
