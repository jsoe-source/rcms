CREATE TYPE "rcms"."notification_kind" AS ENUM('deadline_reminder');--> statement-breakpoint
CREATE TABLE "rcms"."notification" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "rcms"."notification_kind" NOT NULL,
	"obligation_id" uuid NOT NULL,
	"occurrence_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"days_before" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "notification_once_key" UNIQUE("occurrence_id","user_id","kind","days_before")
);
--> statement-breakpoint
ALTER TABLE "rcms"."notification" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."reminder_policy" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"risk_rating" "rcms"."risk_rating" NOT NULL,
	"days_before" integer[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "reminder_policy_tenant_risk_key" UNIQUE("tenant_id","risk_rating"),
	CONSTRAINT "reminder_policy_days" CHECK (cardinality("rcms"."reminder_policy"."days_before") <= 10 and 0 <= all("rcms"."reminder_policy"."days_before") and 365 >= all("rcms"."reminder_policy"."days_before"))
);
--> statement-breakpoint
ALTER TABLE "rcms"."reminder_policy" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD COLUMN "reminder_days" integer[];--> statement-breakpoint
ALTER TABLE "rcms"."occurrence" ADD CONSTRAINT "occurrence_tenant_id_id_key" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "rcms"."notification" ADD CONSTRAINT "notification_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."notification" ADD CONSTRAINT "notification_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."notification" ADD CONSTRAINT "notification_obligation_same_tenant_fk" FOREIGN KEY ("tenant_id","obligation_id") REFERENCES "rcms"."obligation"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."notification" ADD CONSTRAINT "notification_occurrence_same_tenant_fk" FOREIGN KEY ("tenant_id","occurrence_id") REFERENCES "rcms"."occurrence"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."reminder_policy" ADD CONSTRAINT "reminder_policy_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."reminder_policy" ADD CONSTRAINT "reminder_policy_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_user_idx" ON "rcms"."notification" USING btree ("tenant_id","user_id","created_at");--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_reminder_days" CHECK ("rcms"."obligation"."reminder_days" is null or (cardinality("rcms"."obligation"."reminder_days") <= 10 and 0 <= all("rcms"."obligation"."reminder_days") and 365 >= all("rcms"."obligation"."reminder_days")));--> statement-breakpoint
CREATE POLICY "notification_tenant_isolation" ON "rcms"."notification" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "reminder_policy_tenant_isolation" ON "rcms"."reminder_policy" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Deadline reminders (S3.1, docs/adr/0019).
ALTER TABLE rcms.reminder_policy FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.notification FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.notification_kind TO rcms_app;
