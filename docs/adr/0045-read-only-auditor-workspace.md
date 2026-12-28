# ADR 0045: Read-only auditor workspace

- Status: accepted (28 December 2026). S6.4 of the plan.
- Decided by: Julius Soesantio gave the go-ahead for S6.4 on 28 December 2026. The design below was chosen during the build.
- Builds on: ADR 0003 (roles), ADR 0004 (audit trail), ADR 0031 (audit viewer), ADR 0042 (reports), ADR 0043 (evidence pack).
- Spec: `docs/modules/auditor-workspace.md`.

## Decision

- **The auditor's home page is the workspace.** For the `auditor` role, `/` starts with a read-only notice, evidence packs for common periods, the audit chain status and the auditor's own recent downloads. The company dashboard follows. There is no separate menu item.
- **Two layers keep auditors read-only.**
  1. Every server action asks for a permission that auditors lack (as before). A test now reads every action file and fails when an exported action does not.
  2. `recordAudit` refuses an event caused by a read-only role (viewer, auditor). Every write records its audit event in the same transaction (CLAUDE.md rule 4), so the refusal undoes the write even if a permission check is missing.
- **What a read-only role may still cause:** linking their own sign-in and marking their own notifications as read. An auditor may also cause `report.exported` and `evidence_pack.exported`: a download changes no record, and is recorded.
- **A "Read-only access" label** shows in the top bar for viewers and auditors.
- **No schema change.**

## Consequences

- `recordAudit` runs one more small query per event that a person causes.
- The second layer covers audited writes only. A write without an audit event already breaks rule 4 and would not be caught by it.
- An admin who gives up their own role is audited before the change, because afterwards they may be read-only.
- A new export needs its action added to `EXPORT_ACTIONS` in `@rcms/core`.
- Auditors see the whole company. Access limited to a period, a department or an end date is not built.
