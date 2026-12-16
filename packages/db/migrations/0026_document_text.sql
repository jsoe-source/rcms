CREATE TYPE "rcms"."text_extraction_method" AS ENUM('pdf_text', 'docx', 'plain_text');--> statement-breakpoint
CREATE TYPE "rcms"."text_extraction_status" AS ENUM('ok', 'partial_scan', 'needs_ocr', 'empty', 'failed');--> statement-breakpoint
CREATE TABLE "rcms"."document_text" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"method" "rcms"."text_extraction_method",
	"status" "rcms"."text_extraction_status" NOT NULL,
	"pages" text[] DEFAULT '{}' NOT NULL,
	"scanned_pages" integer[] DEFAULT '{}' NOT NULL,
	"error_code" text,
	"extracted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"extracted_by" uuid,
	CONSTRAINT "document_text_document_key" UNIQUE("document_id"),
	CONSTRAINT "document_text_shape" CHECK (("rcms"."document_text"."status" = 'failed') = ("rcms"."document_text"."error_code" is not null) and ("rcms"."document_text"."status" = 'failed' or "rcms"."document_text"."method" is not null))
);
--> statement-breakpoint
ALTER TABLE "rcms"."document_text" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."document_text" ADD CONSTRAINT "document_text_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."document_text" ADD CONSTRAINT "document_text_extracted_by_app_user_id_fk" FOREIGN KEY ("extracted_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."document_text" ADD CONSTRAINT "document_text_document_same_tenant_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "rcms"."source_document"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "document_text_tenant_isolation" ON "rcms"."document_text" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE rcms.document_text FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.text_extraction_method TO rcms_app;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.text_extraction_status TO rcms_app;
