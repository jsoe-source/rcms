# ADR 0028: Response deadlines for regulatory events

- Status: accepted (10 December 2026). S5.2 of the plan.
- Spec: `docs/modules/regulatory-events.md` (S5.2).

## Context

Regulators set response deadlines in their letters, and they differ per letter. Julius Soesantio chose "per event, prefilled by type": the date is typed from the letter, and optional company defaults per event type only prefill it. No SLA is built in (CLAUDE.md: never invent SLAs).

## Decision

- **The date lives on the event** (`regulatory_event.respond_by_on`, check: not before the event date).
- **The deadline is an obligation.** A one-off obligation with origin `regulatory_event` and `obligation.regulatory_event_id` (same-tenant FK, at most one live per event). Reminders (ADR 0019), escalation (ADR 0020) and maker-checker evidence (ADR 0021) apply without new code. The weekend rule is always *keep*, because the letter's date is exact.
- **The event drives it.** Saving the event creates, updates or retires the obligation in the same transaction, like document and staff-license renewals (ADR 0016, 0025). Closing the event completes the open deadline with note `event_closed`, reusing `finishRenewalInTx` with a reason argument.
- **The internal PIC owns it.** A deadline needs a PIC and a risk rating; the risk rating is stored only on the obligation.
- **Defaults** are a per-tenant table `event_response_default` (kind, days 0 to 365) with forced RLS. They are read only by the form.
- **Countdown and prompts are pure functions** in `@rcms/core` (`responseCountdown`, `followUpPrompts`, `suggestRespondBy`). Prompts only link to actions; nothing is logged or changed by them.

## Consequences

- Migration 0023 adds the column, the table, the obligation link and the new origin value.
- Moving the event to *waiting for regulator* leaves the deadline open: proof of the reply goes through the normal evidence approval.
