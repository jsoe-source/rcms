# AI evals (S7.4, S8.4)

How well does the AI reader find obligations, and how well does the drafter write? `pnpm --filter @rcms/ai eval` runs a real prompt over a labeled set and prints scores. Decision records: ADR 0035 (obligation extraction), ADR 0040 (letter bodies and required items).

## Running it

```bash
# Anthropic (key in .env.local or the shell)
ANTHROPIC_API_KEY=... pnpm --filter @rcms/ai eval --model claude-opus-5-5

# A self-hosted model behind an OpenAI-compatible endpoint
AI_OPENAI_COMPAT_BASE_URL=http://host:8000/v1 pnpm --filter @rcms/ai eval --provider openai_compatible --model <model id>
```

Options: `--eval obligations|letter-body|required-items` picks the prompt (default `obligations`); `--case <id>` (repeatable) runs some cases only; `--set <folder>` uses another folder; `--out report.json` writes the full report; `--min-recall 0.8` / `--min-precision 0.8` exit with an error below that clause-level score (obligations); `--min-pass 0.8` exits with an error when fewer cases pass every rule (drafter).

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

## Drafter evals (S8.4)

```bash
pnpm --filter @rcms/ai eval --eval letter-body --model claude-opus-5-5
pnpm --filter @rcms/ai eval --eval required-items --model claude-opus-5-5
```

### Letter bodies

| Rule | Question it answers |
| --- | --- |
| Citations to real sources | Does every citation name a source RCMS gave the model? |
| Asks answered (cited) | Is every ask of the regulator (or every id the label lists) cited by a paragraph? |
| No unsupported number | Does every number and date in the draft appear in the input? |
| Placeholders right | When the sources leave a gap, is there a [placeholder] and an open question; and none when nothing is missing? |
| Attachments | Are the suggested attachments the ones the label expects? |
| Forbidden wording, salutation | No admission or promise the label forbids; no "Dengan hormat" or "Hormat kami", which code adds |

A case file in `packages/ai/evals/letter-body/` holds the exact input the app sends (`input`, the `LetterBodyInput` shape, including `purpose: "response"` or `"cover_note"`) and `expect`:

```json
{
  "id": "short-kebab-id",
  "synthetic": false,
  "title": "What the case tests",
  "input": { "purpose": "response", "language": "id", "asks": [], "sources": [], "...": "..." },
  "expect": {
    "mustCite": ["A1", "A2"],
    "needsPlaceholder": true,
    "attachments": ["E1"],
    "forbidden": ["mengakui"]
  }
}
```

`mustCite` defaults to every ask id.

### Required items

Items are matched to the labeled ones by keywords: a suggestion matches an expected item when its label contains any of the item's `keywords`. The report gives precision, recall and how many quotes were found in the clause. A case file in `packages/ai/evals/required-items/` holds `input` (the `RequiredItemsInput` shape), `expected: [{ "keywords": [...] }]` and `forbidden` words (things the text does not require, or items already listed).

The drafter sets in the repo are synthetic too.
