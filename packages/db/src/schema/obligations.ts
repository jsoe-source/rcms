import {
  check,
  date,
  foreignKey,
  index,
  integer,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { archivedAt, createdAt, id } from './columns';
import { clause, documentAttachment, sourceDocument, sourceDocumentKindEnum } from './documents';
import { tenantIsolation } from './policy';
import { rcms } from './rcms';
import { appUser, department, legalEntity, tenant } from './tenancy';

// Values mirror @rcms/core/obligation (a test keeps them in sync).
export const obligationStatusEnum = rcms.enum('obligation_status', ['draft', 'active', 'retired']);
export const frequencyEnum = rcms.enum('obligation_frequency', [
  'once',
  'monthly',
  'quarterly',
  'semiannual',
  'annual',
]);
export const businessDayRuleEnum = rcms.enum('business_day_rule', [
  'keep',
  'previous_business_day',
  'next_business_day',
]);
export const riskRatingEnum = rcms.enum('risk_rating', ['low', 'medium', 'high', 'critical']);
export const obligationOriginEnum = rcms.enum('obligation_origin', [
  'manual',
  'import',
  'ai_confirmed',
  'document_renewal',
]);

/** The unit of control in M1: something the company must do, by when, owned by whom. */
export const obligation = rcms
  .table(
    'obligation',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      /** Per-company running number, shown as OBL-0001. */
      number: integer('number').notNull(),
      legalEntityId: uuid('legal_entity_id').notNull(),
      title: text('title').notNull(),
      description: text('description'),
      sourceDocumentId: uuid('source_document_id'),
      sourceClauseId: uuid('source_clause_id'),
      /** Optional attachment of the source document, for example a report template (R8.3). */
      sourceAttachmentId: uuid('source_attachment_id'),
      departmentId: uuid('department_id'),
      picUserId: uuid('pic_user_id').references(() => appUser.id),
      backupPicUserId: uuid('backup_pic_user_id').references(() => appUser.id),
      frequency: frequencyEnum('frequency').notNull(),
      /** The first (or only) deadline; later ones follow from the frequency (S2.3). */
      firstDueOn: date('first_due_on'),
      businessDayRule: businessDayRuleEnum('business_day_rule'),
      riskRating: riskRatingEnum('risk_rating').notNull(),
      evidenceRequired: text('evidence_required'),
      status: obligationStatusEnum('status').notNull().default('draft'),
      /** Raised when the schedule of an active obligation changes; occurrences belong to one version. */
      scheduleVersion: integer('schedule_version').notNull().default(1),
      origin: obligationOriginEnum('origin').notNull().default('manual'),
      /** Set on the renewal obligation of a document with an expiry date (R8.2). */
      renewalDocumentId: uuid('renewal_document_id'),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      foreignKey({
        name: 'obligation_legal_entity_same_tenant_fk',
        columns: [t.tenantId, t.legalEntityId],
        foreignColumns: [legalEntity.tenantId, legalEntity.id],
      }),
      foreignKey({
        name: 'obligation_department_same_tenant_fk',
        columns: [t.tenantId, t.departmentId],
        foreignColumns: [department.tenantId, department.id],
      }),
      foreignKey({
        name: 'obligation_document_same_tenant_fk',
        columns: [t.tenantId, t.sourceDocumentId],
        foreignColumns: [sourceDocument.tenantId, sourceDocument.id],
      }),
      foreignKey({
        name: 'obligation_clause_same_tenant_fk',
        columns: [t.tenantId, t.sourceClauseId],
        foreignColumns: [clause.tenantId, clause.id],
      }),
      // The clause must come from the obligation's source document.
      foreignKey({
        name: 'obligation_clause_in_document_fk',
        columns: [t.sourceDocumentId, t.sourceClauseId],
        foreignColumns: [clause.documentId, clause.id],
      }),
      foreignKey({
        name: 'obligation_attachment_same_tenant_fk',
        columns: [t.tenantId, t.sourceAttachmentId],
        foreignColumns: [documentAttachment.tenantId, documentAttachment.id],
      }),
      // The attachment must belong to the obligation's source document.
      foreignKey({
        name: 'obligation_attachment_in_document_fk',
        columns: [t.sourceDocumentId, t.sourceAttachmentId],
        foreignColumns: [documentAttachment.documentId, documentAttachment.id],
      }),
      unique('obligation_tenant_id_id_key').on(t.tenantId, t.id),
      unique('obligation_tenant_number_key').on(t.tenantId, t.number),
      check(
        'obligation_backup_differs_from_pic',
        sql`${t.backupPicUserId} is null or ${t.backupPicUserId} <> ${t.picUserId}`,
      ),
      check(
        'obligation_active_is_complete',
        sql`${t.status} <> 'active' or (${t.picUserId} is not null and ${t.firstDueOn} is not null and ${t.businessDayRule} is not null)`,
      ),
      check(
        'obligation_clause_needs_document',
        sql`${t.sourceClauseId} is null or ${t.sourceDocumentId} is not null`,
      ),
      check(
        'obligation_attachment_needs_document',
        sql`${t.sourceAttachmentId} is null or ${t.sourceDocumentId} is not null`,
      ),
      index('obligation_tenant_status_idx').on(t.tenantId, t.status),
      // A document has at most one live renewal obligation (R8.2).
      uniqueIndex('obligation_renewal_document_live_key')
        .on(t.renewalDocumentId)
        .where(sql`status <> 'retired' and archived_at is null`),
      foreignKey({
        name: 'obligation_renewal_document_same_tenant_fk',
        columns: [t.tenantId, t.renewalDocumentId],
        foreignColumns: [sourceDocument.tenantId, sourceDocument.id],
      }),
      index('obligation_pic_idx').on(t.picUserId),
      tenantIsolation('obligation'),
    ],
  )
  .enableRLS();

// Values mirror @rcms/core OCCURRENCE_STATUSES (a test keeps them in sync).
export const occurrenceStatusEnum = rcms.enum('occurrence_status', [
  'open',
  'in_progress',
  'submitted',
  'completed',
  'not_applicable',
  'cancelled',
]);

/** One deadline of an obligation, with its own status (S2.4). */
export const occurrence = rcms
  .table(
    'occurrence',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      obligationId: uuid('obligation_id').notNull(),
      /** The obligation's schedule version this occurrence was generated from. */
      scheduleVersion: integer('schedule_version').notNull(),
      /** Position in the schedule: 0 is the first due date. */
      seq: integer('seq').notNull(),
      /** The date the schedule gives, before the business-day rule. */
      nominalOn: date('nominal_on').notNull(),
      /** The actual due date; null while the holiday list does not cover its year. */
      dueOn: date('due_on'),
      status: occurrenceStatusEnum('status').notNull().default('open'),
      /** Reason given with the latest status change (required to return or waive). */
      statusNote: text('status_note'),
      statusChangedAt: timestamp('status_changed_at', { withTimezone: true }),
      statusChangedBy: uuid('status_changed_by').references(() => appUser.id),
      createdAt: createdAt(),
    },
    (t) => [
      foreignKey({
        name: 'occurrence_obligation_same_tenant_fk',
        columns: [t.tenantId, t.obligationId],
        foreignColumns: [obligation.tenantId, obligation.id],
      }),
      uniqueIndex('occurrence_obligation_version_seq_key').on(
        t.obligationId,
        t.scheduleVersion,
        t.seq,
      ),
      index('occurrence_tenant_due_idx').on(t.tenantId, t.dueOn),
      index('occurrence_obligation_idx').on(t.obligationId),
      tenantIsolation('occurrence'),
    ],
  )
  .enableRLS();

/**
 * Company defaults for renewal obligations, per document type (R8.2): how many
 * days before expiry the renewal is due and the weekend/holiday rule. There is
 * no built-in default; an admin sets them in Settings.
 */
export const renewalDefault = rcms
  .table(
    'renewal_default',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      documentKind: sourceDocumentKindEnum('document_kind').notNull(),
      leadDays: integer('lead_days').notNull(),
      businessDayRule: businessDayRuleEnum('business_day_rule').notNull(),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
    },
    (t) => [
      unique('renewal_default_tenant_kind_key').on(t.tenantId, t.documentKind),
      check('renewal_default_lead_days', sql`${t.leadDays} between 0 and 3650`),
      tenantIsolation('renewal_default'),
    ],
  )
  .enableRLS();
