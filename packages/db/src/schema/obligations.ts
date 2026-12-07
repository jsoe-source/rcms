import { date, foreignKey, index, integer, text, unique, uuid, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { archivedAt, createdAt, id } from './columns';
import { clause, sourceDocument } from './documents';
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
      origin: obligationOriginEnum('origin').notNull().default('manual'),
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
      index('obligation_tenant_status_idx').on(t.tenantId, t.status),
      index('obligation_pic_idx').on(t.picUserId),
      tenantIsolation('obligation'),
    ],
  )
  .enableRLS();
