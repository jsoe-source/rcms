CREATE TYPE "rcms"."letter_language" AS ENUM('id', 'en');--> statement-breakpoint
CREATE TABLE "rcms"."letter_template" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"language" "rcms"."letter_language" NOT NULL,
	"letterhead_name" text NOT NULL,
	"letterhead_lines" text,
	"place" text NOT NULL,
	"number_format" text NOT NULL,
	"signatory_name" text,
	"signatory_title" text,
	"closing" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "letter_template_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "letter_template_entity_language_key" UNIQUE("tenant_id","legal_entity_id","language"),
	CONSTRAINT "letter_template_lengths" CHECK (length("rcms"."letter_template"."letterhead_name") between 1 and 200 and length("rcms"."letter_template"."place") between 1 and 100 and length("rcms"."letter_template"."number_format") between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "rcms"."letter_template" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."letter_template" ADD CONSTRAINT "letter_template_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."letter_template" ADD CONSTRAINT "letter_template_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."letter_template" ADD CONSTRAINT "letter_template_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."letter_template" ADD CONSTRAINT "letter_template_entity_same_tenant_fk" FOREIGN KEY ("tenant_id","legal_entity_id") REFERENCES "rcms"."legal_entity"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "letter_template_tenant_isolation" ON "rcms"."letter_template" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE rcms.letter_template FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.letter_language TO rcms_app;
