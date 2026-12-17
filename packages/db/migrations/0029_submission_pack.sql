ALTER TABLE "rcms"."evidence" ADD CONSTRAINT "evidence_tenant_id_id_key" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TYPE "rcms"."ai_suggestion_kind" ADD VALUE 'required_items';--> statement-breakpoint
CREATE TABLE "rcms"."required_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"obligation_id" uuid NOT NULL,
	"label" text NOT NULL,
	"position" integer NOT NULL,
	"ai_suggestion_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	CONSTRAINT "required_item_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "required_item_label_check" CHECK (length("rcms"."required_item"."label") between 1 and 300)
);
--> statement-breakpoint
ALTER TABLE "rcms"."required_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rcms"."submission_check" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"occurrence_id" uuid NOT NULL,
	"required_item_id" uuid NOT NULL,
	"evidence_id" uuid,
	"note" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	CONSTRAINT "submission_check_note_check" CHECK ("rcms"."submission_check"."note" is null or length("rcms"."submission_check"."note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "rcms"."submission_check" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rcms"."ai_suggestion" DROP CONSTRAINT "ai_suggestion_has_subject";--> statement-breakpoint
ALTER TABLE "rcms"."outgoing_letter" ALTER COLUMN "regulatory_event_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "rcms"."ai_suggestion" ADD COLUMN "obligation_id" uuid;--> statement-breakpoint
ALTER TABLE "rcms"."outgoing_letter" ADD COLUMN "occurrence_id" uuid;--> statement-breakpoint
ALTER TABLE "rcms"."required_item" ADD CONSTRAINT "required_item_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."required_item" ADD CONSTRAINT "required_item_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."required_item" ADD CONSTRAINT "required_item_archived_by_app_user_id_fk" FOREIGN KEY ("archived_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."required_item" ADD CONSTRAINT "required_item_obligation_same_tenant_fk" FOREIGN KEY ("tenant_id","obligation_id") REFERENCES "rcms"."obligation"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."required_item" ADD CONSTRAINT "required_item_suggestion_same_tenant_fk" FOREIGN KEY ("tenant_id","ai_suggestion_id") REFERENCES "rcms"."ai_suggestion"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."submission_check" ADD CONSTRAINT "submission_check_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "rcms"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."submission_check" ADD CONSTRAINT "submission_check_checked_by_app_user_id_fk" FOREIGN KEY ("checked_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."submission_check" ADD CONSTRAINT "submission_check_archived_by_app_user_id_fk" FOREIGN KEY ("archived_by") REFERENCES "rcms"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."submission_check" ADD CONSTRAINT "submission_check_occurrence_same_tenant_fk" FOREIGN KEY ("tenant_id","occurrence_id") REFERENCES "rcms"."occurrence"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."submission_check" ADD CONSTRAINT "submission_check_item_same_tenant_fk" FOREIGN KEY ("tenant_id","required_item_id") REFERENCES "rcms"."required_item"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."submission_check" ADD CONSTRAINT "submission_check_evidence_same_tenant_fk" FOREIGN KEY ("tenant_id","evidence_id") REFERENCES "rcms"."evidence"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "required_item_obligation_idx" ON "rcms"."required_item" USING btree ("tenant_id","obligation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "submission_check_live_key" ON "rcms"."submission_check" USING btree ("occurrence_id","required_item_id") WHERE "rcms"."submission_check"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "submission_check_occurrence_idx" ON "rcms"."submission_check" USING btree ("tenant_id","occurrence_id");--> statement-breakpoint
ALTER TABLE "rcms"."ai_suggestion" ADD CONSTRAINT "ai_suggestion_obligation_same_tenant_fk" FOREIGN KEY ("tenant_id","obligation_id") REFERENCES "rcms"."obligation"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rcms"."outgoing_letter" ADD CONSTRAINT "outgoing_letter_occurrence_same_tenant_fk" FOREIGN KEY ("tenant_id","occurrence_id") REFERENCES "rcms"."occurrence"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_suggestion_obligation_idx" ON "rcms"."ai_suggestion" USING btree ("obligation_id");--> statement-breakpoint
CREATE INDEX "outgoing_letter_occurrence_idx" ON "rcms"."outgoing_letter" USING btree ("tenant_id","occurrence_id");--> statement-breakpoint
ALTER TABLE "rcms"."ai_suggestion" ADD CONSTRAINT "ai_suggestion_has_subject" CHECK ("rcms"."ai_suggestion"."source_document_id" is not null or "rcms"."ai_suggestion"."regulatory_event_id" is not null or "rcms"."ai_suggestion"."obligation_id" is not null);--> statement-breakpoint
ALTER TABLE "rcms"."outgoing_letter" ADD CONSTRAINT "outgoing_letter_subject_check" CHECK (("rcms"."outgoing_letter"."regulatory_event_id" is null) <> ("rcms"."outgoing_letter"."occurrence_id" is null));--> statement-breakpoint
CREATE POLICY "required_item_tenant_isolation" ON "rcms"."required_item" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "submission_check_tenant_isolation" ON "rcms"."submission_check" AS PERMISSIVE FOR ALL TO "rcms_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE rcms.required_item FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rcms.submission_check FORCE ROW LEVEL SECURITY;
