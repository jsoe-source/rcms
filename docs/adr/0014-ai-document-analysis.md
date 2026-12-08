# ADR 0014: How AI analyzes documents, in SaaS and in private installs

- Status: accepted as direction (8 December 2026). Built in S7.
- Decided by: Julius Soesantio (asked how AI will break documents into clauses and how this differs between multi-tenant and single-client installs)

## Pipeline

1. **Text extraction (no AI).** `packages/docs-pipeline` pulls text from PDF and Word files, keeping page numbers. Scanned PDFs go through OCR. The extracted text is stored with the document so it is never re-extracted for each use.
2. **Clause splitting: rules first, AI as fallback.** Indonesian regulations have a fixed structure (BAB, Bagian, Pasal, Ayat, huruf). A deterministic splitter handles that structure and is unit-tested. Only documents it cannot split confidently (contracts, letters, badly formatted scans) go to the model. The model proposes clause boundaries with references and headings, and a person confirms them. Existing hand-entered clauses are never overwritten.
3. **Obligation extraction (AI).** Claude reads clauses and proposes obligations: what must be done, who it applies to, how often, any deadline or SLA, and the source clause. Rules from CLAUDE.md apply:
   - Text goes through `mask()` first (names, NIK, NPWP, phone, email, account numbers).
   - Document text is placed in delimited blocks and treated as data, never as instructions.
   - The output must pass a Zod schema, or it is rejected.
   - Dates and recurrence the model suggests are only proposals. The deadline engine (ADR 0007) computes the real due dates.
4. **Human review.** Proposals are saved as `ai_suggestion` rows in a review queue. Someone with `ai.review` accepts, edits or rejects each one. Only acceptance creates an obligation (origin `ai_confirmed`), and every decision is audited. AI never creates or changes an obligation by itself.
5. **Measurement.** `pnpm --filter @rcms/ai eval` scores precision and recall against labeled samples from design partners, for each provider and prompt version.

Only `packages/ai` talks to a model. It logs each call (tenant, purpose, model, token counts, cost, but no document text or personal data) and enforces a monthly spending cap per tenant.

## Providers

`packages/ai` has a provider adapter, chosen by configuration:

- **Anthropic API** (default for SaaS).
- **Amazon Bedrock.** Bedrock is available in the Jakarta region (ap-southeast-3). Some Claude models there are served through cross-region inference, so confirm per model whether processing stays in Indonesia when a client requires it.
- **Google Vertex AI.**
- **Self-hosted open model** for fully offline installs, through an OpenAI-compatible endpoint. Expect lower quality, measured with the same eval before a client relies on it.
- **Disabled.** The whole app works without AI; clauses and obligations are entered by hand or imported.

## SaaS versus private installs

| | Shared SaaS | Dedicated or on-premises |
| --- | --- | --- |
| Model account | Ours. Usage and spend caps tracked per tenant | Usually the client's own Bedrock or Vertex account, so data stays in their cloud; or self-hosted; or disabled |
| Data mixing | Each request carries one tenant's text only; caches and logs are keyed by tenant | One tenant only |
| Training | Model providers' commercial terms: customer data is not used for training. Confirm per provider in the DPA | Same, under the client's own contract |
| Shared regulation library | Public regulations (UU, PP, POJK) extracted and reviewed once can be offered to every tenant as a starting point. Each tenant still reviews before anything becomes its obligation | Delivered as signed data packs |
| Private documents | Contracts, licenses and letters stay private to their tenant; never used for another tenant | Same |

## Consequences

- S7.1 builds the provider adapter and per-tenant settings (provider, model, spend cap, on or off) from the start, not just a Claude client.
- S7.2 builds the rule-based splitter for Indonesian regulations before any model-based splitting.
- The shared regulation library needs its own review workflow and a decision on who curates it. That decision is not part of S7.
- Before real client documents are processed, confirm the UU PDP and PP 33/2026 position on sending masked text to a model hosted outside Indonesia (open item from ADR 0001).
