# ADR 0002: Tenant isolation with Postgres Row-Level Security

- Status: accepted (7 December 2026, task S1.1)

## Decision

1. **Schema `rcms`, not `public`.** Supabase exposes `public` through its Data API to the `anon` and `authenticated` roles. Our tables live in `rcms`, and migration 0002 revokes all access on it from `PUBLIC`, `anon`, `authenticated` and `service_role`.
2. **`tenant_id` on every tenant-owned table**, with a policy `tenant_id = current_setting('app.tenant_id')` for all commands. `app_user` is the one global table (a person can belong to several tenants); a user is visible only to tenants they are a member of.
3. **Role `rcms_app` (NOLOGIN, no BYPASSRLS).** The app connects as `postgres` (which has BYPASSRLS on Supabase), and `withTenant(db, tenantId, fn)` opens a transaction that runs `set_config('app.tenant_id', …, true)` and `SET LOCAL ROLE rcms_app`. Both end with the transaction, so the Supabase transaction pooler never carries one tenant's context into another request.
4. **No hard deletes.** `rcms_app` has SELECT, INSERT and UPDATE only, by default on future tables too.
5. **Same-tenant foreign keys.** Child rows reference `(tenant_id, id)` of their parent, so a department cannot point at another tenant's legal entity even from provisioning code.
6. **`withSystem(db, fn)`** runs without the role switch, for tenant provisioning, seeding and maintenance only. Each call site must say why.
7. **FORCE ROW LEVEL SECURITY** on every table, and a test that fails if any `rcms` table lacks RLS, FORCE or a policy.

## Why not a separate login role for the app?

A second Supabase database user would need its own password in Vercel and every environment. `SET LOCAL ROLE` gives the same guarantee with one connection string, and the isolation tests prove it.

## Consequences

- Any query outside `withTenant` runs as `postgres` and sees every tenant. Request handlers must always use `withTenant`; code review and later lint rules enforce it.
- Tests in `packages/db/src/tenant-isolation.test.ts` run against a disposable Postgres (`TEST_DATABASE_URL`) in CI and cover cross-tenant reads, writes, updates, deletes, tenant creation, context leakage and same-tenant foreign keys.
