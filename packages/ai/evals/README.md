# AI evals

Labeled sets that measure how well the AI reader works, run with
`pnpm --filter @rcms/ai eval`. See `docs/modules/ai-evals.md`.

`obligation-extraction/` holds one JSON file per document. The files here now are
**synthetic samples** (`"synthetic": true`): made-up text written to exercise the
scorer and the tricky cases (definitions, regulator powers, duties of other
parties, prohibitions). Their scores say nothing about real documents. Add real
labeled documents from the design partner, with personal data removed, before
relying on the numbers.

`letter-body/` and `required-items/` (S8.4) hold labeled cases for the drafter
prompts, also synthetic for now. Run them with `--eval letter-body` or
`--eval required-items`.
