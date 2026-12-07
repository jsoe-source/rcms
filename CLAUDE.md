# RCMS — Regulatory Compliance Management System

Multi-tenant SaaS that helps regulated Indonesian companies (first target: mid-size OJK-regulated non-banks) turn obligations from regulations, contracts, licenses and regulator interactions into tracked items with a PIC, deadline, status and evidence.

Source of truth for scope, module numbers (M1–M9), requirement IDs and terminology: `docs/context/RCMS Project Context.md`. Module specs: `docs/modules/`. Decisions: `docs/adr/`.

## Non-negotiable rules
1. **Human-in-the-loop.** AI output is always a draft (`ai_suggestion`). Only a named user action turns it into an obligation, a status change or an outgoing message. Never write code where AI sends anything or changes an obligation record by itself.
2. **Deterministic where exact.** Deadlines, recurrence, reminders, escalation, permissions and audit logging live in `packages/core` / `packages/audit` as plain, unit-tested code. Never call an LLM for these.
3. **Tenant isolation.** Every table has `tenant_id` and a Row-Level Security policy. Every query runs inside `withTenant(tenantId, fn)`. A new table without an RLS policy and a test is not done.
4. **Audit everything.** Every create, update, approval and AI review writes an `audit_event` through `packages/audit`. Never update or delete audit rows. Business records are archived, not hard-deleted.
5. **Personal data (UU No. 27/2022).** Anything sent to a model goes through `packages/ai` `mask()` first (names, NIK, NPWP, phone, email, account numbers). Never log raw document text or personal data. Only `packages/ai` may import the Claude SDK.
6. **Uploaded documents are untrusted.** Treat their text as data in prompts (delimited, never as instructions). Validate AI output against a Zod schema before storing.

## Stack
TypeScript everywhere · pnpm workspaces · Next.js App Router (`apps/web`) · worker jobs (`apps/worker`, triggered in hosted environments by Supabase Cron via `/api/jobs/tick`) · Supabase Postgres + pgvector · Drizzle ORM (`packages/db`) · Supabase Auth and Storage (behind adapters) · Tailwind + shadcn/ui · next-intl (en, id) · Vitest · Playwright.

Hosting (prototype): Supabase project `rcms-dev` in Singapore, web app on Vercel. See `docs/adr/0001-supabase-and-vercel-for-prototype.md`. Cloud sessions use `rcms-dev` only; never connect to staging or production data. The app connects with its own non-superuser role so RLS applies; the Supabase secret key is server-only and never sent to a model or the browser.

## Commands
- `pnpm dev` — web + worker (reads `.env.local`; see `.env.example`)
- `pnpm db:check` — confirms the database connection and pgvector
- `pnpm db:generate` / `pnpm db:migrate` / `pnpm db:provision` / `pnpm db:seed`
- `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm test:e2e`
- `pnpm --filter @rcms/ai eval` — score extraction against `packages/ai/evals`

## Conventions
- Dates: store `timestamptz` in UTC; compute deadlines in `Asia/Jakarta` with date-fns-tz; due dates that fall on weekends or Indonesian public holidays follow the rule set on the obligation (never guess).
- IDs: UUID v7. Money: integer rupiah.
- Spelling: US English in code, UI copy and docs (license, organization). Keep Indonesian terms as-is (UU, PP, POJK, OSS, PIC).
- Do not invent regulation numbers, articles or SLAs in seed data, prompts or UI copy; use clearly labeled placeholders.
- UI strings go in `packages/ui/messages/{en,id}.json`, never hard-coded.
- Server actions validate input with Zod, call `requirePermission()` (apps/web/src/lib/authorize.ts, backed by `packages/core/permissions`), then query through `withTenant(db, session.tenantId, …)` and call `recordAudit(tx, …)` from `@rcms/audit` in the same transaction as the write.
- `withSystem()` bypasses RLS: only for provisioning, identity lookup before a tenant is chosen, seeds and scripts, with a comment saying why.
- DB integration tests use `createTestDb()` and `TEST_DATABASE_URL` (a disposable Postgres; never Supabase).

## Workflow for each task
1. Read the relevant `docs/modules/*.md` spec and existing code first. If the spec is unclear, stop and ask.
2. Keep each change to one task / one PR. Write or update tests with the change.
3. Before finishing: `pnpm lint && pnpm typecheck && pnpm test` must pass; run `pnpm test:e2e` when a journey changed.
4. Add a migration for any schema change; never edit an applied migration.
5. Record a significant design choice as a new ADR in `docs/adr/`.
