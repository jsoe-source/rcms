CREATE TABLE "rcms"."event_file" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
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
	CONSTRAINT "event_file_storage_key_key" UNIQUE("storage_key")
);
--> statement-breakpoint
ALTER TABLE "rcms"."event_file" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."event_file" ADD CONSTRAINT "event_file_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."event_file" ADD CONSTRAINT "event_file_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."event_file" ADD CONSTRAINT "event_file_archived_by_app_user_id_fk" FOREIGN KEY ("archived_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."event_file" ADD CONSTRAINT "event_file_event_same_tenant_fk" FOREIGN KEY ("tenant_id","event_id") REFERENCES "rcms"."regulatory_event"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_file_event_idx" ON "rcms"."event_file" USING btree ("tenant_id","event_id");--> statement-breakpoint
CREATE POLICY "event_file_tenant_isolation" ON "rcms"."event_file" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "rcms"."event_file" FORCE ROW LEVEL SECURITY;
