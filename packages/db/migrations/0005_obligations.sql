CREATE TYPE "rcms"."business_day_rule" AS ENUM('keep', 'previous_business_day', 'next_business_day');--> statement-breakpoint
CREATE TYPE "rcms"."obligation_frequency" AS ENUM('once', 'monthly', 'quarterly', 'semiannual', 'annual');--> statement-breakpoint
CREATE TYPE "rcms"."obligation_origin" AS ENUM('manual', 'import', 'ai_confirmed');--> statement-breakpoint
CREATE TYPE "rcms"."obligation_status" AS ENUM('draft', 'active', 'retired');--> statement-breakpoint
CREATE TYPE "rcms"."risk_rating" AS ENUM('low', 'medium', 'high', 'critical');--> statement-breakpoint
CREATE TABLE "rcms"."obligation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"source_document_id" uuid,
	"source_clause_id" uuid,
	"department_id" uuid,
	"pic_user_id" uuid,
	"backup_pic_user_id" uuid,
	"frequency" "rcms"."obligation_frequency" NOT NULL,
	"first_due_on" date,
	"business_day_rule" "rcms"."business_day_rule",
	"risk_rating" "rcms"."risk_rating" NOT NULL,
	"evidence_required" text,
	"status" "rcms"."obligation_status" DEFAULT 'draft' NOT NULL,
	"origin" "rcms"."obligation_origin" DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "obligation_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "obligation_tenant_number_key" UNIQUE("tenant_id","number"),
	CONSTRAINT "obligation_backup_differs_from_pic" CHECK ("rcms"."obligation"."backup_pic_user_id" is null or "rcms"."obligation"."backup_pic_user_id" <> "rcms"."obligation"."pic_user_id"),
	CONSTRAINT "obligation_active_is_complete" CHECK ("rcms"."obligation"."status" <> 'active' or ("rcms"."obligation"."pic_user_id" is not null and "rcms"."obligation"."first_due_on" is not null and "rcms"."obligation"."business_day_rule" is not null)),
	CONSTRAINT "obligation_clause_needs_document" CHECK ("rcms"."obligation"."source_clause_id" is null or "rcms"."obligation"."source_document_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."clause" ADD CONSTRAINT "clause_document_id_id_key" UNIQUE("document_id","id");--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_pic_user_id_app_user_id_fk" FOREIGN KEY ("pic_user_id") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_backup_pic_user_id_app_user_id_fk" FOREIGN KEY ("backup_pic_user_id") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_legal_entity_same_tenant_fk" FOREIGN KEY ("tenant_id","legal_entity_id") REFERENCES "rcms"."legal_entity"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_department_same_tenant_fk" FOREIGN KEY ("tenant_id","department_id") REFERENCES "rcms"."department"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_document_same_tenant_fk" FOREIGN KEY ("tenant_id","source_document_id") REFERENCES "rcms"."source_document"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_clause_same_tenant_fk" FOREIGN KEY ("tenant_id","source_clause_id") REFERENCES "rcms"."clause"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_clause_in_document_fk" FOREIGN KEY ("source_document_id","source_clause_id") REFERENCES "rcms"."clause"("document_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "obligation_tenant_status_idx" ON "rcms"."obligation" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "obligation_pic_idx" ON "rcms"."obligation" USING btree ("pic_user_id");--> statement-breakpoint
CREATE POLICY "obligation_tenant_isolation" ON "rcms"."obligation" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint

ALTER TABLE rcms.obligation FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.obligation_status, rcms.obligation_frequency, rcms.business_day_rule,
  rcms.risk_rating, rcms.obligation_origin TO rcms_app;
