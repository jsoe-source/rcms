# ADR 0027: Regulatory events log

- Status: accepted (10 December 2026). S5.1 of the plan, built after Julius Soesantio asked to finish S5 this week.
- Spec: `docs/modules/regulatory-events.md` (module M9, R7.1).

## Decision

- **One table, `regulatory_event`**, covering five kinds: query, examination, letter received, letter sent and meeting. Each event has a per-company running number (EVT-0001), a legal entity, a regulator, a subject, a reference number, the date it happened, an internal PIC, a regulator contact, notes and a status (open, waiting for regulator, closed, plus a closing date).
- **Regulators are issuers.** The regulator comes from Settings → Issuers (ADR 0012). Regulators are listed first, but other issuers, such as a ministry, can also be chosen. No separate regulator list is kept.
- **Chains through `parent_id`.** A reply letter, a follow-up meeting or an examination finding sits under the event it follows. The foreign key keeps chains inside the tenant. `canLinkParent` in `@rcms/core` refuses loops, and a check refuses an event as its own parent.
- **Permissions:** writes use `obligation.write` and reads use `obligation.read`. No new permission is added for the prototype.
- **Personal data:** the regulator contact and the notes are kept on the event but written to the audit trail only as `(set)`, so names never sit in the append-only log.

## Next steps (same module)

- S5.2: a response deadline per event, typed from the letter, with optional default days per event type in Settings that only prefill it (Julius's choice, 10 December 2026). It creates a deadline so reminders and escalation apply. Follow-up prompts.
- S5.3: regulator calendar and letter attachments.

## Consequences

- Migration 0022 adds the table, two enums (with usage granted to `rcms_app`) and forced RLS.
