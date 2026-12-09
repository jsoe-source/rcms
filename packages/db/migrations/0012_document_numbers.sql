-- Per-company document numbers, shown as DOC-0001 (R8.4, docs/adr/0018).
ALTER TABLE "rcms"."source_document" ADD COLUMN "number" integer;--> statement-breakpoint
-- Existing documents are numbered in upload order, archived ones included.
UPDATE "rcms"."source_document" d SET "number" = n.rn
FROM (
  SELECT id, row_number() OVER (PARTITION BY tenant_id ORDER BY created_at, id) AS rn
  FROM "rcms"."source_document"
) n
WHERE d.id = n.id;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ALTER COLUMN "number" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "rcms"."source_document" ADD CONSTRAINT "source_document_tenant_number_key" UNIQUE("tenant_id","number");
