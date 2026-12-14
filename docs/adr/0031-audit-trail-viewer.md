# ADR 0031: Audit trail viewer

- Status: accepted (14 December 2026; built then, paused while S7 and S8 were built, and finished 18 December 2026 with AI event labels). S6.1 of the plan; Julius Soesantio asked to start S6.
- Spec: `docs/modules/audit-trail.md`.

## Decision

- **One page, `/audit`, for `audit.read`.** That covers admin, compliance and auditor; PIC and viewer roles do not see it.
- **The chain is verified on every page load** with `verifyAuditChain` (ADR 0004). It reads the chain in pages of 1,000 events and stops at the first break. At prototype volumes this takes milliseconds, and the page shows the time taken. When a tenant's trail reaches hundreds of thousands of events, switch to a stored checkpoint (verified sequence number and hash) and check only the newer events on load, with a full check from a scheduled job.
- **Paged in SQL** with `limit`/`offset` and a count query, unlike the other lists (ADR 0030), because the trail only grows.
- **Filters are allow-listed** by Zod (UUIDs, `[a-z_.]` patterns, ISO dates). An action ending in `.` matches every action of that kind.
- **Before and after are shown as recorded** (pretty-printed JSON). Nothing is decoded or joined in. That keeps the view faithful to what was hashed and avoids showing personal data the writer left out.
- **Record links** go to the app's page for obligations, documents, regulatory events, people, outgoing letters and deadline submission packs. Every record gets a *History* link that filters the trail to it.

- **AI events are marked, not hidden or rewritten.** An event is AI-related when its action contains `.ai_`, is an `ai_suggestion` decision, or its recorded `after` has `source: ai_suggestion` or an `aiSuggestionId`. Such rows get an AI mark and, for known AI actions, a plain label saying whether it was a draft or a person's decision. A filter shows only these events. The test runs in code for the mark and in SQL for the filter; both use the same rules.

## Consequences

- No schema change.
- Auditors get a working view of the audit trail now. The read-only auditor workspace (S6.4) builds on it.
