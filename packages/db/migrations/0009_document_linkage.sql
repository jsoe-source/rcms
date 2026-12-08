CREATE TYPE "rcms"."document_relation_kind" AS ENUM('amends', 'supplements', 'relates_to');--> statement-breakpoint
ALTER TYPE "rcms"."source_document_kind" ADD VALUE 'deed' BEFORE 'license';--> statement-breakpoint
CREATE TABLE "rcms"."document_family" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "document_family_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "rcms"."document_family" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."document_relation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"related_document_id" uuid NOT NULL,
	"kind" "rcms"."document_relation_kind" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "document_relation_not_self" CHECK ("rcms"."document_relation"."document_id" <> "rcms"."document_relation"."related_document_id")
);
--> statement-breakpoint
ALTER TABLE "rcms"."document_relation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."clause" ADD COLUMN "carried_from_clause_id" uuid;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD COLUMN "expires_on" date;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD COLUMN "family_id" uuid;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD COLUMN "version_no" integer;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD COLUMN "supersedes_id" uuid;--> statement-breakpoint
ALTER TABLE "rcms"."document_family" ADD CONSTRAINT "document_family_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."document_family" ADD CONSTRAINT "document_family_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."document_relation" ADD CONSTRAINT "document_relation_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."document_relation" ADD CONSTRAINT "document_relation_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."document_relation" ADD CONSTRAINT "document_relation_document_same_tenant_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "rcms"."source_document"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."document_relation" ADD CONSTRAINT "document_relation_related_same_tenant_fk" FOREIGN KEY ("tenant_id","related_document_id") REFERENCES "rcms"."source_document"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "document_relation_active_key" ON "rcms"."document_relation" USING btree ("document_id","related_document_id","kind") WHERE archived_at is null;--> statement-breakpoint
CREATE INDEX "document_relation_related_idx" ON "rcms"."document_relation" USING btree ("related_document_id");--> statement-breakpoint
ALTER TABLE "rcms"."clause" ADD CONSTRAINT "clause_carried_from_same_tenant_fk" FOREIGN KEY ("tenant_id","carried_from_clause_id") REFERENCES "rcms"."clause"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_family_same_tenant_fk" FOREIGN KEY ("tenant_id","family_id") REFERENCES "rcms"."document_family"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_supersedes_same_tenant_fk" FOREIGN KEY ("tenant_id","supersedes_id") REFERENCES "rcms"."source_document"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "clause_document_carried_from_active_key" ON "rcms"."clause" USING btree ("document_id","carried_from_clause_id") WHERE archived_at is null and carried_from_clause_id is not null;--> statement-breakpoint
CREATE INDEX "source_document_family_idx" ON "rcms"."source_document" USING btree ("family_id");--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_family_version_key" UNIQUE("family_id","version_no");--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_supersedes_key" UNIQUE("supersedes_id");--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_version_shape" CHECK (("rcms"."source_document"."family_id" is null) = ("rcms"."source_document"."version_no" is null) and ("rcms"."source_document"."supersedes_id" is null or "rcms"."source_document"."family_id" is not null) and ("rcms"."source_document"."version_no" is null or "rcms"."source_document"."version_no" >= 1) and ("rcms"."source_document"."supersedes_id" is null or "rcms"."source_document"."supersedes_id" <> "rcms"."source_document"."id"));--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_expiry_after_effective" CHECK ("rcms"."source_document"."expires_on" is null or "rcms"."source_document"."effective_on" is null or "rcms"."source_document"."expires_on" >= "rcms"."source_document"."effective_on");--> statement-breakpoint
CREATE POLICY "document_family_tenant_isolation" ON "rcms"."document_family" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "document_relation_tenant_isolation" ON "rcms"."document_relation" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint

-- Document versions and links (R8.1, docs/adr/0015).
ALTER TABLE rcms.document_family FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.document_relation FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.document_relation_kind TO rcms_app;
