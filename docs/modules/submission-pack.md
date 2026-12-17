# Submission packs (S8.3)

Decision record: ADR 0039. Builds on deadlines and evidence (`evidence-approval.md`), letter templates (`letter-templates.md`) and response letters (`response-letters.md`).

## User journey

1. On an obligation, **Required items for each submission** lists what every submission must include. A person with `obligation.write` adds items by typing them, or removes them.
2. When the company has switched on AI submission packs (Settings → AI features), a person with `ai.review` can press **Suggest items**. AI reads the source clause and the evidence description and proposes items, each with the quoted words it relies on; a quote not found in the clause is flagged. The person unticks or rewords suggestions, then **Add ticked items**, or **Discard suggestion**.
3. Each deadline row on the obligation links to its **Submission pack** with progress ("2 of 3 ready").
4. On the pack page (`/deadlines/[occurrenceId]/pack`) the PIC marks each item ready, optionally choosing the evidence file that covers it and adding a note. **Not ready** unticks it. Once the deadline is submitted or closed, the checklist is locked.
5. **Start cover note** creates a letter in the chosen language from the legal entity's letter template, already listing the required items. It opens on the usual letter page: edit, optionally draft the body with AI, mark as final, export PDF or Word. After sending, the person uploads the signed copy as evidence and submits the deadline.

## Rules

- The checklist is guidance; it does not block Submit (the ADR 0022 gate still applies).
- Only evidence files of the same deadline can be linked to an item.
- A PIC-role user ticks only on obligations where they are PIC or backup PIC.
- Removing a required item does not change ticks already recorded for past deadlines.
- Nothing is sent by RCMS.

## Data

- `required_item`: tenant, obligation, label (1–300), position, AI suggestion (if accepted from one), created/archived by and at. RLS per tenant.
- `submission_check`: tenant, deadline, required item, evidence file (optional), note (≤500), checked/archived by and at. One live row per item and deadline. RLS per tenant.
- `outgoing_letter.occurrence_id`: a cover note's deadline (exactly one of event or deadline).
- `ai_suggestion` kind `required_items`, with `obligation_id`; payload `{answer: {items: [{label, quote}]}, quoteFound: [...]}`.

## Audit events

- `required_item.created` / `required_item.archived`
- `obligation.ai_items_suggested` (call id, counts) / `obligation.ai_items_accepted` (added, reworded) / `obligation.ai_items_rejected`
- `submission_check.checked` / `submission_check.unchecked` on the deadline (item, evidence file, note)
- `outgoing_letter.created` with `occurrenceId`, then the ADR 0038 letter events

## Not yet

- Blocking Submit until every item is ready (could be a company setting).
- A single download of all files (see S6.3 evidence pack).
