ALTER TYPE "rcms"."notification_kind" ADD VALUE 'overdue';--> statement-breakpoint
ALTER TYPE "rcms"."notification_kind" ADD VALUE 'escalation_head';--> statement-breakpoint
ALTER TYPE "rcms"."notification_kind" ADD VALUE 'escalation_compliance';--> statement-breakpoint
ALTER TABLE "rcms"."tenant" ADD COLUMN "escalate_head_after_days" integer;--> statement-breakpoint
ALTER TABLE "rcms"."tenant" ADD COLUMN "escalate_compliance_after_days" integer;--> statement-breakpoint
ALTER TABLE "rcms"."notification" ADD COLUMN "days_overdue" integer;--> statement-breakpoint
ALTER TABLE "rcms"."tenant" ADD CONSTRAINT "tenant_escalation_days" CHECK (("rcms"."tenant"."escalate_head_after_days" is null or "rcms"."tenant"."escalate_head_after_days" between 1 and 365) and ("rcms"."tenant"."escalate_compliance_after_days" is null or "rcms"."tenant"."escalate_compliance_after_days" between 1 and 365));