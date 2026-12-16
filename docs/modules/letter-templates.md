# Company letter templates (S8.1)

Decision record: ADR 0037.

## What it does

Admins set up how outgoing letters look, per legal entity and per letter language (Indonesian, English), in **Settings → Letter templates**:

| Field | Required | Notes |
| --- | --- | --- |
| Letterhead name | yes | Defaults to the legal entity's name |
| Letterhead lines | no | Address, phone, website; one per line |
| Place of signing | yes | Printed as "Jakarta, 16 Desember 2026" |
| Letter number format | yes | Must contain `{seq}`; see tokens below |
| Default signatory name / title | no | Shown as `[Nama]` / `[Jabatan]` placeholders when empty |
| Closing | no | Defaults to "Hormat kami," or "Yours faithfully," |
| Logo | no | PNG or JPEG up to 300 KB, uploaded after the template is saved (S8.2) |

Number tokens: `{seq}`, `{seq:N}` (pad to N digits, 1–6), `{year}`, `{yy}`, `{month}`, `{month_roman}`.

The page previews each saved template with today's date, sequence 1 and placeholder subject, addressee and body.

## Code

- `packages/core/src/letters.ts`: `numberFormatProblem`, `formatLetterNumber`, `formatLetterDate`, `romanMonth`, `LETTER_WORDS`, `buildLetter`.
- `packages/db/src/schema/letters.ts`, migration `0027_letter_templates.sql`.
- `apps/web/src/lib/letters/templates.ts`: `saveLetterTemplate`, `listLetterTemplates`, `getLetterTemplate`.
- `apps/web/src/app/(app)/settings/letter-templates/`.

## Rules

- Only `tenant.manage` can edit. Every create and update is audited.
- No AI is involved. S8.2 will use `getLetterTemplate` + `buildLetter` and put only the AI-drafted, person-edited body inside.
- Placeholders are always visible in square brackets; nothing is guessed.

## Used by

- Response letters (S8.2, `response-letters.md`): numbering, DOCX/PDF export.
