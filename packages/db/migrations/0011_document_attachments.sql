CREATE TABLE "rcms"."attachment_type" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"expected_for" "rcms"."source_document_kind"[] DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "attachment_type_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "rcms"."attachment_type" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."document_attachment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"attachment_type_id" uuid NOT NULL,
	"title" text,
	"reference" text,
	"issued_on" date,
	"storage_key" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "document_attachment_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "document_attachment_document_id_id_key" UNIQUE("document_id","id"),
	CONSTRAINT "document_attachment_storage_key_key" UNIQUE("storage_key")
);
--> statement-breakpoint
ALTER TABLE "rcms"."document_attachment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD COLUMN "source_attachment_id" uuid;--> statement-breakpoint
ALTER TABLE "rcms"."attachment_type" ADD CONSTRAINT "attachment_type_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."attachment_type" ADD CONSTRAINT "attachment_type_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."document_attachment" ADD CONSTRAINT "document_attachment_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."document_attachment" ADD CONSTRAINT "document_attachment_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."document_attachment" ADD CONSTRAINT "document_attachment_document_same_tenant_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "rcms"."source_document"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."document_attachment" ADD CONSTRAINT "document_attachment_type_same_tenant_fk" FOREIGN KEY ("tenant_id","attachment_type_id") REFERENCES "rcms"."attachment_type"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attachment_type_tenant_name_active_key" ON "rcms"."attachment_type" USING btree ("tenant_id",lower("name")) WHERE archived_at is null;--> statement-breakpoint
CREATE INDEX "document_attachment_document_idx" ON "rcms"."document_attachment" USING btree ("document_id");--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_attachment_same_tenant_fk" FOREIGN KEY ("tenant_id","source_attachment_id") REFERENCES "rcms"."document_attachment"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_attachment_in_document_fk" FOREIGN KEY ("source_document_id","source_attachment_id") REFERENCES "rcms"."document_attachment"("document_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_attachment_needs_document" CHECK ("rcms"."obligation"."source_attachment_id" is null or "rcms"."obligation"."source_document_id" is not null);--> statement-breakpoint
CREATE POLICY "attachment_type_tenant_isolation" ON "rcms"."attachment_type" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "document_attachment_tenant_isolation" ON "rcms"."document_attachment" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Document attachments (R8.3, docs/adr/0017).
ALTER TABLE rcms.attachment_type FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.document_attachment FORCE ROW LEVEL SECURITY;
