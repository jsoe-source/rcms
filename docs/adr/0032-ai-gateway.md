# ADR 0032: AI gateway, company switches and spending cap

- Status: accepted (14 December 2026). S7.1 of the plan.
- Decided by: Julius Soesantio approved the AI reader and drafter roadmap (S7, S8) on 14 December 2026 and asked that the AI capabilities be configurable per company and possible to turn on and off.
- Builds on: ADR 0014 (how AI analyzes documents, provider choices).
- Spec: `docs/modules/ai-gateway.md`.

## Decision

- **One gateway.** Every model call goes through `runAi()` in `packages/ai`. It checks the switches, checks the cap, masks personal data, wraps documents as untrusted data, calls the provider, validates the answer with the purpose's Zod schema and logs the call. It returns a draft; it never writes a business record.
- **Off by default, one switch per feature.** `tenant.ai_enabled` is the main switch. `tenant.ai_features` lists the features switched on: `clause_splitting`, `obligation_extraction`, `letter_summary` (S7, reader) and `letter_drafting`, `submission_pack` (S8, drafter). A feature runs, and its buttons show, only when both switches are on (`aiFeatureOn` in `@rcms/core`). Turning AI off keeps the other choices for next time. Every change is audited as `tenant.ai_settings_updated`.
- **No built-in provider, model or cap.** AI can only be turned on once an admin has chosen all three; a database check enforces it.
- **Credentials stay in server environment variables** (`ANTHROPIC_API_KEY`, `AI_OPENAI_COMPAT_BASE_URL`, `AI_OPENAI_COMPAT_API_KEY`), never in the database, the browser or a prompt.
- **Providers built now:** Anthropic Claude API, and a self-hosted model behind an OpenAI-compatible endpoint for private installs. Amazon Bedrock and Google Vertex AI (ADR 0014) are added to the same adapter when a dedicated or on-premises client needs them, rather than shipping SDKs nobody uses yet.
- **Anthropic calls** stream (long documents stay clear of HTTP timeouts), request JSON that follows the purpose's schema (structured outputs), and enable Anthropic's server-side refusal fallback: if the chosen model declines, Anthropic re-runs the request on a fallback model in the same call. The call log records the model that actually answered, and the cost uses that model's price.
- **Spending cap in US dollars.** Providers bill in US dollars, so cost is stored as integer micro-dollars (`ai_call.cost_micro_usd`) and the cap as `tenant.ai_monthly_cap_micro_usd`. This is an exception to the integer-rupiah convention, which still applies to business amounts. The cap covers the calendar month in Asia/Jakarta. A call is refused (and logged as `over_cap`) once the month's spend reaches the cap; two calls running at the same moment can overshoot by one call's cost. Prices live in `ANTHROPIC_PRICES` in `@rcms/core`; a model missing from that list is charged at the highest listed price so the cap errs on the safe side. Self-hosted calls cost nothing.
- **Call log without content.** `ai_call` keeps purpose, prompt version, provider, model, status, error code, tokens, cost, count of masked items and duration. It has no column for the prompt, the document or the answer.
- **Masking.** `mask()` replaces NIK, NPWP, phone numbers, email addresses and bank account numbers by pattern, and names the caller knows (users, staff, regulator contacts), with stable tokens like `[NAME_1]`. The answer is unmasked inside RCMS before a person reviews it.
- **Suggestions.** `ai_suggestion` holds drafts (`pending`, then `accepted` or `rejected` by a named person). It points to the call that made it and to the document, clause or regulatory event it is about, all within the same company. The review screens come with S7.3 and S7.5.

## Consequences

- Each later AI task adds a prompt template (id, version, feature, schema) and, for anything a person must review, a suggestion kind.
- An admin can test the connection from Settings → AI features with a fixed sentence that contains no company data.
- Until the UU PDP and PP 33/2026 cross-border review is done (ADR 0001, ADR 0014), the settings page says to use AI only on public regulations and test documents.
