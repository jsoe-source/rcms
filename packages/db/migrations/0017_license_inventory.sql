CREATE TABLE "rcms"."license_type" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "license_type_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "rcms"."license_type" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD COLUMN "license_type_id" uuid;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD COLUMN "license_scope" text;--> statement-breakpoint
ALTER TABLE "rcms"."license_type" ADD CONSTRAINT "license_type_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."license_type" ADD CONSTRAINT "license_type_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "license_type_tenant_name_active_key" ON "rcms"."license_type" USING btree ("tenant_id",lower("name")) WHERE archived_at is null;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_license_type_same_tenant_fk" FOREIGN KEY ("tenant_id","license_type_id") REFERENCES "rcms"."license_type"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_license_fields_check" CHECK (kind = 'license' or (license_type_id is null and license_scope is null));--> statement-breakpoint
CREATE POLICY "license_type_tenant_isolation" ON "rcms"."license_type" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- License inventory (S4.1, docs/adr/0023).
ALTER TABLE rcms.license_type FORCE ROW LEVEL SECURITY;
