CREATE TYPE "rcms"."renewal_plan" AS ENUM('renew', 'not_renewed');--> statement-breakpoint
ALTER TYPE "rcms"."obligation_origin" ADD VALUE 'document_renewal';--> statement-breakpoint
CREATE TABLE "rcms"."renewal_default" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"document_kind" "rcms"."source_document_kind" NOT NULL,
	"lead_days" integer NOT NULL,
	"business_day_rule" "rcms"."business_day_rule" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "renewal_default_tenant_kind_key" UNIQUE("tenant_id","document_kind"),
	CONSTRAINT "renewal_default_lead_days" CHECK ("rcms"."renewal_default"."lead_days" between 0 and 3650)
);
--> statement-breakpoint
ALTER TABLE "rcms"."renewal_default" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD COLUMN "renewal_plan" "rcms"."renewal_plan";--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD COLUMN "renewal_lead_days" integer;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD COLUMN "no_renewal_reason" text;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD COLUMN "renewal_document_id" uuid;--> statement-breakpoint
ALTER TABLE "rcms"."renewal_default" ADD CONSTRAINT "renewal_default_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."renewal_default" ADD CONSTRAINT "renewal_default_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_renewal_document_same_tenant_fk" FOREIGN KEY ("tenant_id","renewal_document_id") REFERENCES "rcms"."source_document"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "obligation_renewal_document_live_key" ON "rcms"."obligation" USING btree ("renewal_document_id") WHERE status <> 'retired' and archived_at is null;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_renewal_shape" CHECK (("rcms"."source_document"."renewal_plan" is distinct from 'not_renewed' or "rcms"."source_document"."no_renewal_reason" is not null) and ("rcms"."source_document"."renewal_lead_days" is null or "rcms"."source_document"."renewal_lead_days" between 0 and 3650));--> statement-breakpoint
CREATE POLICY "renewal_default_tenant_isolation" ON "rcms"."renewal_default" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint

-- Renewal obligations for documents with an expiry date (R8.2, docs/adr/0016).
ALTER TABLE rcms.renewal_default FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.renewal_plan TO rcms_app;
