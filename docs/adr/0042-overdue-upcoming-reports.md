# ADR 0042: Overdue and upcoming reports with CSV and PDF export

- Status: accepted (19 December 2026). S6.2 of the plan.
- Decided by: Julius Soesantio said go for S6.2 on 19 December 2026.
- Builds on: ADR 0010 (dashboard buckets and the deadline list), ADR 0038 (PDF rendering with pdf-lib), ADR 0004 (audit trail).
- Spec: `docs/modules/reports.md`.

## Decision

- **Two reports on one page, `/reports`, for `report.export`.** *Overdue* uses the dashboard's overdue rule (open or in progress, due before today; submitted deadlines wait on a reviewer and are not overdue). *Upcoming* lists outstanding deadlines due from today to today + 7, 30 or 90 days. Both reuse `listDeadlines`, so the reports always agree with the dashboard and the deadline list.
- **Days late or left are computed in code** (`daysUntil` in `@rcms/core`), in Jakarta calendar days. No AI is involved (CLAUDE.md rule 2).
- **Exports are generated on request, not stored.** CSV is built by `toCsv` in core (BOM, CRLF, formula neutralization against CSV injection). PDF is drawn with pdf-lib, which is already used for letters. Standard fonts cover Indonesian text. Exports hold up to 5,000 rows; the screen shows 500.
- **Every export is audited** as `report.exported` with the filters and row count, so an auditor can see who took which data out. Row contents are not copied into the audit event.
- **The `Reports` navigation item is now live** (it was shown as "Soon").

## Consequences

- S6.3 (evidence pack) can reuse the PDF table renderer for its index.
- Scheduled email reports can be added later on top of `getReport` and the worker; they are not part of S6.2.
