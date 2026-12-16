import {
  check,
  date,
  foreignKey,
  index,
  bigint,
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
import { businessDayRuleEnum } from './enums';
import { regulatoryEvent } from './events';
import { staffLicense } from './people';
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
// Defined in ./enums so the people schema can use it without an import cycle.
export { businessDayRuleEnum } from './enums';
export const riskRatingEnum = rcms.enum('risk_rating', ['low', 'medium', 'high', 'critical']);
export const obligationOriginEnum = rcms.enum('obligation_origin', [
  'manual',
  'import',
  'ai_confirmed',
  'document_renewal',
  'staff_license_renewal',
  'regulatory_event',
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
      /**
       * Days before each due date to remind the PIC (S3.1). Null means the
       * company default for the risk rating; an empty list means no reminders.
       */
      reminderDays: integer('reminder_days').array(),
      evidenceRequired: text('evidence_required'),
      status: obligationStatusEnum('status').notNull().default('draft'),
      /** Raised when the schedule of an active obligation changes; occurrences belong to one version. */
      scheduleVersion: integer('schedule_version').notNull().default(1),
      origin: obligationOriginEnum('origin').notNull().default('manual'),
      /** Set on the renewal obligation of a document with an expiry date (R8.2). */
      renewalDocumentId: uuid('renewal_document_id'),
      /** Set on the renewal obligation of a staff license with an expiry date (S4.2). */
      renewalStaffLicenseId: uuid('renewal_staff_license_id'),
      /** Set on the response obligation of a regulatory event with a deadline (S5.2). */
      regulatoryEventId: uuid('regulatory_event_id'),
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
      check(
        'obligation_reminder_days',
        sql`${t.reminderDays} is null or (cardinality(${t.reminderDays}) <= 10 and 0 <= all(${t.reminderDays}) and 365 >= all(${t.reminderDays}))`,
      ),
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
      // A staff license has at most one live renewal obligation (S4.2).
      uniqueIndex('obligation_renewal_staff_license_live_key')
        .on(t.renewalStaffLicenseId)
        .where(sql`status <> 'retired' and archived_at is null`),
      foreignKey({
        name: 'obligation_renewal_staff_license_same_tenant_fk',
        columns: [t.tenantId, t.renewalStaffLicenseId],
        foreignColumns: [staffLicense.tenantId, staffLicense.id],
      }),
      // A regulatory event has at most one live response obligation (S5.2).
      uniqueIndex('obligation_regulatory_event_live_key')
        .on(t.regulatoryEventId)
        .where(sql`status <> 'retired' and archived_at is null`),
      foreignKey({
        name: 'obligation_regulatory_event_same_tenant_fk',
        columns: [t.tenantId, t.regulatoryEventId],
        foreignColumns: [regulatoryEvent.tenantId, regulatoryEvent.id],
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
      unique('occurrence_tenant_id_id_key').on(t.tenantId, t.id),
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

/**
 * Company reminder schedule per risk rating (S3.1): days before each due date
 * to remind the PIC and backup. No built-in values; an admin sets them in
 * Settings, and an obligation can override them.
 */
export const reminderPolicy = rcms
  .table(
    'reminder_policy',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      riskRating: riskRatingEnum('risk_rating').notNull(),
      daysBefore: integer('days_before').array().notNull(),
      createdAt: createdAt(),
      updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
      updatedBy: uuid('updated_by').references(() => appUser.id),
    },
    (t) => [
      unique('reminder_policy_tenant_risk_key').on(t.tenantId, t.riskRating),
      check(
        'reminder_policy_days',
        sql`cardinality(${t.daysBefore}) <= 10 and 0 <= all(${t.daysBefore}) and 365 >= all(${t.daysBefore})`,
      ),
      tenantIsolation('reminder_policy'),
    ],
  )
  .enableRLS();

export const notificationKindEnum = rcms.enum('notification_kind', [
  'deadline_reminder',
  // Overdue escalation steps (S3.2): PIC and backup, department head, compliance team.
  'overdue',
  'escalation_head',
  'escalation_compliance',
]);

/**
 * In-app notifications (S3.1; email delivery records come in S3.3). The
 * unique key makes each reminder go out exactly once per person, deadline
 * and offset, however often the daily job runs.
 */
export const notification = rcms
  .table(
    'notification',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      userId: uuid('user_id')
        .notNull()
        .references(() => appUser.id),
      kind: notificationKindEnum('kind').notNull(),
      obligationId: uuid('obligation_id').notNull(),
      occurrenceId: uuid('occurrence_id').notNull(),
      /** The due date the reminder was about, as it was when sent. */
      dueOn: date('due_on').notNull(),
      /** Reminders: days before the due date. Escalations: 0 (each step is sent once). */
      daysBefore: integer('days_before').notNull(),
      /** Escalations: how many days overdue the deadline was when sent. */
      daysOverdue: integer('days_overdue'),
      createdAt: createdAt(),
      readAt: timestamp('read_at', { withTimezone: true }),
    },
    (t) => [
      foreignKey({
        name: 'notification_obligation_same_tenant_fk',
        columns: [t.tenantId, t.obligationId],
        foreignColumns: [obligation.tenantId, obligation.id],
      }),
      foreignKey({
        name: 'notification_occurrence_same_tenant_fk',
        columns: [t.tenantId, t.occurrenceId],
        foreignColumns: [occurrence.tenantId, occurrence.id],
      }),
      unique('notification_once_key').on(t.occurrenceId, t.userId, t.kind, t.daysBefore),
      unique('notification_tenant_id_id_key').on(t.tenantId, t.id),
      index('notification_user_idx').on(t.tenantId, t.userId, t.createdAt),
      tenantIsolation('notification'),
    ],
  )
  .enableRLS();

export const deliveryChannelEnum = rcms.enum('delivery_channel', ['email']);
export const deliveryStatusEnum = rcms.enum('delivery_status', [
  'pending',
  'sent',
  'failed',
  'skipped',
]);

/**
 * Delivery record of a notification on an outside channel (S3.3, ADR 0021):
 * one row per notification and channel, with attempts and the outcome.
 * Errors are stored as a short code only, never addresses or message text.
 */
export const notificationDelivery = rcms
  .table(
    'notification_delivery',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      notificationId: uuid('notification_id').notNull(),
      channel: deliveryChannelEnum('channel').notNull(),
      status: deliveryStatusEnum('status').notNull().default('pending'),
      attempts: integer('attempts').notNull().default(0),
      lastError: text('last_error'),
      providerMessageId: text('provider_message_id'),
      createdAt: createdAt(),
      lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
      sentAt: timestamp('sent_at', { withTimezone: true }),
    },
    (t) => [
      foreignKey({
        name: 'notification_delivery_notification_same_tenant_fk',
        columns: [t.tenantId, t.notificationId],
        foreignColumns: [notification.tenantId, notification.id],
      }),
      unique('notification_delivery_once_key').on(t.notificationId, t.channel),
      index('notification_delivery_status_idx').on(t.tenantId, t.status),
      tenantIsolation('notification_delivery'),
    ],
  )
  .enableRLS();

/**
 * Evidence files for one deadline (S3.4, ADR 0022). Added while the deadline
 * is open or in progress; fixed once it is submitted, and locked for good
 * once approved. Files are archived, never deleted.
 */
export const evidence = rcms
  .table(
    'evidence',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      occurrenceId: uuid('occurrence_id').notNull(),
      /** Optional short description, for example "Receipt from the OJK portal". */
      description: text('description'),
      storageKey: text('storage_key').notNull(),
      fileName: text('file_name').notNull(),
      mimeType: text('mime_type').notNull(),
      sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
      sha256: text('sha256').notNull(),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
      archivedBy: uuid('archived_by').references(() => appUser.id),
    },
    (t) => [
      foreignKey({
        name: 'evidence_occurrence_same_tenant_fk',
        columns: [t.tenantId, t.occurrenceId],
        foreignColumns: [occurrence.tenantId, occurrence.id],
      }),
      unique('evidence_storage_key_key').on(t.storageKey),
      unique('evidence_tenant_id_id_key').on(t.tenantId, t.id),
      index('evidence_occurrence_idx').on(t.tenantId, t.occurrenceId),
      tenantIsolation('evidence'),
    ],
  )
  .enableRLS();
