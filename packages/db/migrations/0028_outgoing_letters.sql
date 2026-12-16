CREATE TYPE "rcms"."letter_status" AS ENUM('draft', 'final');--> statement-breakpoint
ALTER TYPE "rcms"."ai_suggestion_kind" ADD VALUE 'letter_body';--> statement-breakpoint
CREATE TABLE "rcms"."letter_number_counter" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"last_seq" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "letter_number_counter_key" UNIQUE("tenant_id","legal_entity_id","year"),
	CONSTRAINT "letter_number_counter_seq_check" CHECK ("rcms"."letter_number_counter"."last_seq" >= 1)
);
--> statement-breakpoint
ALTER TABLE "rcms"."letter_number_counter" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."outgoing_letter" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"regulatory_event_id" uuid NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"language" "rcms"."letter_language" NOT NULL,
	"status" "rcms"."letter_status" DEFAULT 'draft' NOT NULL,
	"subject" text NOT NULL,
	"addressee" text NOT NULL,
	"attachment" text,
	"body" text DEFAULT '' NOT NULL,
	"cc" text,
	"signatory_name" text,
	"signatory_title" text,
	"letter_number" text,
	"letter_date" date,
	"number_seq" integer,
	"finalized_at" timestamp with time zone,
	"finalized_by" uuid,
	"ai_suggestion_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "outgoing_letter_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "outgoing_letter_number_key" UNIQUE("tenant_id","legal_entity_id","letter_number"),
	CONSTRAINT "outgoing_letter_final_check" CHECK (("rcms"."outgoing_letter"."status" = 'final') = ("rcms"."outgoing_letter"."letter_number" is not null and "rcms"."outgoing_letter"."letter_date" is not null and "rcms"."outgoing_letter"."finalized_at" is not null)),
	CONSTRAINT "outgoing_letter_lengths" CHECK (length("rcms"."outgoing_letter"."subject") between 1 and 500 and length("rcms"."outgoing_letter"."addressee") between 1 and 1000 and length("rcms"."outgoing_letter"."body") <= 30000)
);
--> statement-breakpoint
ALTER TABLE "rcms"."outgoing_letter" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."letter_template" ADD COLUMN "logo" "bytea";--> statement-breakpoint
ALTER TABLE "rcms"."letter_template" ADD COLUMN "logo_mime_type" text;--> statement-breakpoint
ALTER TABLE "rcms"."letter_number_counter" ADD CONSTRAINT "letter_number_counter_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."letter_number_counter" ADD CONSTRAINT "letter_number_counter_entity_same_tenant_fk" FOREIGN KEY ("tenant_id","legal_entity_id") REFERENCES "rcms"."legal_entity"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."outgoing_letter" ADD CONSTRAINT "outgoing_letter_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."outgoing_letter" ADD CONSTRAINT "outgoing_letter_finalized_by_app_user_id_fk" FOREIGN KEY ("finalized_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."outgoing_letter" ADD CONSTRAINT "outgoing_letter_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."outgoing_letter" ADD CONSTRAINT "outgoing_letter_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."outgoing_letter" ADD CONSTRAINT "outgoing_letter_event_same_tenant_fk" FOREIGN KEY ("tenant_id","regulatory_event_id") REFERENCES "rcms"."regulatory_event"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."outgoing_letter" ADD CONSTRAINT "outgoing_letter_entity_same_tenant_fk" FOREIGN KEY ("tenant_id","legal_entity_id") REFERENCES "rcms"."legal_entity"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."outgoing_letter" ADD CONSTRAINT "outgoing_letter_suggestion_same_tenant_fk" FOREIGN KEY ("tenant_id","ai_suggestion_id") REFERENCES "rcms"."ai_suggestion"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outgoing_letter_event_idx" ON "rcms"."outgoing_letter" USING btree ("tenant_id","regulatory_event_id");--> statement-breakpoint
ALTER TABLE "rcms"."letter_template" ADD CONSTRAINT "letter_template_logo_check" CHECK (("rcms"."letter_template"."logo" is null) = ("rcms"."letter_template"."logo_mime_type" is null) and ("rcms"."letter_template"."logo" is null or octet_length("rcms"."letter_template"."logo") <= 307200));--> statement-breakpoint
CREATE POLICY "letter_number_counter_tenant_isolation" ON "rcms"."letter_number_counter" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "outgoing_letter_tenant_isolation" ON "rcms"."outgoing_letter" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE rcms.outgoing_letter FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.letter_number_counter FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.letter_status TO rcms_app;
