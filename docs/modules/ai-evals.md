# AI evals (S7.4)

How well does the AI reader find obligations? `pnpm --filter @rcms/ai eval` runs the real obligation-extraction prompt over a labeled set and prints scores. Decision record: ADR 0035.

## Running it

```bash
# Anthropic (key in .env.local or the shell)
ANTHROPIC_API_KEY=... pnpm --filter @rcms/ai eval --model claude-opus-5-5

# A self-hosted model behind an OpenAI-compatible endpoint
AI_OPENAI_COMPAT_BASE_URL=http://host:8000/v1 pnpm --filter @rcms/ai eval --provider openai_compatible --model <model id>
```

Options: `--case <id>` (repeatable) runs some cases only; `--set <folder>` uses another folder; `--out report.json` writes the full report; `--min-recall 0.8` / `--min-precision 0.8` exit with an error below that clause-level score.

Each case is one model call. With the sample set that is three short calls.

## What the numbers mean

| Score | Question it answers |
| --- | --- |
| Clause precision | Of the clauses AI marked, how many really create a duty for the company? |
| Clause recall | Of the clauses that create a duty, how many did AI mark? |
| Obligation precision / recall | Same, counting obligations per clause (a clause with a duty and a prohibition has two) |
| Frequency right | For matched obligations, did AI pick the labeled frequency (or none)? |
| Quotes found | Can the page highlight the quote, because it is word for word in the clause? |
| Key phrase in quote | Does the quote hold the words the labeler said create the duty? |

"Clauses to look at" lists each clause where AI missed, added or miscounted obligations. Titles and summaries are not scored; read a few by hand.

## Labeling a document

Add a JSON file to `packages/ai/evals/obligation-extraction/`:

```json
{
  "id": "short-kebab-id",
  "synthetic": false,
  "title": "Document title",
  "documentKind": "regulation",
  "company": { "sectors": ["multifinance"], "regulators": ["OJK"] },
  "clauses": [
    {
      "reference": "Pasal 2",
      "heading": null,
      "text": "Clause text exactly as RCMS split it",
      "note": "Optional: why this label",
      "expected": [{ "frequency": "monthly", "keyPhrase": "wajib menyampaikan" }]
    }
  ]
}
```

- `expected: []` means the clause creates no obligation for the company. Label those too: they are how precision is measured.
- `frequency` is `once`, `monthly`, `quarterly`, `semiannual`, `annual` or `null` (event-triggered or no fixed rhythm), as in the obligation form.
- `keyPhrase` must be words from the clause; loading fails otherwise.
- Remove personal data before committing (names, NIK, NPWP, phone, email, account numbers). Public regulations are fine as they are.
- Keep a case under 60,000 characters of clause text, the size the app sends in one call; split longer documents into several files.

The set in the repo now is synthetic sample text, written to cover the hard cases (definitions, regulator powers, duties of other parties or other kinds of companies, prohibitions, event-triggered duties). Its scores do not show quality on real documents.

## When to run it

Before and after changing the obligation-extraction prompt (bump its `version`), or when choosing a model or provider for a company. Paste the printed report into the PR.
