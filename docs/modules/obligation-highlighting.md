# Obligation highlighting (S7.3)

Decision record: ADR 0034. Uses clauses from `clause-reading.md` and the AI gateway (`ai-gateway.md`).

## User journey

1. On a document with clauses, people with `ai.review` see **Highlight obligations with AI** in the Clauses section.
2. `/documents/[id]/highlight` shows how many clauses the document has and a **Highlight obligations** button (only when the company switched on *Obligation highlighting* in Settings → AI features).
3. After reading, each clause that creates a duty is shown with the creating words highlighted, and one card per proposed obligation: title, summary, applies to, how often (or "when triggered"), the deadline wording and the evidence.
4. **Review and create obligation** opens the obligation form pre-filled, with the source clause shown above it. The person completes and edits it (PIC, risk, first due date, weekend rule) and saves a draft.
5. **Reject** (with an optional reason) removes the proposal from the list.
6. **Read again** replaces proposals nobody has decided on.

## Rules

- Nothing becomes an obligation without a person saving it. Saved obligations have origin `ai_confirmed` and link to the source clause.
- The model never sets dates; it only quotes the deadline wording.
- Duties of the regulator, definitions and commencement clauses are not proposed.

## Audit events

- `source_document.ai_obligations_proposed` (call ids, clauses read, proposals, failed batches)
- `obligation.created` with `origin: ai_confirmed`, `aiSuggestionId`, `aiCallId`
- `ai_suggestion.accepted` (obligation id, edited fields) / `ai_suggestion.rejected` (reason)
