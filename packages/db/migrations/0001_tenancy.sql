CREATE SCHEMA "rcms";
--> statement-breakpoint
CREATE TYPE "rcms"."member_role" AS ENUM('admin', 'compliance', 'pic', 'viewer', 'auditor');--> statement-breakpoint
CREATE TYPE "rcms"."sector" AS ENUM('multifinance', 'insurance', 'securities', 'bank', 'listed_company', 'other');--> statement-breakpoint
CREATE TABLE "rcms"."app_user" (
	"id" uuid PRIMARY KEY NOT NULL,
	"auth_user_id" uuid,
	"email" text NOT NULL,
	"full_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "app_user_auth_user_id_unique" UNIQUE("auth_user_id")
);
--> statement-breakpoint
ALTER TABLE "rcms"."app_user" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."department" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"name" text NOT NULL,
	"head_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "department_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "department_entity_name_key" UNIQUE("legal_entity_id","name")
);
--> statement-breakpoint
ALTER TABLE "rcms"."department" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."legal_entity" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sector" "rcms"."sector" NOT NULL,
	"regulators" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "legal_entity_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "rcms"."legal_entity" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."membership" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "rcms"."member_role" NOT NULL,
	"department_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "membership_tenant_user_key" UNIQUE("tenant_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "rcms"."membership" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."tenant" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"plan" text DEFAULT 'prototype' NOT NULL,
	"data_region" text DEFAULT 'ap-southeast-1' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "tenant_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "rcms"."tenant" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."department" ADD CONSTRAINT "department_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."department" ADD CONSTRAINT "department_head_user_id_app_user_id_fk" FOREIGN KEY ("head_user_id") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."department" ADD CONSTRAINT "department_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."department" ADD CONSTRAINT "department_legal_entity_same_tenant_fk" FOREIGN KEY ("tenant_id","legal_entity_id") REFERENCES "rcms"."legal_entity"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."legal_entity" ADD CONSTRAINT "legal_entity_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."legal_entity" ADD CONSTRAINT "legal_entity_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."membership" ADD CONSTRAINT "membership_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."membership" ADD CONSTRAINT "membership_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."membership" ADD CONSTRAINT "membership_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."membership" ADD CONSTRAINT "membership_department_same_tenant_fk" FOREIGN KEY ("tenant_id","department_id") REFERENCES "rcms"."department"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."tenant" ADD CONSTRAINT "tenant_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_user_email_lower_key" ON "rcms"."app_user" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "department_tenant_idx" ON "rcms"."department" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "legal_entity_tenant_idx" ON "rcms"."legal_entity" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "membership_user_idx" ON "rcms"."membership" USING btree ("user_id");--> statement-breakpoint
CREATE POLICY "app_user_visible_to_tenant_members" ON "rcms"."app_user" AS PERMISSIVE FOR SELECT TO "rcms_app" USING (exists (select 1 from rcms.membership m where m.user_id = "rcms"."app_user"."id"));--> statement-breakpoint
CREATE POLICY "app_user_insert" ON "rcms"."app_user" AS PERMISSIVE FOR INSERT TO "rcms_app" WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "app_user_update_by_tenant_members" ON "rcms"."app_user" AS PERMISSIVE FOR UPDATE TO "rcms_app" USING (exists (select 1 from rcms.membership m where m.user_id = "rcms"."app_user"."id")) WITH CHECK (exists (select 1 from rcms.membership m where m.user_id = "rcms"."app_user"."id"));--> statement-breakpoint
CREATE POLICY "department_tenant_isolation" ON "rcms"."department" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "legal_entity_tenant_isolation" ON "rcms"."legal_entity" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "membership_tenant_isolation" ON "rcms"."membership" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_select_own" ON "rcms"."tenant" AS PERMISSIVE FOR SELECT TO "rcms_app" USING ("rcms"."tenant"."id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_update_own" ON "rcms"."tenant" AS PERMISSIVE FOR UPDATE TO "rcms_app" USING ("rcms"."tenant"."id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("rcms"."tenant"."id" = nullif(current_setting('app.tenant_id', true), '')::uuid);