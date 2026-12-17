# ADR 0040: Drafter eval

- Status: accepted (17 December 2026). S8.4 of the plan.
- Decided by: Julius Soesantio approved S8.4 on 17 December 2026.
- Builds on: ADR 0035 (AI evals), ADR 0038 (response letters), ADR 0039 (submission packs).
- Spec: `docs/modules/ai-evals.md`.

## Decision

- **Same runner, two more sets.** `pnpm --filter @rcms/ai eval --eval letter-body` and `--eval required-items` run the real `letter_body` and `required_items` prompts (through `completeTemplate`, so masking and output validation are as in the app) over labeled cases in `packages/ai/evals/letter-body/` and `packages/ai/evals/required-items/`. Manual and paid, never in CI, like S7.4.
- **Rules in code, not a model judge.** A letter draft is scored on what can be checked exactly:
  - every citation names a source that was given;
  - every ask (or the ids the label lists) is cited by a paragraph;
  - no number or date appears that the input does not contain (a date written out may match its ISO form);
  - no paragraph with figures lacks a source;
  - when the label says the sources leave a gap, there is a `[placeholder]` and an open question, and none otherwise;
  - suggested attachments match the label;
  - no forbidden wording (such as an admission or a promise the points do not make);
  - the body does not repeat the salutation or closing that code adds.
  Required items are matched to labeled items by keywords (precision and recall), quotes must be found in the clause, and forbidden items (not required, or already listed) count against.
  A case passes when it meets every rule. Tone and wording are not scored; a person reads a sample.
- **Synthetic until real cases exist.** The sets in the repo are marked `"synthetic": true` and the report says so. Real cases from the design partner, with personal data removed, replace them before the numbers are relied on.
- **No letter text in reports.** Reports name cases, ids, counts and the numbers flagged, never letter or clause text.

## Consequences

- Prompt changes to `letter_body` or `required_items` bump the version and come with a before/after report in the PR.
- A model or provider can be compared for a company on the same cases before it is switched on.
