CREATE TABLE "rcms"."certification_type" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"issuer_id" uuid,
	"cpd_hours_per_year" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "certification_type_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "certification_type_cpd_hours_check" CHECK (cpd_hours_per_year is null or cpd_hours_per_year between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "rcms"."certification_type" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."person" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"employee_no" text,
	"position" text,
	"legal_entity_id" uuid,
	"department_id" uuid,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "person_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "rcms"."person" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."staff_license" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"certification_type_id" uuid NOT NULL,
	"license_number" text,
	"issued_on" date,
	"expires_on" date,
	"storage_key" text,
	"file_name" text,
	"mime_type" text,
	"size_bytes" bigint,
	"sha256" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "staff_license_storage_key_key" UNIQUE("storage_key"),
	CONSTRAINT "staff_license_dates_check" CHECK (issued_on is null or expires_on is null or expires_on >= issued_on),
	CONSTRAINT "staff_license_file_check" CHECK ((storage_key is null) = (file_name is null) and (storage_key is null) = (sha256 is null))
);
--> statement-breakpoint
ALTER TABLE "rcms"."staff_license" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."training_record" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"title" text NOT NULL,
	"provider" text,
	"completed_on" date NOT NULL,
	"hours_tenths" integer DEFAULT 0 NOT NULL,
	"certification_type_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "training_record_hours_check" CHECK (hours_tenths between 0 and 10000)
);
--> statement-breakpoint
ALTER TABLE "rcms"."training_record" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."certification_type" ADD CONSTRAINT "certification_type_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."certification_type" ADD CONSTRAINT "certification_type_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."certification_type" ADD CONSTRAINT "certification_type_issuer_same_tenant_fk" FOREIGN KEY ("tenant_id","issuer_id") REFERENCES "rcms"."issuer"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."person" ADD CONSTRAINT "person_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."person" ADD CONSTRAINT "person_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."person" ADD CONSTRAINT "person_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."person" ADD CONSTRAINT "person_legal_entity_same_tenant_fk" FOREIGN KEY ("tenant_id","legal_entity_id") REFERENCES "rcms"."legal_entity"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."person" ADD CONSTRAINT "person_department_same_tenant_fk" FOREIGN KEY ("tenant_id","department_id") REFERENCES "rcms"."department"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."staff_license" ADD CONSTRAINT "staff_license_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."staff_license" ADD CONSTRAINT "staff_license_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."staff_license" ADD CONSTRAINT "staff_license_person_same_tenant_fk" FOREIGN KEY ("tenant_id","person_id") REFERENCES "rcms"."person"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."staff_license" ADD CONSTRAINT "staff_license_type_same_tenant_fk" FOREIGN KEY ("tenant_id","certification_type_id") REFERENCES "rcms"."certification_type"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."training_record" ADD CONSTRAINT "training_record_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."training_record" ADD CONSTRAINT "training_record_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."training_record" ADD CONSTRAINT "training_record_person_same_tenant_fk" FOREIGN KEY ("tenant_id","person_id") REFERENCES "rcms"."person"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."training_record" ADD CONSTRAINT "training_record_type_same_tenant_fk" FOREIGN KEY ("tenant_id","certification_type_id") REFERENCES "rcms"."certification_type"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "certification_type_tenant_name_active_key" ON "rcms"."certification_type" USING btree ("tenant_id",lower("name")) WHERE archived_at is null;--> statement-breakpoint
CREATE UNIQUE INDEX "person_tenant_user_active_key" ON "rcms"."person" USING btree ("tenant_id","user_id") WHERE archived_at is null and user_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "person_tenant_employee_no_active_key" ON "rcms"."person" USING btree ("tenant_id",lower("employee_no")) WHERE archived_at is null and employee_no is not null;--> statement-breakpoint
CREATE INDEX "staff_license_person_idx" ON "rcms"."staff_license" USING btree ("tenant_id","person_id");--> statement-breakpoint
CREATE INDEX "training_record_person_idx" ON "rcms"."training_record" USING btree ("tenant_id","person_id");--> statement-breakpoint
CREATE POLICY "certification_type_tenant_isolation" ON "rcms"."certification_type" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "person_tenant_isolation" ON "rcms"."person" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "staff_license_tenant_isolation" ON "rcms"."staff_license" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "training_record_tenant_isolation" ON "rcms"."training_record" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Licensed people (S4.2, docs/adr/0024).
ALTER TABLE rcms.person FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.certification_type FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.staff_license FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.training_record FORCE ROW LEVEL SECURITY;
