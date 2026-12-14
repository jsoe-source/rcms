CREATE TYPE "rcms"."ai_feature" AS ENUM('clause_splitting', 'obligation_extraction', 'letter_summary', 'letter_drafting', 'submission_pack');--> statement-breakpoint
CREATE TYPE "rcms"."ai_provider" AS ENUM('anthropic', 'openai_compatible');--> statement-breakpoint
CREATE TYPE "rcms"."ai_call_status" AS ENUM('ok', 'refused', 'invalid_output', 'error', 'over_cap');--> statement-breakpoint
CREATE TYPE "rcms"."ai_suggestion_kind" AS ENUM('clause_boundary', 'obligation', 'letter_summary');--> statement-breakpoint
CREATE TYPE "rcms"."ai_suggestion_status" AS ENUM('pending', 'accepted', 'rejected');--> statement-breakpoint
CREATE TABLE "rcms"."ai_call" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"prompt_version" integer NOT NULL,
	"provider" "rcms"."ai_provider" NOT NULL,
	"model" text NOT NULL,
	"status" "rcms"."ai_call_status" NOT NULL,
	"error_code" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	"masked_items" integer DEFAULT 0 NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "ai_call_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "ai_call_counts_not_negative" CHECK ("rcms"."ai_call"."input_tokens" >= 0 and "rcms"."ai_call"."output_tokens" >= 0 and "rcms"."ai_call"."cost_micro_usd" >= 0 and "rcms"."ai_call"."masked_items" >= 0 and "rcms"."ai_call"."duration_ms" >= 0)
);
--> statement-breakpoint
ALTER TABLE "rcms"."ai_call" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."ai_suggestion" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" "rcms"."ai_suggestion_kind" NOT NULL,
	"ai_call_id" uuid NOT NULL,
	"source_document_id" uuid,
	"clause_id" uuid,
	"regulatory_event_id" uuid,
	"payload" jsonb NOT NULL,
	"status" "rcms"."ai_suggestion_status" DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"result_entity_type" text,
	"result_entity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "ai_suggestion_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "ai_suggestion_has_subject" CHECK ("rcms"."ai_suggestion"."source_document_id" is not null or "rcms"."ai_suggestion"."regulatory_event_id" is not null),
	CONSTRAINT "ai_suggestion_decision_check" CHECK (("rcms"."ai_suggestion"."status" = 'pending') = ("rcms"."ai_suggestion"."decided_at" is null and "rcms"."ai_suggestion"."decided_by" is null))
);
--> statement-breakpoint
ALTER TABLE "rcms"."ai_suggestion" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."tenant" ADD COLUMN "ai_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "rcms"."tenant" ADD COLUMN "ai_provider" "rcms"."ai_provider";--> statement-breakpoint
ALTER TABLE "rcms"."tenant" ADD COLUMN "ai_model" text;--> statement-breakpoint
ALTER TABLE "rcms"."tenant" ADD COLUMN "ai_features" "rcms"."ai_feature"[] DEFAULT '{}'::rcms.ai_feature[] NOT NULL;--> statement-breakpoint
ALTER TABLE "rcms"."tenant" ADD COLUMN "ai_monthly_cap_micro_usd" bigint;--> statement-breakpoint
ALTER TABLE "rcms"."ai_call" ADD CONSTRAINT "ai_call_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."ai_call" ADD CONSTRAINT "ai_call_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."ai_suggestion" ADD CONSTRAINT "ai_suggestion_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."ai_suggestion" ADD CONSTRAINT "ai_suggestion_decided_by_app_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."ai_suggestion" ADD CONSTRAINT "ai_suggestion_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."ai_suggestion" ADD CONSTRAINT "ai_suggestion_call_same_tenant_fk" FOREIGN KEY ("tenant_id","ai_call_id") REFERENCES "rcms"."ai_call"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."ai_suggestion" ADD CONSTRAINT "ai_suggestion_document_same_tenant_fk" FOREIGN KEY ("tenant_id","source_document_id") REFERENCES "rcms"."source_document"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."ai_suggestion" ADD CONSTRAINT "ai_suggestion_clause_same_tenant_fk" FOREIGN KEY ("tenant_id","clause_id") REFERENCES "rcms"."clause"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."ai_suggestion" ADD CONSTRAINT "ai_suggestion_event_same_tenant_fk" FOREIGN KEY ("tenant_id","regulatory_event_id") REFERENCES "rcms"."regulatory_event"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_call_tenant_created_idx" ON "rcms"."ai_call" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_suggestion_tenant_status_idx" ON "rcms"."ai_suggestion" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "ai_suggestion_document_idx" ON "rcms"."ai_suggestion" USING btree ("source_document_id");--> statement-breakpoint
CREATE INDEX "ai_suggestion_event_idx" ON "rcms"."ai_suggestion" USING btree ("regulatory_event_id");--> statement-breakpoint
ALTER TABLE "rcms"."tenant" ADD CONSTRAINT "tenant_ai_settings" CHECK ((not "rcms"."tenant"."ai_enabled" or ("rcms"."tenant"."ai_provider" is not null and "rcms"."tenant"."ai_model" is not null and "rcms"."tenant"."ai_monthly_cap_micro_usd" is not null)) and ("rcms"."tenant"."ai_monthly_cap_micro_usd" is null or "rcms"."tenant"."ai_monthly_cap_micro_usd" >= 0));--> statement-breakpoint
CREATE POLICY "ai_call_tenant_isolation" ON "rcms"."ai_call" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ai_suggestion_tenant_isolation" ON "rcms"."ai_suggestion" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE rcms.ai_call FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.ai_suggestion FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.ai_provider TO rcms_app;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.ai_feature TO rcms_app;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.ai_call_status TO rcms_app;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.ai_suggestion_kind TO rcms_app;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.ai_suggestion_status TO rcms_app;
