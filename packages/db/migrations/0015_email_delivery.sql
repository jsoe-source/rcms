CREATE TYPE "rcms"."delivery_channel" AS ENUM('email');--> statement-breakpoint
CREATE TYPE "rcms"."delivery_status" AS ENUM('pending', 'sent', 'failed', 'skipped');--> statement-breakpoint
CREATE TABLE "rcms"."notification_delivery" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"notification_id" uuid NOT NULL,
	"channel" "rcms"."delivery_channel" NOT NULL,
	"status" "rcms"."delivery_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"provider_message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	CONSTRAINT "notification_delivery_once_key" UNIQUE("notification_id","channel")
);
--> statement-breakpoint
ALTER TABLE "rcms"."notification_delivery" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."tenant" ADD COLUMN "email_notifications" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "rcms"."notification" ADD CONSTRAINT "notification_tenant_id_id_key" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "rcms"."notification_delivery" ADD CONSTRAINT "notification_delivery_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."notification_delivery" ADD CONSTRAINT "notification_delivery_notification_same_tenant_fk" FOREIGN KEY ("tenant_id","notification_id") REFERENCES "rcms"."notification"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_delivery_status_idx" ON "rcms"."notification_delivery" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE POLICY "notification_delivery_tenant_isolation" ON "rcms"."notification_delivery" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Email delivery records (S3.3, docs/adr/0021).
ALTER TABLE rcms.notification_delivery FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.delivery_channel, rcms.delivery_status TO rcms_app;
