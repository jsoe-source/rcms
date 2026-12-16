# ADR 0036: Regulator letter reader

- Status: accepted (16 December 2026). S7.5 of the plan.
- Decided by: Julius Soesantio reviewed a mock-up of the flow and said go on 16 December 2026.
- Builds on: ADR 0027 and 0028 (regulatory events, response deadlines), ADR 0032 (gateway), ADR 0033 (text extraction).
- Spec: `docs/modules/letter-reader.md`.

## Decision

- **A draft on the event.** AI reads one file attached to a regulatory event (PDF, Word or text) and drafts a summary, the letter's reference number and date, who it is from and to, each thing the regulator asks for with the exact words, and the response deadline as written. The draft is an `ai_suggestion` of kind `letter_summary` tied to the event; it changes nothing.
- **The model reads; RCMS counts.** For the deadline the model returns the quote plus a number, a unit (working or calendar days), what it counts from, or a fixed date. `countPeriod` in `@rcms/core` counts from the event date on the company calendar (weekends, national holidays, and cuti bersama per the company setting). Day 1 is the day after the letter. No holiday list for that year, or no cuti bersama setting for working days, means no proposed date and the page asks the person to enter it. The person always confirms the date.
- **Apply is one transaction.** *Apply to event* updates the event's description, reference number and response deadline through the same code as editing the event, so the S5.2 response obligation is created or moved as usual, and marks the draft accepted with the fields the person changed. All other event fields are kept. Both need `ai.review` and `obligation.write`; reading, applying and discarding are audited with ids and counts, never letter text.
- **Asks share the response obligation.** An event has one live response obligation. Asks that follow the letter's deadline are listed in the summary. An ask with its own deadline gets a *Create an obligation for this* link that opens the normal obligation form pre-filled (title, quote, deadline wording, PIC); the person sets the date and saves a manual draft obligation.
- **Letter text is not stored.** The file is read again from storage for the review page. Only the model's validated answer is kept in the draft.
- **Letters only.** The button shows on received letters, queries and examinations, not on letters the company sent or meetings. Scanned letters without a text layer wait for OCR (S7.2b).

## Consequences

- `updateEvent` now has an in-transaction form, `updateEventInTx`, for changes that must commit together with other records.
- A later eval can score letter drafts against labeled letters with the S7.4 runner.
