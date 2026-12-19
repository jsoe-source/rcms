# Overdue and upcoming reports (M8, S6.2)

Decision record: ADR 0042. Built on the deadline list and dashboard rules (ADR 0010, `apps/web/src/lib/dashboard/service.ts`).

## Screen

**Reports** (`/reports`, main navigation, `report.export`: admin, compliance and auditor):

- **Report:** *Overdue* (open or in-progress deadlines whose due date is before today) or *Upcoming* (outstanding deadlines due from today to the end of a 7, 30 or 90-day window, including ones awaiting approval).
- **Filters:** department (or no department), PIC and risk.
- A summary line: as-of date, the due-date range and the number of deadlines.
- **By department:** deadlines and high or critical ones per department, largest first, "No department" last.
- **List**, earliest due first: due date, days late or days left, obligation (linked), department, PIC, risk and status. Up to 500 rows on screen.
- **Download CSV** and **Download PDF** use the same report and filters and hold up to 5,000 deadlines.

## Exports

- **CSV:** UTF-8 with a byte-order mark (opens in Excel), CRLF line ends, ISO dates and a signed day count (negative = late). Cells that a spreadsheet would run as a formula (starting with `=`, `+`, `-`, `@`) are prefixed with `'`.
- **PDF:** A4 landscape. The header names the company and report, the as-of date and range, the filters, and who generated it and when (WIB). The table header repeats on every page and pages are numbered. Labels follow the user's language.
- File names: `overdue-2026-12-19.csv`, `upcoming-30d-2026-12-19.pdf`.

## Audit

- `report.exported` on the tenant, with the report, window, filters, format, row count and whether it was cut. The file itself is not kept, and no row data goes into the audit event.

## Not yet

- Scheduled reports by email.
- Report on closed deadlines (use the deadline list's *Completed or not applicable* view).
