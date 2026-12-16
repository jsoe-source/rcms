# ADR 0035: Scoring obligation extraction against a labeled set

- Status: accepted (16 December 2026). S7.4 of the plan.
- Decided by: Julius Soesantio started S7.4 on 16 December 2026.
- Builds on: ADR 0032 (gateway), ADR 0034 (obligation highlighting).
- Spec: `docs/modules/ai-evals.md`.

## Decision

- **Same prompt, no company data.** The eval sends the exact `obligation_extraction` template the app uses, through the same masking, schema validation and unmasking (`completeTemplate`, now shared by `runAi`). It skips company settings, the spending cap and the call log, because it runs from a developer's shell with the developer's own key and stores nothing.
- **Labels are per clause.** A labeled case is a JSON file of clauses, each with the obligations a person expects (frequency and a key phrase from the text). An empty list means the clause creates no duty. This matches what the app does with an answer: one proposal card per obligation, attached to a clause.
- **Scoring is plain code, never a model.** Clause-level precision, recall and F1 (does the clause create a duty?), obligation-level by count per clause, frequency accuracy on matched obligations, the share of quotes found word for word in the clause, and the share of key phrases inside a quote. Titles and summaries are not scored automatically; a person reads them.
- **A failed call counts as missed.** That is what a user would see.
- **Runs by hand, not in CI.** Each run calls a paid model. The command can fail below a minimum score (`--min-recall`, `--min-precision`) for when it is run before changing a prompt or model.
- **The printed report holds clause references, never clause text**, so it can be pasted into a PR when the labeled set holds real documents.
- **Synthetic until real labels arrive.** The starting set is made-up text marked `"synthetic": true`, and the report says so. Real documents from the design partner, with personal data removed, are needed before the numbers mean anything.

## Consequences

- A prompt or model change (a new template version) should come with an eval run on the same set, reported in the PR.
- The same runner shape can score S7.5 (letter reader) and S8 drafts later with their own labels.
