# ADR 0001: Supabase and Vercel host the prototype

- Status: accepted for the prototype (7 December 2026)
- Decided by: Julius Soesantio (asked for Supabase so the prototype is reachable from the internet)

## Context

The prototype must be reachable by design-partner users over the internet without running our own servers. The original plan assumed Docker Compose locally and a later staging environment in a Jakarta cloud region.

## Decision

| Concern | Prototype choice |
| --- | --- |
| Database | Supabase Postgres (pgvector enabled), one project per environment: `rcms-dev` now, `rcms-staging` before the pilot |
| Region | Southeast Asia (Singapore, `ap-southeast-1`), the closest Supabase region to Indonesia; Supabase has no Jakarta region |
| Authentication | Supabase Auth (email magic link now; Microsoft Entra ID / Google OIDC before the pilot). Replaces Auth.js in the plan |
| Files and evidence | Supabase Storage through its S3-compatible API, so the code stays portable |
| Web app hosting | Vercel (Git-connected; preview deployment per pull request), function region `sin1` (Singapore) |
| Scheduled jobs | Supabase Cron calls a secret-protected `/api/jobs/tick` route; the job logic stays deterministic in `packages/core`. `apps/worker` remains for local runs and for a later long-running host if needed |
| Tenant isolation | Unchanged: `tenant_id` + Postgres RLS enforced through `withTenant()`. The app connects with its own non-superuser role, not `postgres` or the `service_role` key |
| CI tests | A disposable Postgres + pgvector container in GitHub Actions; CI never touches the Supabase projects |

## Consequences

- No Docker is needed to develop; Claude Code sessions in the cloud can work against `rcms-dev`.
- Data sits in Singapore, not Indonesia. Acceptable for synthetic and anonymized data. Before real personal data is loaded for the pilot, confirm cross-border transfer requirements under UU PDP and PP 33/2026 (effective 16 January 2027) with design partner zero, or move staging to an Indonesian region. Banks (POJK 11/2022) will need Indonesian hosting regardless.
- Supabase sends telemetry and logs to EU data centers and may cache Storage objects on a CDN ([Supabase data residency FAQ](https://supabase.com/legal/privacy-resources/data-residency-and-transfers-faq)). Keep personal data out of logs and serve evidence files through signed URLs only.
- Supabase-specific code (Auth helpers, Storage client) lives behind small adapters in `apps/web/src/lib/supabase/` and `packages/db`, so a move to plain Postgres in Jakarta stays a configuration change plus an auth adapter.

Sources: [Supabase regions](https://supabase.com/docs/guides/platform/regions), [Supabase data residency FAQ](https://supabase.com/legal/privacy-resources/data-residency-and-transfers-faq).
