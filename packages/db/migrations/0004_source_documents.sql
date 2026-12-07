CREATE TYPE "rcms"."source_document_kind" AS ENUM('regulation', 'contract', 'license', 'regulator_letter', 'internal_policy', 'other');--> statement-breakpoint
CREATE TABLE "rcms"."clause" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"heading" text,
	"text" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "clause_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "rcms"."clause" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."source_document" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"legal_entity_id" uuid,
	"kind" "rcms"."source_document_kind" NOT NULL,
	"title" text NOT NULL,
	"reference" text,
	"issuer" text,
	"issued_on" date,
	"effective_on" date,
	"storage_key" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "source_document_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "source_document_storage_key_key" UNIQUE("storage_key")
);
--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."clause" ADD CONSTRAINT "clause_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."clause" ADD CONSTRAINT "clause_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."clause" ADD CONSTRAINT "clause_document_same_tenant_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "rcms"."source_document"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_legal_entity_same_tenant_fk" FOREIGN KEY ("tenant_id","legal_entity_id") REFERENCES "rcms"."legal_entity"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clause_document_position_idx" ON "rcms"."clause" USING btree ("document_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "source_document_tenant_sha256_active_key" ON "rcms"."source_document" USING btree ("tenant_id","sha256") WHERE archived_at is null;--> statement-breakpoint
CREATE INDEX "source_document_tenant_created_idx" ON "rcms"."source_document" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE POLICY "clause_tenant_isolation" ON "rcms"."clause" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "source_document_tenant_isolation" ON "rcms"."source_document" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint

ALTER TABLE rcms.source_document FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.clause FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.source_document_kind TO rcms_app;--> statement-breakpoint

-- A stored file and its fingerprint never change (docs/adr/0006). A new file is a
-- new source_document row; metadata such as the title stays editable.
CREATE FUNCTION rcms.source_document_file_immutable() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.storage_key, NEW.file_name, NEW.mime_type, NEW.size_bytes, NEW.sha256, NEW.tenant_id)
     IS DISTINCT FROM
     (OLD.storage_key, OLD.file_name, OLD.mime_type, OLD.size_bytes, OLD.sha256, OLD.tenant_id) THEN
    RAISE EXCEPTION 'source_document file fields cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION rcms.source_document_file_immutable() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER source_document_file_immutable
  BEFORE UPDATE ON rcms.source_document
  FOR EACH ROW EXECUTE FUNCTION rcms.source_document_file_immutable();
