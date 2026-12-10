ALTER TYPE "rcms"."obligation_origin" ADD VALUE 'regulatory_event';--> statement-breakpoint
CREATE TABLE "rcms"."event_response_default" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" "rcms"."regulatory_event_kind" NOT NULL,
	"days" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "event_response_default_tenant_kind_key" UNIQUE("tenant_id","kind"),
	CONSTRAINT "event_response_default_days_check" CHECK (days between 0 and 365)
);
--> statement-breakpoint
ALTER TABLE "rcms"."event_response_default" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD COLUMN "regulatory_event_id" uuid;--> statement-breakpoint
ALTER TABLE "rcms"."regulatory_event" ADD COLUMN "respond_by_on" date;--> statement-breakpoint
ALTER TABLE "rcms"."event_response_default" ADD CONSTRAINT "event_response_default_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."event_response_default" ADD CONSTRAINT "event_response_default_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_regulatory_event_same_tenant_fk" FOREIGN KEY ("tenant_id","regulatory_event_id") REFERENCES "rcms"."regulatory_event"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "obligation_regulatory_event_live_key" ON "rcms"."obligation" USING btree ("regulatory_event_id") WHERE status <> 'retired' and archived_at is null;--> statement-breakpoint
ALTER TABLE "rcms"."regulatory_event" ADD CONSTRAINT "regulatory_event_respond_by_check" CHECK (respond_by_on is null or respond_by_on >= occurred_on);--> statement-breakpoint
CREATE POLICY "event_response_default_tenant_isolation" ON "rcms"."event_response_default" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "rcms"."event_response_default" FORCE ROW LEVEL SECURITY;
