# ADR 0037: Company letter templates

- Status: accepted (16 December 2026). S8.1 of the plan.
- Decided by: Julius Soesantio approved starting S8 on 16 December 2026.
- Builds on: ADR 0009 (company admin, legal entities), ADR 0032 (AI gateway and feature switches).
- Spec: `docs/modules/letter-templates.md`.

## Decision

- **One template per legal entity and language.** Table `letter_template` holds, for each legal entity, at most one Indonesian and one English template: letterhead name, letterhead lines, place of signing, letter number format, default signatory name and title, and an optional closing. RLS by `tenant_id`; the legal entity must be in the same company.
- **Code fills the frame, AI only the body.** `@rcms/core` `buildLetter` lays out the letter (letterhead, place and date, number, attachment, subject, addressee, salutation, body, closing, signatory, cc) from the template and the letter content. Dates use Indonesian or English month names. Missing pieces, such as an unnumbered letter or no signatory, show as `[placeholders]`, never invented values. In S8.2 the model drafts only body paragraphs; nothing else on the letter comes from AI.
- **Number format with tokens.** `{seq}` (or `{seq:N}`, zero-padded to N digits, 1 to 6) is required; `{year}`, `{yy}`, `{month}` and `{month_roman}` are optional. Example: `{seq:3}/COMP/{month_roman}/{year}` gives `007/COMP/XII/2026`. The format is checked on save. The sequence counter itself comes with S8.2, when a person numbers a final letter; drafts are never numbered.
- **Admin edits, every change audited.** Settings → Letter templates needs `tenant.manage`. Create and update write `letter_template.created` / `letter_template.updated` audit events with the changed fields. The page shows a preview of each saved template with sample placeholder content.
- **Logo later.** A letterhead logo arrives with DOCX/PDF export in S8.2.

## Consequences

- S8.2 refuses to draft a letter for an entity and language without a template, and links the admin here.
- Letter wording such as *Nomor*, *Perihal* and *Hormat kami,* lives in `@rcms/core` (it belongs to the letter, not the UI language), so an English-language UI still prints Indonesian letters correctly.
