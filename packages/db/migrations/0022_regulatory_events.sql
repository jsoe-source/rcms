CREATE TYPE "rcms"."regulatory_event_kind" AS ENUM('query', 'examination', 'letter_in', 'letter_out', 'meeting');--> statement-breakpoint
CREATE TYPE "rcms"."regulatory_event_status" AS ENUM('open', 'waiting_regulator', 'closed');--> statement-breakpoint
CREATE TABLE "rcms"."regulatory_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"kind" "rcms"."regulatory_event_kind" NOT NULL,
	"issuer_id" uuid NOT NULL,
	"title" text NOT NULL,
	"reference_no" text,
	"occurred_on" date NOT NULL,
	"internal_pic_user_id" uuid,
	"regulator_contact" text,
	"description" text,
	"status" "rcms"."regulatory_event_status" DEFAULT 'open' NOT NULL,
	"closed_on" date,
	"parent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "regulatory_event_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "regulatory_event_tenant_number_key" UNIQUE("tenant_id","number"),
	CONSTRAINT "regulatory_event_not_own_parent" CHECK (parent_id is null or parent_id <> id),
	CONSTRAINT "regulatory_event_closed_check" CHECK ((status = 'closed') = (closed_on is not null))
);
--> statement-breakpoint
ALTER TABLE "rcms"."regulatory_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."regulatory_event" ADD CONSTRAINT "regulatory_event_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."regulatory_event" ADD CONSTRAINT "regulatory_event_internal_pic_user_id_app_user_id_fk" FOREIGN KEY ("internal_pic_user_id") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."regulatory_event" ADD CONSTRAINT "regulatory_event_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."regulatory_event" ADD CONSTRAINT "regulatory_event_legal_entity_same_tenant_fk" FOREIGN KEY ("tenant_id","legal_entity_id") REFERENCES "rcms"."legal_entity"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."regulatory_event" ADD CONSTRAINT "regulatory_event_issuer_same_tenant_fk" FOREIGN KEY ("tenant_id","issuer_id") REFERENCES "rcms"."issuer"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."regulatory_event" ADD CONSTRAINT "regulatory_event_parent_same_tenant_fk" FOREIGN KEY ("tenant_id","parent_id") REFERENCES "rcms"."regulatory_event"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "regulatory_event_tenant_occurred_idx" ON "rcms"."regulatory_event" USING btree ("tenant_id","occurred_on");--> statement-breakpoint
CREATE INDEX "regulatory_event_parent_idx" ON "rcms"."regulatory_event" USING btree ("parent_id");--> statement-breakpoint
CREATE POLICY "regulatory_event_tenant_isolation" ON "rcms"."regulatory_event" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE rcms.regulatory_event FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.regulatory_event_kind TO rcms_app;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.regulatory_event_status TO rcms_app;