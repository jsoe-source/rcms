# ADR 0034: Obligation highlighting from clauses

- Status: accepted (16 December 2026). S7.3 of the plan.
- Decided by: Julius Soesantio asked for an AI reader that highlights the clauses that create obligations (14 December 2026) and started S7.3 on 16 December 2026.
- Builds on: ADR 0014, ADR 0032 (gateway, switches), ADR 0033 (clauses from text).
- Spec: `docs/modules/obligation-highlighting.md`.

## Decision

- **Clauses in, proposals out.** AI reads a document's active clauses (in batches of about 60,000 characters, three at a time) and returns, for each clause that creates a duty for the company: title, summary, who it applies to, frequency, the deadline as written, the evidence, and the exact words that create the duty. Each clause is sent with a key (C1, C2, …) so answers map back to clauses; keys the model invents or that belong to another batch are ignored.
- **Context, not personal data.** The prompt carries the company's sectors and regulators from its legal entities, so duties of other kinds of companies and powers of the regulator can be left out. Names of members and staff are masked.
- **Highlighting is the document's words.** The page highlights the quoted words only where they are found in the clause text (ignoring spacing and case). A quote the model reworded is not highlighted, and the page says so.
- **Dates stay as wording.** The model never sets a due date. The deadline wording goes into the description; the person sets the first due date and weekend rule, and the deadline engine (ADR 0007) does the rest.
- **Accepting goes through the normal form.** *Review and create obligation* opens the obligation form pre-filled (title, description with "applies to" and deadline wording, document, clause, frequency, evidence). Saving creates a draft with origin `ai_confirmed` and marks the suggestion accepted in the same transaction, recording which proposed fields were edited. The obligation must stay on the proposal's clause. Rejecting takes an optional reason. Both need `ai.review` and are audited.
- **Re-reading replaces undecided proposals.** Accepted and rejected ones stay as history.

## Consequences

- S7.4 (eval) can score these proposals against a labeled set using the same template, measuring clause-level precision and recall.
- If AI or `obligation_extraction` is off, nothing is sent and the page says how to turn it on.
