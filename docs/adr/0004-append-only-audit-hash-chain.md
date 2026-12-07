# ADR 0004: Append-only audit trail with a hash chain per tenant

- Status: accepted (7 December 2026, task S1.3)

## Context

CLAUDE.md rule 4 requires an audit event for every create, update, approval and AI review, and M8 promises a tamper-evident trail that an auditor can trust. The trail has to be cheap to write, impossible to edit through the app, and checkable later.

## Decision

- **One table, `rcms.audit_event`**, with `tenant_id`, a per-tenant `seq` (1, 2, 3 … with no gaps), `occurred_at`, `actor_user_id` (NULL for the system), `action` (`entity.verb`), `entity_type`, `entity_id`, `before`, `after`, `prev_hash` and `hash`.
- **Hash chain per tenant.** `hash = sha256(canonical JSON of the event + prev_hash)`. Object keys are sorted so the hash survives jsonb's key reordering. The first event's `prev_hash` is 64 zeros. Payload format is versioned (`HASH_VERSION = 1`).
- **One writer: `recordAudit(tx, input)` in `@rcms/audit`.** It runs in the caller's transaction, so the event commits or rolls back with the change it describes. A transaction-scoped advisory lock per tenant serializes writers, which keeps `seq` gap-free and the chain linear.
- **Append-only, in three layers.** RLS (forced) limits `rcms_app` to its own tenant's rows; `rcms_app` has only SELECT and INSERT; triggers reject UPDATE, DELETE and TRUNCATE for every role, including the owner.
- **Verifier: `verifyAuditChain(tx, tenantId)`** re-computes the chain page by page and reports the first broken `seq` and why (`seq_gap`, `prev_hash_mismatch`, `hash_mismatch`).
- **Layering.** `@rcms/db` owns the table; `@rcms/audit` depends on it. Code that both writes business data and audits it sits above both (identity lookup in `apps/web/src/lib/identity.ts`, provisioning in `apps/worker/src/provision.ts`).
- **Shared rows.** `app_user` is global, so a change to it is recorded in each tenant the user belongs to.

## Consequences

- Detects edits, inserts and removals in the middle of a chain. It cannot, on its own, detect someone with database owner rights dropping the newest rows or rebuilding the whole chain. Before the pilot, anchor each tenant's head hash outside the database (for example a daily signed export to object storage) so that is caught too.
- Writes to one tenant's trail are serialized. That is fine at prototype volumes; revisit if a tenant ever writes hundreds of events per second.
- Events are not deleted when a tenant leaves. Retention is decided with the UU PDP review before real data.
- Tenants created before S1.3 have no events for their creation.
