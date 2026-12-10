# ADR 0026: Licensed roles, assignments and people at risk

- Status: accepted (10 December 2026). Julius Soesantio chose "Warn, confirm and flag" in the project thread.
- Spec: `docs/modules/licensed-people.md` (S4.3, module M7). Builds on ADR 0024 and ADR 0025.

## Context

R5.1 requires that no unlicensed person holds a licensed role. Companies also make acting appointments while a license is still being processed, so a hard block would push those assignments out of the system.

## Decision

- **`licensed_role`** is a per-company list in Settings (no built-in values). A role can apply to every legal entity or to just one. **`licensed_role_requirement`** lists the certification types the role needs. *Every* listed type is required. Removing a type archives its row.
- **`role_assignment`** links a person to a role from a start date until an optional end date. A person has at most one open assignment per role.
- **The check is deterministic** (`checkRoleLicenses` in `@rcms/core`). For each required type, the person must hold a license that is valid on the check date. A license with no expiry beats any dated one. The check runs on the start date when that is in the future, and on today otherwise.
- **An unlicensed assignment is warned about, not blocked.** The first save fails with `unlicensed` and lists the missing types. The person saving can tick a confirmation and give a reason. The reason is stored on the assignment, and the audit event records `licensed: false` and the missing type ids.
- **People at risk** (`/people/at-risk`) is computed on each view from today's date. It shows:
  - current holders missing a required valid license, which includes licenses that expired after the assignment;
  - holders whose required license expires within a chosen window (30, 60, 90 or 180 days, 90 by default; this is a view filter, not a rule);
  - active roles nobody holds.
- A role can be archived only once nobody holds it.

## Not in this step

- Notifications when a holder's license lapses. Renewal obligations (ADR 0025) already remind the PIC before expiry.
- Minimum numbers of holders per role.

## Consequences

- Migration 0021 adds the three tables with forced RLS and same-tenant foreign keys.
- Archiving a person does not end their assignments. Their roles then count as vacant on the at-risk page.
