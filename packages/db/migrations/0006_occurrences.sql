CREATE TYPE "rcms"."collective_leave_policy" AS ENUM('non_business_day', 'business_day');--> statement-breakpoint
CREATE TYPE "rcms"."occurrence_status" AS ENUM('open', 'in_progress', 'submitted', 'completed', 'not_applicable', 'cancelled');--> statement-breakpoint
CREATE TABLE "rcms"."occurrence" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"obligation_id" uuid NOT NULL,
	"schedule_version" integer NOT NULL,
	"seq" integer NOT NULL,
	"nominal_on" date NOT NULL,
	"due_on" date,
	"status" "rcms"."occurrence_status" DEFAULT 'open' NOT NULL,
	"status_note" text,
	"status_changed_at" timestamp with time zone,
	"status_changed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rcms"."occurrence" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."tenant" ADD COLUMN "collective_leave_policy" "rcms"."collective_leave_policy";--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD COLUMN "schedule_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "rcms"."occurrence" ADD CONSTRAINT "occurrence_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."occurrence" ADD CONSTRAINT "occurrence_status_changed_by_app_user_id_fk" FOREIGN KEY ("status_changed_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."occurrence" ADD CONSTRAINT "occurrence_obligation_same_tenant_fk" FOREIGN KEY ("tenant_id","obligation_id") REFERENCES "rcms"."obligation"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "occurrence_obligation_version_seq_key" ON "rcms"."occurrence" USING btree ("obligation_id","schedule_version","seq");--> statement-breakpoint
CREATE INDEX "occurrence_tenant_due_idx" ON "rcms"."occurrence" USING btree ("tenant_id","due_on");--> statement-breakpoint
CREATE INDEX "occurrence_obligation_idx" ON "rcms"."occurrence" USING btree ("obligation_id");--> statement-breakpoint
CREATE POLICY "occurrence_tenant_isolation" ON "rcms"."occurrence" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint

ALTER TABLE rcms.occurrence FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.collective_leave_policy, rcms.occurrence_status TO rcms_app;
