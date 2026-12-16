# ADR 0038: Response letter drafts

- Status: accepted (16 December 2026). S8.2 of the plan.
- Decided by: Julius Soesantio approved S8.2 on 16 December 2026.
- Builds on: ADR 0027/0028 (regulatory events), ADR 0032 (AI gateway), ADR 0036 (letter reader), ADR 0037 (letter templates).
- Spec: `docs/modules/response-letters.md`.

## Decision

- **A letter is a record a person owns.** Table `outgoing_letter` holds one letter answering a regulatory event (query, examination or letter received): language, subject, addressee, attachment line, body, cc and an optional signatory override. A person starts it from the event, edits every field, and can archive a draft. It works with AI switched off.
- **Code fills the frame; AI may only propose the body.** The letterhead, number, date, salutation, closing and signatory come from the legal entity's template (ADR 0037). The `letter_body` prompt returns body paragraphs only, each with the ids of the sources it relies on (L the regulator's letter, A1… asks from the reviewed letter summary, P the person's points, E1… files on the event and evidence of its response obligation, O1… that obligation). Citations to ids that were not given are dropped by code. Anything the sources do not say is a `[placeholder]` and an open question. The answer is an `ai_suggestion` of kind `letter_body`; it changes nothing until a person inserts it (which replaces the body) or discards it. Inputs are masked and the letter and points are delimited as untrusted data.
- **Final means numbered and locked.** *Mark as final* refuses while the body is empty or any `[placeholder]` remains, then takes the next number from `letter_number_counter` (per legal entity and calendar year, incremented in one `INSERT … ON CONFLICT DO UPDATE`, so two people never get the same number), formats it with the template's number format, dates the letter today (Jakarta), and locks it. Drafts are never numbered, so cancelled drafts leave no gaps. A unique index on the number catches a format without `{year}` repeating across years.
- **Export, never send.** DOCX (for signing in Word) and PDF are rendered on request from the same layout as the preview; drafts carry a "DRAFT — NOT FINAL" mark. RCMS does not email or upload letters anywhere. After sending, a person logs the sent letter as a child `letter_out` event, pre-filled with the number, date and subject, and attaches the signed copy.
- **Logo in the template row.** A letterhead logo (PNG or JPEG, at most 300 KB, type checked by its bytes) is stored as `bytea` on `letter_template`, so export needs no storage round trip and no bucket change.
- **Audit without text.** Create, update (changed field names and body length), AI draft (counts and ids), insert, discard, finalize (number, date, sequence) and logo changes are audited. Letter text never goes into the audit log.

## Consequences

- The evidence pack (S6.3) can list final letters and the child `letter_out` events, never drafts.
- The drafter eval (S8.4) can score `letter_body` answers with the S7.4 runner.
