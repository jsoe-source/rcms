# ADR 0020: Overdue escalation

- Status: accepted (9 December 2026). The chain (PIC, then department head, then compliance team) is the option recommended to Julius Soesantio in the project thread.
- Spec: `docs/modules/reminders.md` (S3.2). Builds on ADR 0019.

## Context

When a deadline passes without being submitted, someone above the PIC needs to know. The project context gives no escalation periods, so none are built in. Departments already have a `head_user_id`.

## Decision

- **Steps:** (1) on the first day overdue, the PIC and backup PIC; (2) after N days overdue, the head of the obligation's department; (3) after M days overdue, every active member with the Compliance role. N and M are company settings on `tenant` (`escalate_head_after_days`, `escalate_compliance_after_days`, each 1–365 or null).
- **Off by default:** with neither N nor M set, nothing is sent, including step 1. A step left empty is skipped. An obligation with no department, or a department with no head, skips step 2.
- **Which step is due** is decided by `escalationsDueToday()` in `@rcms/core`. Every step whose day has come is returned, so a deadline that is already far overdue reaches the right people at once.
- **Exactly once:** the same `notification` table and unique key as reminders. Escalation rows have their own kinds (`overdue`, `escalation_head`, `escalation_compliance`), `days_before = 0` and `days_overdue` set to the count at sending time. Each send is audited.
- **What escalates:** open and in-progress deadlines of active obligations on their current schedule. Submitted work awaits approval, so it is not overdue (as on the dashboards, ADR 0010).
- **Recipients must be active members** of the company. Department heads are set in Settings → Departments, and only a member of the company can be chosen.
- **Delivery:** in-app, alongside reminders. Email comes in S3.3.

## Consequences

- Migration 0014 adds the three notification kinds, `notification.days_overdue` and the two tenant columns with a check constraint.
- When escalation is first turned on, deadlines that are already overdue escalate on the next daily run, to every step whose day has passed.
- Changing N or M affects only steps not yet sent.
