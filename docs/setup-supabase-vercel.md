# Setting up Supabase and Vercel for the prototype

Decision and trade-offs: [ADR 0001](adr/0001-supabase-and-vercel-for-prototype.md). About 20 minutes, done once by the project owner.

## 1. Supabase project (database, auth, storage)

Status: `rcms-dev` was created on 7 December 2026 in organization TheWay, region Singapore (project ref `fptyxayqmeoiskjrgmwk`), with pgvector 0.8.2 enabled. Only steps 2 (reset the database password, since Supabase generated one nobody saw), 4, 5 and 6 remain. The S1.1 migration repeats `create extension if not exists vector` so a fresh project matches.


1. Sign up at [supabase.com](https://supabase.com) and create an organization (Free plan is enough for the prototype).
2. Create a project named `rcms-dev`, region **Southeast Asia (Singapore)**. Save the database password in a password manager.
3. Database > Extensions: enable **vector**.
4. Project Settings > API Keys: note the **publishable** key and the **secret** key.
5. Click **Connect** (top bar) and copy two connection strings: **Transaction pooler** (port 6543) for `DATABASE_URL`, and **Session pooler** (port 5432) for `DATABASE_URL_DIRECT`.
6. Authentication > URL Configuration: set Site URL to the Vercel production URL once step 2 is done.

Never paste keys or passwords into chat, issues or commits. Put them only in Vercel, the Claude Code environment settings and your own `.env.local`.

## 2. Vercel project (web app on the internet)

1. Sign up at [vercel.com](https://vercel.com) with your GitHub account.
2. Add New > Project > import `jsoe-source/rcms`.
3. Root Directory: `apps/web`. Framework: Next.js (auto-detected; pnpm workspace is detected from the lockfile).
4. Environment Variables: add every key from `.env.example` with the real values (`CRON_SECRET`: a long random string).
5. Deploy. Every pull request then gets its own preview URL; `main` is production.
6. Check `https://<your-app>.vercel.app/api/health` returns `{"ok":true,"database":"reachable"}`.

The free Hobby plan is for personal, non-commercial use; move to Pro before design-partner users rely on it.

## 3. Database migrations (from S1.1)

Migrations in `packages/db/migrations` are applied to `rcms-dev` automatically after a merge to `main` by `.github/workflows/migrate.yml`. One-time setup in GitHub (repository Settings):

1. Environments > New environment, name `rcms-dev`.
2. In that environment, Add environment secret `RCMS_DEV_DATABASE_URL_DIRECT` = your session pooler string (port 5432) with the password filled in.

Without the secret the workflow skips with a warning, and Claude applies the migration through the Supabase connector instead.

## 4. Scheduled jobs (from S3)

Supabase > Integrations > Cron: a job every 5 minutes that sends `POST https://<your-app>.vercel.app/api/jobs/tick` with header `Authorization: Bearer <CRON_SECRET>`. Not needed until reminders exist.

## 5. Claude Code cloud sessions

In the Claude Code environment settings for this repository, add `DATABASE_URL`, `DATABASE_URL_DIRECT`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` pointing at `rcms-dev` only, never at staging or production.

## 6. Local development (optional)

```
cp .env.example .env.local   # fill in rcms-dev values
pnpm install
pnpm db:check                # confirms the connection and pgvector
pnpm dev
```
