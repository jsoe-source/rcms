-- Privileges for rcms_app and lock-down of the rcms schema.

-- Nobody but the owner and rcms_app may touch the rcms schema. On Supabase this
-- keeps the Data API roles (anon, authenticated) out even if exposed later.
REVOKE ALL ON SCHEMA rcms FROM PUBLIC;--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA rcms FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA rcms FROM %I', r);
    END IF;
  END LOOP;
END
$$;--> statement-breakpoint

GRANT USAGE ON SCHEMA rcms TO rcms_app;--> statement-breakpoint
-- No DELETE: records are archived, never hard-deleted (CLAUDE.md rule 4).
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA rcms TO rcms_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA rcms GRANT SELECT, INSERT, UPDATE ON TABLES TO rcms_app;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.sector, rcms.member_role TO rcms_app;--> statement-breakpoint

-- Apply RLS to the table owner too, so a forgotten SET ROLE cannot silently bypass it.
-- (Superusers and BYPASSRLS roles still bypass; provisioning uses withSystem().)
ALTER TABLE rcms.tenant FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.app_user FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.legal_entity FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.department FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.membership FORCE ROW LEVEL SECURITY;
