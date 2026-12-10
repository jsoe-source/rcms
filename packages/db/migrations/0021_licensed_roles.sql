CREATE TABLE "rcms"."licensed_role" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"legal_entity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "licensed_role_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "rcms"."licensed_role" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."licensed_role_requirement" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"certification_type_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "rcms"."licensed_role_requirement" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."role_assignment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"unlicensed_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "role_assignment_dates_check" CHECK (ends_on is null or ends_on >= starts_on)
);
--> statement-breakpoint
ALTER TABLE "rcms"."role_assignment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."licensed_role" ADD CONSTRAINT "licensed_role_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."licensed_role" ADD CONSTRAINT "licensed_role_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."licensed_role" ADD CONSTRAINT "licensed_role_legal_entity_same_tenant_fk" FOREIGN KEY ("tenant_id","legal_entity_id") REFERENCES "rcms"."legal_entity"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."licensed_role_requirement" ADD CONSTRAINT "licensed_role_requirement_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."licensed_role_requirement" ADD CONSTRAINT "licensed_role_requirement_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."licensed_role_requirement" ADD CONSTRAINT "licensed_role_requirement_role_same_tenant_fk" FOREIGN KEY ("tenant_id","role_id") REFERENCES "rcms"."licensed_role"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."licensed_role_requirement" ADD CONSTRAINT "licensed_role_requirement_type_same_tenant_fk" FOREIGN KEY ("tenant_id","certification_type_id") REFERENCES "rcms"."certification_type"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."role_assignment" ADD CONSTRAINT "role_assignment_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."role_assignment" ADD CONSTRAINT "role_assignment_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."role_assignment" ADD CONSTRAINT "role_assignment_person_same_tenant_fk" FOREIGN KEY ("tenant_id","person_id") REFERENCES "rcms"."person"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."role_assignment" ADD CONSTRAINT "role_assignment_role_same_tenant_fk" FOREIGN KEY ("tenant_id","role_id") REFERENCES "rcms"."licensed_role"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "licensed_role_tenant_name_active_key" ON "rcms"."licensed_role" USING btree ("tenant_id",lower("name")) WHERE archived_at is null;--> statement-breakpoint
CREATE UNIQUE INDEX "licensed_role_requirement_active_key" ON "rcms"."licensed_role_requirement" USING btree ("role_id","certification_type_id") WHERE archived_at is null;--> statement-breakpoint
CREATE UNIQUE INDEX "role_assignment_open_key" ON "rcms"."role_assignment" USING btree ("person_id","role_id") WHERE ends_on is null and archived_at is null;--> statement-breakpoint
CREATE INDEX "role_assignment_role_idx" ON "rcms"."role_assignment" USING btree ("tenant_id","role_id");--> statement-breakpoint
CREATE POLICY "licensed_role_tenant_isolation" ON "rcms"."licensed_role" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "licensed_role_requirement_tenant_isolation" ON "rcms"."licensed_role_requirement" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "role_assignment_tenant_isolation" ON "rcms"."role_assignment" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE rcms.licensed_role FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.licensed_role_requirement FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.role_assignment FORCE ROW LEVEL SECURITY;