import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { aiSuggestion } from './ai';
import { archivedAt, createdAt, id } from './columns';
import { evidence, obligation, occurrence } from './obligations';
import { tenantIsolation } from './policy';
import { rcms } from './rcms';
import { appUser, tenant } from './tenancy';

/**
 * What a submission for an obligation must contain (S8.3, ADR 0039), such as
 * "Laporan bulanan, format Excel" or "Surat pengantar bertanda tangan
 * direksi". Typed by a person, or accepted from an AI suggestion. Archived,
 * never deleted.
 */
export const requiredItem = rcms
  .table(
    'required_item',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      obligationId: uuid('obligation_id').notNull(),
      label: text('label').notNull(),
      position: integer('position').notNull(),
      /** The AI suggestion it was accepted from, if any. */
      aiSuggestionId: uuid('ai_suggestion_id'),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
      archivedBy: uuid('archived_by').references(() => appUser.id),
    },
    (t) => [
      unique('required_item_tenant_id_id_key').on(t.tenantId, t.id),
      foreignKey({
        name: 'required_item_obligation_same_tenant_fk',
        columns: [t.tenantId, t.obligationId],
        foreignColumns: [obligation.tenantId, obligation.id],
      }),
      foreignKey({
        name: 'required_item_suggestion_same_tenant_fk',
        columns: [t.tenantId, t.aiSuggestionId],
        foreignColumns: [aiSuggestion.tenantId, aiSuggestion.id],
      }),
      check('required_item_label_check', sql`length(${t.label}) between 1 and 300`),
      index('required_item_obligation_idx').on(t.tenantId, t.obligationId),
      tenantIsolation('required_item'),
    ],
  )
  .enableRLS();

/**
 * One required item ticked as ready for one deadline (S8.3), optionally
 * pointing at the evidence file that covers it. Unticking archives the row,
 * so the history of who ticked what stays.
 */
export const submissionCheck = rcms
  .table(
    'submission_check',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      occurrenceId: uuid('occurrence_id').notNull(),
      requiredItemId: uuid('required_item_id').notNull(),
      evidenceId: uuid('evidence_id'),
      note: text('note'),
      checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
      checkedBy: uuid('checked_by').references(() => appUser.id),
      archivedAt: archivedAt(),
      archivedBy: uuid('archived_by').references(() => appUser.id),
    },
    (t) => [
      foreignKey({
        name: 'submission_check_occurrence_same_tenant_fk',
        columns: [t.tenantId, t.occurrenceId],
        foreignColumns: [occurrence.tenantId, occurrence.id],
      }),
      foreignKey({
        name: 'submission_check_item_same_tenant_fk',
        columns: [t.tenantId, t.requiredItemId],
        foreignColumns: [requiredItem.tenantId, requiredItem.id],
      }),
      foreignKey({
        name: 'submission_check_evidence_same_tenant_fk',
        columns: [t.tenantId, t.evidenceId],
        foreignColumns: [evidence.tenantId, evidence.id],
      }),
      check('submission_check_note_check', sql`${t.note} is null or length(${t.note}) <= 500`),
      uniqueIndex('submission_check_live_key')
        .on(t.occurrenceId, t.requiredItemId)
        .where(sql`${t.archivedAt} is null`),
      index('submission_check_occurrence_idx').on(t.tenantId, t.occurrenceId),
      tenantIsolation('submission_check'),
    ],
  )
  .enableRLS();
