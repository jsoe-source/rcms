# ADR 0013: Shared SaaS, dedicated instances and on-premises installs

- Status: accepted as direction (8 December 2026). Packaging is built in S9.4.
- Note (14 December 2026): pilot readiness moved from S8 to S9 when the AI reader (S7) and drafter (S8) were put ahead of it; task numbers below are updated.
- Decided by: Julius Soesantio (asked whether clients with privacy concerns can run RCMS in their own data center)

## Context

RCMS is built as multi-tenant SaaS (ADR 0002). Some prospects, banks above all, may need the system in their own data center or in Indonesia. POJK 11/2022 requires banks to host their systems in Indonesia. The prototype runs on Supabase in Singapore and on Vercel (ADR 0001).

## Decision

One codebase, three ways to run it:

| Tier | Who runs it | Tenants | Where |
| --- | --- | --- | --- |
| Shared SaaS (default) | We do | Many | Our cloud region |
| Dedicated instance | We do | One client | A region the client picks, for example Jakarta |
| On-premises | The client's IT, with our support | One client | The client's data center or cloud account |

A dedicated or on-premises install is the same application with one tenant. Tenant isolation (RLS, `withTenant`) stays on; it costs nothing and keeps one code path.

To keep this possible, the code follows these rules from now on:

- **Database:** plain PostgreSQL 16 or later with pgvector. No Supabase-only database features in business logic. Migrations stay plain SQL run by Drizzle.
- **Login:** behind the auth adapter. SaaS uses Supabase Auth. A private install uses the client's OIDC provider (Microsoft Entra ID, Google Workspace, Keycloak and so on). S9.1 builds OIDC so it works with or without Supabase.
- **File storage:** behind the `ObjectStorage` adapter. Private installs use S3-compatible storage (MinIO, the client's S3, or Azure Blob through a small adapter).
- **Scheduled jobs:** `/api/jobs/tick` stays an HTTP endpoint protected by `CRON_SECRET`. Supabase Cron calls it in SaaS; a Kubernetes CronJob or system cron calls it in a private install.
- **Hosting:** no Vercel-only APIs in application code. The web app and worker also ship as Docker images.
- **Email and AI:** behind adapters with configuration per install (SMTP or the client's mail relay; AI provider per ADR 0014).
- **Configuration:** every install-specific value comes from environment variables, documented in `.env.example`.

## Consequences

- S9.4 (added to the plan): Docker images for web and worker, a Docker Compose file for a single-server install, a Helm chart if a client needs Kubernetes, an install and upgrade guide, backup guidance, and a health check that reports each adapter.
- Private installs cost more to support: each one is upgraded separately, and we cannot see its logs. Price on-premises as a premium tier with a slower, scheduled upgrade cycle (for example quarterly), and require a support contact on the client side.
- Releases need version numbers and migration notes that a client's IT team can follow, since they will upgrade without us watching.
- Features that rely on shared data, such as the shared library of reviewed public regulations in ADR 0014, reach private installs as signed data packs, not live.
