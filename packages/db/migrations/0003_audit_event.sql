CREATE TABLE "rcms"."audit_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"actor_user_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL,
	CONSTRAINT "audit_event_tenant_seq_key" UNIQUE("tenant_id","seq")
);
--> statement-breakpoint
ALTER TABLE "rcms"."audit_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."audit_event" ADD CONSTRAINT "audit_event_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."audit_event" ADD CONSTRAINT "audit_event_actor_user_id_app_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_event_entity_idx" ON "rcms"."audit_event" USING btree ("tenant_id","entity_type","entity_id");--> statement-breakpoint
CREATE POLICY "audit_event_tenant_read" ON "rcms"."audit_event" AS PERMISSIVE FOR SELECT TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "audit_event_tenant_append" ON "rcms"."audit_event" AS PERMISSIVE FOR INSERT TO "rcms_app" WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint

-- Append-only (CLAUDE.md rule 4, docs/adr/0004). The app role may read and add
-- audit rows, never change them; the default privileges from 0002 granted UPDATE.
REVOKE UPDATE, DELETE, TRUNCATE ON rcms.audit_event FROM rcms_app;--> statement-breakpoint
ALTER TABLE rcms.audit_event FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- Triggers stop every role, including the owner and BYPASSRLS roles, from
-- rewriting history through normal DML. (DDL such as DROP is not covered.)
CREATE FUNCTION rcms.audit_event_immutable() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_event is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION rcms.audit_event_immutable() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER audit_event_no_update_delete
  BEFORE UPDATE OR DELETE ON rcms.audit_event
  FOR EACH ROW EXECUTE FUNCTION rcms.audit_event_immutable();--> statement-breakpoint
CREATE TRIGGER audit_event_no_truncate
  BEFORE TRUNCATE ON rcms.audit_event
  FOR EACH STATEMENT EXECUTE FUNCTION rcms.audit_event_immutable();
