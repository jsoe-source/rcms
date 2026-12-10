CREATE TABLE "rcms"."evidence" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"occurrence_id" uuid NOT NULL,
	"description" text,
	"storage_key" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	CONSTRAINT "evidence_storage_key_key" UNIQUE("storage_key")
);
--> statement-breakpoint
ALTER TABLE "rcms"."evidence" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."evidence" ADD CONSTRAINT "evidence_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."evidence" ADD CONSTRAINT "evidence_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."evidence" ADD CONSTRAINT "evidence_archived_by_app_user_id_fk" FOREIGN KEY ("archived_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."evidence" ADD CONSTRAINT "evidence_occurrence_same_tenant_fk" FOREIGN KEY ("tenant_id","occurrence_id") REFERENCES "rcms"."occurrence"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "evidence_occurrence_idx" ON "rcms"."evidence" USING btree ("tenant_id","occurrence_id");--> statement-breakpoint
CREATE POLICY "evidence_tenant_isolation" ON "rcms"."evidence" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Evidence files per deadline (S3.4, docs/adr/0022).
ALTER TABLE rcms.evidence FORCE ROW LEVEL SECURITY;
