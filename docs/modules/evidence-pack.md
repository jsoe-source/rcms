# Evidence pack (M8, S6.3)

Decisions: ADR 0043. Related: audit trail (`audit-trail.md`), reports (`reports.md`), evidence and approval (`evidence-approval.md`), response letters (`response-letters.md`).

## Who

`report.export`: admin, compliance and auditor. Open it from **Reports → Evidence pack** (`/reports/evidence-pack`).

## What the person does

1. Pick **Due from** and **Due to** (at most 366 days; the default is the last 90 days in Jakarta time) and optionally a department, then **Preview**.
2. The page shows how many deadlines, evidence files (and their size), final letters and AI decisions the pack holds, and the first 20 deadlines.
3. **Download ZIP**. Each download is recorded in the audit trail as `evidence_pack.exported`.

## What the ZIP holds

| Path | Content |
| --- | --- |
| `index.pdf` | 1. Deadlines with status, PIC and approval history (started, submitted, returned, approved, not applicable: who, when, note). 2. Source document and clause of each obligation, with its origin (for example "AI suggestion, confirmed by a person"). 3. AI suggestions a person accepted or rejected: kind, decision, who, when. 4. Final letters. 5. Evidence files with size, who added them and SHA-256. |
| `manifest.csv` | One row per file in the ZIP: path, obligation, due date, size, SHA-256, added by, added at, note. |
| `evidence/<OBL-0001_YYYY-MM-DD>/<file>` | Evidence files as uploaded. Same names in one folder become `name (2).ext`. |
| `letters/<letter number>.pdf` | Final cover notes for deadlines in the pack and final response letters for their regulatory events. Never drafts. |

## Rules

- Deadlines are chosen by due date (nominal date when undated). Cancelled deadlines are left out.
- Pending AI suggestions, draft letters and archived evidence files are left out.
- A file whose stored bytes are missing or no longer match the SHA-256 recorded at upload is not shipped; it is listed as "File missing or changed".
- Limits: 1,000 deadlines and 250 MB of evidence per pack. Over a limit, choose a shorter period or one department.
- The ZIP is generated on request and streamed; it is not stored.

## Not yet

- Source documents themselves (only the clause text is quoted).
- Packs larger than the limits (would need a background job writing to Storage).
- A single-obligation pack.
