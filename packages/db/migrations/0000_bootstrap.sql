-- Bootstrap: extensions and the application role. Safe to run on Supabase and plain Postgres.

-- pgvector (enabled on Supabase in the "extensions" schema; optional on a plain local Postgres).
CREATE SCHEMA IF NOT EXISTS extensions;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
  END IF;
END
$$;--> statement-breakpoint

-- rcms_app: the role every tenant-scoped query runs as (SET LOCAL ROLE in withTenant).
-- NOLOGIN, no BYPASSRLS, so Row-Level Security always applies to it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rcms_app') THEN
    CREATE ROLE rcms_app NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;--> statement-breakpoint

-- The connecting user (postgres on Supabase) must be allowed to switch to rcms_app.
DO $$
BEGIN
  EXECUTE format('GRANT rcms_app TO %I', current_user);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') AND current_user <> 'postgres' THEN
    GRANT rcms_app TO postgres;
  END IF;
END
$$;
