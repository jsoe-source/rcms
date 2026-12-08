# ADR 0011: Importing obligations from a spreadsheet

- Status: accepted (8 December 2026, task S2.6)

## Decision

- **CSV only, read by our own small parser in `@rcms/core`.** No spreadsheet library and no `.xlsx` for now. People save from Excel as "CSV UTF-8". Comma and semicolon separators are both detected, because Excel in Indonesian locales saves with ";". A file may have at most 1,000 rows and 1 MB.
- **Columns are matched by header name, loosely.** Case, spaces and punctuation are ignored, and English and Indonesian names are accepted (judul, frekuensi, jatuh tempo, risiko…). Only title, frequency and risk are required columns. Unknown columns are listed as ignored. Cell values also accept Indonesian words (bulanan, triwulanan, tinggi, berikutnya…).
- **Dates are ISO or day-first, never month-first.** 03/04/2027 is always 3 April, as Indonesians write it. Impossible dates are errors. Nothing is guessed.
- **Names and emails must match existing records.** Legal entities and departments are matched by their exact name (ignoring case and extra spaces), and PICs by the email of an existing member. The import never creates entities, departments or users. A department name that two entities share needs the entity column. When the company has one entity, the entity column can stay empty.
- **Preview first, then import.** The preview saves nothing. It lists every row with its errors, its warnings (duplicate title, stays a draft, one-off date already passed) and the next due date. That date comes from the same deadline engine that will create the deadlines (ADR 0007). On import, the server checks the file again inside the transaction rather than trusting the preview.
- **Valid rows are imported and rows with errors are skipped,** in one transaction, numbered in file order. Each new obligation gets an `obligation.created` audit event with `origin: "import"` and its line number in the file. Duplicate titles are warnings, not errors, because two obligations can share a name.
- **Activation is optional and on by default.** Complete rows become active and get their deadlines right away (`obligation.activated` and `occurrence.created` events, as when activating by hand). Rows missing a PIC, a date, a rule, or the company's cuti bersama choice come in as drafts. Past deadlines are not backfilled (ADR 0008).
- Server actions accept up to 2 MB, so a 1 MB file fits.
