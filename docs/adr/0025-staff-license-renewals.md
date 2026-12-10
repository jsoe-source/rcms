# ADR 0025: Renewal obligations for staff licenses

- Status: accepted (10 December 2026). Julius Soesantio chose "Yes, like documents" in the project thread.
- Spec: `docs/modules/licensed-people.md` (S4.2, module M7). Builds on ADR 0016 (document renewals) and ADR 0024 (licensed people).

## Context

Staff licenses and certificates expire. Before this change, an expired one showed a red flag on the person page and nothing more. Nobody owned the renewal, and it never reached the deadline lists, reminders or escalation.

## Decision

- **The same pattern as document renewals.** A staff license with an expiry date must have a renewal decision when it is saved: *Track renewal*, with a named PIC (an app user, because the license holder may have no login), or *Renewal not required*, with a reason. Tracking creates an ordinary one-off obligation (origin `staff_license_renewal`), linked through `obligation.renewal_staff_license_id`. Reminders, escalation, evidence and maker-checker approval then work as they do for any obligation.
- **Due date = expiry minus lead days**, then the obligation's weekend and holiday rule. Each certification type can carry optional company defaults for lead days and the rule (Settings → Certification types). These defaults prefill the form. Nothing is built in.
- **Legal entity** comes from the person. If the person has none and the company has more than one entity, the save is refused (`entity_required`), the same as for any obligation.
- **Renewing = adding the new license with "Replaces".** The person picks the old license of the same type. In the same transaction, the old license's open renewal deadline is completed (note `renewed_by_new_license`, with the new license recorded as evidence in the audit event), its obligation is retired and the old license is archived. Nothing is matched automatically.
- **Changing or archiving.** The decision can be changed from the person page. Choosing *not required* or archiving the license retires the obligation.
- **Gaps are visible.** The people list has a "No renewal owner" filter and badge for licenses that have an expiry date but no decision, or that are tracked with no live obligation (for example licenses recorded before this change).
- `businessDayRuleEnum` moved to `schema/enums.ts` so the people schema can use it without an import cycle. Drizzle sees the same enum, so no migration change follows from the move.

## Consequences

- Migration 0020 adds the origin value, `obligation.renewal_staff_license_id` (same-tenant foreign key, at most one live obligation per license), the renewal fields on `staff_license` and the defaults on `certification_type`.
- Licenses recorded before migration 0020 are not backfilled. They show as "No renewal owner" until someone saves a decision.
