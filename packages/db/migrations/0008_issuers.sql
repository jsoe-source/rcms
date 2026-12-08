CREATE TYPE "rcms"."issuer_kind" AS ENUM('regulator', 'government', 'counterparty', 'vendor', 'other');--> statement-breakpoint
CREATE TABLE "rcms"."issuer" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"short_name" text,
	"kind" "rcms"."issuer_kind" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "issuer_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "rcms"."issuer" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD COLUMN "issuer_id" uuid;--> statement-breakpoint
ALTER TABLE "rcms"."issuer" ADD CONSTRAINT "issuer_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."issuer" ADD CONSTRAINT "issuer_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issuer_tenant_name_active_key" ON "rcms"."issuer" USING btree ("tenant_id",lower("name")) WHERE archived_at is null;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_issuer_same_tenant_fk" FOREIGN KEY ("tenant_id","issuer_id") REFERENCES "rcms"."issuer"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "source_document_issuer_idx" ON "rcms"."source_document" USING btree ("issuer_id");--> statement-breakpoint
CREATE POLICY "issuer_tenant_isolation" ON "rcms"."issuer" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint

ALTER TABLE rcms.issuer FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON TYPE rcms.issuer_kind TO rcms_app;--> statement-breakpoint
-- Backfill (ADR 0012): each distinct free-text issuer becomes an issuer of kind
-- "other" in its company, and its documents point to it. The id is a UUID v7
-- built in SQL (Postgres 17 has no uuidv7()). The free-text column stays as it was.
INSERT INTO rcms.issuer (id, tenant_id, name, kind)
SELECT
  encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid,
  tenant_id,
  min(btrim(issuer)),
  'other'
FROM rcms.source_document
WHERE issuer IS NOT NULL AND btrim(issuer) <> ''
GROUP BY tenant_id, lower(btrim(issuer));--> statement-breakpoint
UPDATE rcms.source_document d
SET issuer_id = i.id
FROM rcms.issuer i
WHERE i.tenant_id = d.tenant_id
  AND i.archived_at IS NULL
  AND lower(i.name) = lower(btrim(d.issuer))
  AND d.issuer_id IS NULL;
