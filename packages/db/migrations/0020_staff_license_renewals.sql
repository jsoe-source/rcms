ALTER TYPE "rcms"."obligation_origin" ADD VALUE 'staff_license_renewal';--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD COLUMN "renewal_staff_license_id" uuid;--> statement-breakpoint
ALTER TABLE "rcms"."certification_type" ADD COLUMN "renewal_lead_days" integer;--> statement-breakpoint
ALTER TABLE "rcms"."certification_type" ADD COLUMN "renewal_business_day_rule" "rcms"."business_day_rule";--> statement-breakpoint
ALTER TABLE "rcms"."staff_license" ADD COLUMN "renewal_plan" "rcms"."renewal_plan";--> statement-breakpoint
ALTER TABLE "rcms"."staff_license" ADD COLUMN "renewal_lead_days" integer;--> statement-breakpoint
ALTER TABLE "rcms"."staff_license" ADD COLUMN "no_renewal_reason" text;--> statement-breakpoint
ALTER TABLE "rcms"."staff_license" ADD CONSTRAINT "staff_license_tenant_id_id_key" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "rcms"."obligation" ADD CONSTRAINT "obligation_renewal_staff_license_same_tenant_fk" FOREIGN KEY ("tenant_id","renewal_staff_license_id") REFERENCES "rcms"."staff_license"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "obligation_renewal_staff_license_live_key" ON "rcms"."obligation" USING btree ("renewal_staff_license_id") WHERE status <> 'retired' and archived_at is null;--> statement-breakpoint
ALTER TABLE "rcms"."certification_type" ADD CONSTRAINT "certification_type_renewal_lead_days_check" CHECK (renewal_lead_days is null or renewal_lead_days between 0 and 3650);--> statement-breakpoint
ALTER TABLE "rcms"."staff_license" ADD CONSTRAINT "staff_license_renewal_check" CHECK ((renewal_plan is distinct from 'not_renewed' or no_renewal_reason is not null) and (renewal_lead_days is null or renewal_lead_days between 0 and 3650));