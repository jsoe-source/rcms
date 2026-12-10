DROP POLICY "training_record_tenant_isolation" ON "rcms"."training_record" CASCADE;--> statement-breakpoint
DROP TABLE "rcms"."training_record" CASCADE;--> statement-breakpoint
ALTER TABLE "rcms"."certification_type" DROP CONSTRAINT "certification_type_cpd_hours_check";--> statement-breakpoint
ALTER TABLE "rcms"."certification_type" DROP COLUMN "cpd_hours_per_year";