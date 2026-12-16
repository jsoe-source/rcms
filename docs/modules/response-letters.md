# Response letters (S8.2)

Decision record: ADR 0038. Templates: `letter-templates.md`.

## Flow

1. On a query, examination or letter received, **Response letters → Draft a response letter** (choose Indonesian or English). Needs a letter template for the event's legal entity and language.
2. The letter opens with the subject ("Tanggapan atas Surat Nomor …"), the regulator as addressee and an opening paragraph filled in; unknown parts are `[placeholders]`.
3. Optional, when AI and *letter drafting* are on (Settings → AI features): **Draft the body with AI**. Choose the regulator's letter file to read (or none) and type the points the letter must make. The draft shows each paragraph with its sources and the open questions. **Insert into letter** replaces the body; **Discard** keeps it.
4. Edit any field and **Save letter**. The preview highlights placeholders.
5. **Download Word / PDF** at any time; drafts are marked as drafts.
6. **Mark as final and number it** when no placeholders remain. The letter gets the next number for the entity and year (for example `001/COMP/XII/2026`) and today's date, and is locked.
7. Send the signed letter yourself, then **Log the sent letter**: a `letter_out` follow-up event pre-filled with the number, date and subject.

## Permissions

- View and download: `obligation.read`.
- Create, edit, finalize, archive: `obligation.write`.
- AI body draft, insert, discard: `ai.review` and `obligation.write`.

## Sources the AI may cite

| Id | Source |
| --- | --- |
| L | The chosen regulator letter file (text read on demand, not stored) |
| A1… | Asks from the reviewed letter summary (S7.5) |
| P | The person's points |
| E1… | Other files on the event, then evidence on the event's response obligation (names and descriptions only) |
| O1… | The event's response obligation |

## Code

- `packages/core/src/letters.ts`: `bodyParagraphs`, `findPlaceholders`, `finalizeProblems`.
- `packages/ai/src/prompts.ts`: `letterBody`.
- `packages/db/src/schema/letters.ts`, migration `0028_outgoing_letters.sql`.
- `apps/web/src/lib/letters/outgoing.ts`, `export.ts`.
- `apps/web/src/app/(app)/letters/`.
