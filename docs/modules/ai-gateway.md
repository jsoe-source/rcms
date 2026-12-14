# AI gateway and settings (S7.1)

Decisions: `docs/adr/0014-ai-document-analysis.md`, `docs/adr/0032-ai-gateway.md`. Later S7 and S8 tasks add their features here.

## Settings → AI features (admin)

- **Main switch**, off by default. While off, no AI button shows anywhere and nothing is sent to a provider.
- **Feature switches**, grouped as *Reader* (clause splitting, obligation highlighting, regulator letter summary) and *Drafter* (response letter drafts, submission cover notes and checklists). A feature runs only while AI is on and its switch is on.
- **Provider** (Anthropic Claude API, or a self-hosted OpenAI-compatible model), **model** and **monthly cap in US$**. All three are needed to turn AI on; there are no built-in values. A provider whose credentials are not set on the server is marked in the list.
- **Usage:** this month's spend against the cap (calendar month in Asia/Jakarta), a *Test connection* button that sends one fixed sentence with no company data, and the last 20 calls with purpose, model, result, tokens and cost.
- Every change is audited (`tenant.ai_settings_updated`, before and after).

## Gateway rules (`packages/ai`)

1. AI and the purpose's feature must be on, or the call is not made.
2. If this month's spend has reached the cap, the call is not made and is logged as *Blocked by the cap*.
3. Personal data is masked; documents are sent inside `<document>` blocks that the model is told to treat as data only.
4. The answer must pass the purpose's Zod schema, or it is thrown away and logged as *Answer rejected*.
5. Every call is logged with purpose, model, result, tokens and cost, never with text.
6. The result is a draft. Only a person's decision on an `ai_suggestion` changes a record.

Acceptance: masking, the switches, schema rejection, refusals, errors, the monthly cap and company isolation are covered by `packages/ai/src/*.test.ts`; settings validation and audit by `apps/web/src/lib/ai/settings.test.ts`.
